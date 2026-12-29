/**
 * 생산: 생산계획(원판 배치·재고 예약·강화로 적재·공정 일정) → 재단 → 강화 → 접합 → 검사 → 재작업
 * 실적 수량은 언제나 유효 기록에서 다시 계산한다 (recomputeOrder) — 정정해도 집계가 어긋나지 않음.
 */
import { elevated } from "../context";
import { materialMap } from "@/lib/engine/config";
import { planFurnace, type FurnacePiece } from "@/lib/engine/furnace";
import { nestBaseline, nestOptimized, validateNest, type NestOptions, type NestPiece, type NestStock } from "@/lib/engine/nesting";
import { needCut, readyForInspection } from "@/lib/engine/progress";
import { compareSchedules, schedule, STAGES, stageWork, type WorkItem } from "@/lib/engine/schedule";
import { addDays, addWorkdays, isWorkday } from "@/lib/engine/calendar";
import { ENGINE_VERSION, areaM2 } from "@/lib/engine/types";
import { AppError, stateError } from "@/lib/shared/errors";
import { v } from "@/lib/shared/v";
import { command, insertRow, newId, nextNumber, one, updateVersioned, yymmdd, type Cx } from "../kernel";
import { lineViolations } from "@/lib/engine/lineQty";
import { activeConfig, activeCost, availableRemnants, lineProgress, lineQtyOf, materials as loadMaterials, plannedOpenUnits, recomputeOrder, remainingWork, shipDates, shipForecast, skus as loadSkus, TO_SHIP_STATUSES, type OrderLineRow } from "./common";
import { addMove, consumeSheets, lockInventory, reservedFor, skuBalance } from "./inventory";
import type { Tx } from "../sql";

function nestOptsOf(cfg: Awaited<ReturnType<typeof activeConfig>>, useRemnants: boolean): NestOptions {
  return {
    kerfMm: cfg.cutting.kerfMm,
    trimMm: cfg.cutting.trimMm,
    remnantTrimMm: cfg.cutting.remnantTrimMm,
    remnantRule: { minShortMm: cfg.cutting.remnantMinShortMm, minLongMm: cfg.cutting.remnantMinLongMm, minAreaM2: cfg.cutting.remnantMinAreaM2 },
    useRemnants,
    allowShortage: true,
  };
}

/** 열린 주문 전체의 공정 일정을 다시 계산해 production_jobs·출하 예정일 저장, 변경 전후 비교 반환 */
export async function rescheduleAll(cx: Cx) {
  const cfg = await activeConfig(cx.tx);
  const work = await remainingWork(cx.tx, cfg, await loadMaterials(cx.tx));
  if (!work.length) return { impacts: [], items: [] };
  const res = shipDates(work, cfg, cx.today);
  const impacts: { caseNo: string; before: string | null; after: string; due?: string; late: boolean }[] = [];
  for (const it of res.items) {
    const o = work.find((x) => x.id === it.id)!;
    // 만들 것이 끝난 주문은 잡아 둔 출하일을 지킨다 (다른 계획을 세울 때마다 하루씩 밀리지 않게). 약속보다 늦게 잡혀 있던 날짜는 지키지 않는다 — 이미 지난 날짜면 다음 근무일로
    const ship = !it.slots.length && o.plannedShip && o.plannedShip > it.shipDate && (!it.due || o.plannedShip <= it.due) ? o.plannedShip : it.shipDate;
    if (o.plannedShip !== ship) impacts.push({ caseNo: o.caseNo, before: o.plannedShip, after: ship, due: it.due, late: !it.onTime });
    await cx.tx.query(`update orders set planned_ship_date = $2 where id = $1`, [it.id, ship]);
    await cx.tx.query(`delete from production_jobs where order_id = $1 and status = 'PLANNED'`, [it.id]);
    // 일정에 남은 공정 = 아직 만들 것이 있다 → 재제작이 생기면 '완료'가 아니라 다시 '진행' (완료인데 미래 날짜로 보이던 문제)
    // 일정에서 빠진 공정 = 남은 것이 없다 → 진행이던 공정은 '완료'
    await cx.tx.query(`update production_jobs set status = 'DONE', updated_at = now() where order_id = $1 and status = 'IN_PROGRESS' and not (stage = any($2))`, [it.id, it.slots.map((s) => s.stage)]);
    for (const s of it.slots) {
      // 순서는 남은 공정끼리 다시 세지 않고 공정 고유 순서로 (끝난 공정과 번호가 겹치지 않게)
      const seq = STAGES.indexOf(s.stage) + 1;
      await cx.tx.query(
        `insert into production_jobs (id, company_id, order_id, stage, seq, planned_start, planned_end, work_sec, status) values ($1,$2,$3,$4,$5,$6,$7,$8,'PLANNED') on conflict (order_id, stage) do update set planned_start = excluded.planned_start, planned_end = excluded.planned_end, work_sec = excluded.work_sec, seq = excluded.seq, status = case when production_jobs.status in ('DONE','IN_PROGRESS') then 'IN_PROGRESS' else excluded.status end, updated_at = now()`,
        [newId("job"), cx.actor.companyId, it.id, s.stage, seq, s.start, s.end, s.sec],
      );
    }
  }
  return { impacts, items: res.items.map((i) => ({ caseNo: i.caseNo, shipDate: i.shipDate, due: i.due, onTime: i.onTime, lateDays: i.lateDays })), overloaded: res.overloaded };
}

export const buildPlan = command({
  name: "plan.build",
  roles: ["production", "ceo"],
  args: v.obj({ orderIds: v.arr(v.id("ord_"), { min: 1, max: 40, label: "주문" }), plannedDate: v.opt(v.date("작업일")), useRemnants: v.dflt(v.bool(), true) }),
}).run(async (cx, a) => {
    await lockInventory(cx.tx, cx.actor.companyId);
    const cfg = await activeConfig(cx.tx);
    const mats = await loadMaterials(cx.tx);
    const mm = materialMap(mats);
    const sk = await loadSkus(cx.tx);
    const orders = await cx.tx.query<{ id: string; case_no: string; status: string }>(`select id, case_no, status from orders where id = any($1) for update`, [a.orderIds]);
    if (orders.length !== new Set(a.orderIds).size) throw new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");
    // 부분 출하 뒤 잔여·재제작분도 계획할 수 있어야 한다 (출하 완료·종료·보류·취소만 불가) — 새로 계획할 수량은 아래에서 재질별로 계산
    for (const o of orders) if (!["CONFIRMED", "SCHEDULED", "IN_PRODUCTION", "READY_TO_SHIP", "PARTIALLY_SHIPPED"].includes(o.status)) throw stateError(`${o.case_no}: 생산계획을 세울 수 없는 상태입니다 (${o.status}).`);
    const lines = await cx.tx.query<OrderLineRow>(`select * from order_lines where order_id = any($1) order by order_id, line_no`, [a.orderIds]);
    const open = await plannedOpenUnits(cx.tx);
    // 재단할 조각: 주문 줄별 (재단 필요 수량 − 이미 계획된 수량) × 판
    const byMat = new Map<string, { pieces: NestPiece[]; furnace: FurnacePiece[]; units: Map<string, number> }>();
    for (const l of lines) {
      const lp = lineProgress(l);
      const allow = cfg.cutting.cutAllowanceMm[l.spec.edge] ?? 0;
      l.spec.plies.forEach((ply, pi) => {
        // 재질별 재단 필요 수량 − 이미 계획된 수량 (접합 유리의 판 재질이 달라도 각 재질을 정확히)
        const units = needCut(lp, ply.materialId) - (open.get(`${l.id}|${ply.materialId}`) ?? 0);
        if (units <= 0) return;
        if (!byMat.has(ply.materialId)) byMat.set(ply.materialId, { pieces: [], furnace: [], units: new Map() });
        const g = byMat.get(ply.materialId)!;
        g.units.set(l.id, units);
        const m = mm.get(ply.materialId);
        for (let u = 0; u < units; u++) {
          const id = `${l.id}#${u + 1}-p${pi + 1}`;
          g.pieces.push({ id, ref: l.id, materialId: ply.materialId, w: l.spec.widthMm + allow, h: l.spec.heightMm + allow, rotatable: l.spec.rotationAllowed });
          if (ply.process !== "ANNEALED" && m) g.furnace.push({ id, ref: l.id, process: ply.process, thicknessMm: m.thicknessMm, coated: m.coated, w: l.spec.widthMm, h: l.spec.heightMm });
        }
      });
    }
    if (!byMat.size) throw stateError("선택한 주문에 새로 계획할 재단 수량이 없습니다 (이미 계획되었거나 완료됨).");
    const plannedDate = a.plannedDate ?? cx.today;
    const plans: { planId: string; planNo: string; materialId: string; sheets: number; baselineSheets: number; remnantsUsed: number; utilization: number; baselineUtilization: number; shortage: number; loads: number }[] = [];
    const rems = await availableRemnants(cx.tx);
    for (const [materialId, g] of byMat) {
      const stocks: NestStock[] = [];
      for (const r of rems.filter((x) => x.materialId === materialId)) stocks.push({ kind: "REMNANT", id: r.id, materialId, w: r.widthMm, h: r.heightMm, unitCost: 0, available: 1 });
      for (const s of sk.filter((x) => x.materialId === materialId)) stocks.push({ kind: "SHEET", id: s.id, materialId, w: s.widthMm, h: s.heightMm, unitCost: s.unitCost, available: Math.max(0, (await skuBalance(cx.tx, s.id)).available) });
      if (!stocks.some((s) => s.kind === "SHEET")) throw stateError(`${mm.get(materialId)?.name ?? materialId}: 등록된 원판 규격이 없습니다.`);
      const opts = nestOptsOf(cfg, a.useRemnants);
      const opt = nestOptimized(g.pieces, stocks, opts);
      const base = nestBaseline(g.pieces, stocks, { ...opts, useRemnants: false });
      const issues = validateNest(opt, g.pieces, stocks, opts);
      if (issues.length) throw new AppError("SERVER", `배치 자동검증 실패: ${issues[0].message}`, { issues });
      if (opt.unplaced.length) throw stateError(`원판보다 큰 조각 ${opt.unplaced.length}장이 있어 계획할 수 없습니다.`);
      const n = await nextNumber(cx.tx, cx.actor.companyId, `plan:${yymmdd(plannedDate)}`);
      const planNo = `CP-${yymmdd(plannedDate)}-${String(n).padStart(2, "0")}`;
      const planId = newId("cpl");
      await insertRow(cx.tx, "cut_plans", {
        id: planId,
        company_id: cx.actor.companyId,
        plan_no: planNo,
        material_id: materialId,
        status: "PLANNED",
        algorithm: opt.strategy,
        engine_version: ENGINE_VERSION,
        // 원가 정보(원판 단가·신규 원판 원가)는 대표 전용 열로 분리 — 생산·영업 역할은 배치·수량 지표만 읽는다
        layout: opt.stocks.map(({ unitCost: _c, ...st }) => st),
        metrics: withoutCost(opt.metrics),
        baseline_metrics: withoutCost(base.metrics),
        cost_metrics: { newSheetCost: opt.metrics.newSheetCost, baselineNewSheetCost: base.metrics.newSheetCost, unitCostBySku: Object.fromEntries(opt.stocks.filter((x) => x.kind === "SHEET").map((x) => [x.stockId, x.unitCost])) },
        order_ids: [...new Set(lines.filter((l) => g.units.has(l.id)).map((l) => l.order_id))],
        planned_date: plannedDate,
        data_class: cx.dataClass,
        created_by: cx.actor.memberId,
        created_at: cx.now,
      });
      for (const [lineId, units] of g.units) await insertRow(cx.tx, "cut_plan_items", { cut_plan_id: planId, company_id: cx.actor.companyId, order_line_id: lineId, pieces: units });
      // 원판 예약 (재고 있는 만큼) · 잔재 예약
      for (const [skuId, cnt] of Object.entries(opt.metrics.sheetsBySku)) {
        const avail = (await skuBalance(cx.tx, skuId)).available;
        const take = Math.min(cnt, Math.max(0, avail));
        if (take > 0) await addMove(cx, { skuId, kind: "RESERVE", dOnHand: 0, dReserved: take, refType: "cut_plan", refId: planId });
      }
      for (const s of opt.stocks.filter((x) => x.kind === "REMNANT")) {
        const r = await cx.tx.query(`update remnants set status = 'RESERVED', reserved_plan_id = $2, version = version + 1, updated_at = now() where id = $1 and status = 'AVAILABLE' returning id`, [s.stockId, planId]);
        if (!r.length) throw new AppError("VERSION_CONFLICT", "잔재가 다른 계획에 먼저 예약되었습니다. 다시 계획해주세요.");
      }
      // 강화로 적재안
      const fp = planFurnace(g.furnace, cfg);
      let loadSeq = 0;
      for (const grp of fp.groups)
        for (const ld of grp.loads) {
          loadSeq++;
          const ln = await nextNumber(cx.tx, cx.actor.companyId, `load:${yymmdd(plannedDate)}`);
          const loadId = newId("fld");
          await insertRow(cx.tx, "furnace_loads", {
            id: loadId,
            company_id: cx.actor.companyId,
            load_no: `FL-${yymmdd(plannedDate)}-${String(ln).padStart(3, "0")}`,
            cut_plan_id: planId,
            process: grp.process,
            thickness_mm: grp.thicknessMm,
            coated: grp.coated,
            status: "PLANNED",
            planned_date: addWorkdays(plannedDate, cfg.handoffDays.TEMPER, cfg),
            layout: ld.placements,
            utilization: ld.utilization,
            cycle_sec: grp.cycleSec,
            data_class: cx.dataClass,
            created_at: cx.now,
          });
          const count = new Map<string, number>();
          for (const p of ld.placements) count.set(p.ref, (count.get(p.ref) ?? 0) + 1);
          for (const [lineId, c] of count) await insertRow(cx.tx, "furnace_load_items", { load_id: loadId, company_id: cx.actor.companyId, order_line_id: lineId, pieces: c });
        }
      let reserved = 0;
      for (const s of Object.keys(opt.metrics.sheetsBySku)) reserved += await reservedFor(cx.tx, s, planId);
      const shortage = Math.max(0, opt.metrics.newSheets - reserved);
      plans.push({ planId, planNo, materialId, sheets: opt.metrics.newSheets, baselineSheets: base.metrics.newSheets, remnantsUsed: opt.metrics.remnantsUsed, utilization: opt.metrics.utilization, baselineUtilization: base.metrics.utilization, shortage, loads: loadSeq });
      await cx.audit("cut_plan", planId, null, { planNo, materialId, sheets: opt.metrics.newSheets, baseline: base.metrics.newSheets, remnants: opt.metrics.remnantsUsed });
      await cx.emit({
        type: "PLAN_BUILT",
        entityType: "cut_plan",
        entityId: planId,
        payload: { planNo, materialId, orders: [...new Set(lines.filter((l) => g.units.has(l.id)).map((l) => l.order_id))], sheets: opt.metrics.newSheets, baselineSheets: base.metrics.newSheets, sheetCost: opt.metrics.newSheetCost, baselineSheetCost: base.metrics.newSheetCost, utilization: opt.metrics.utilization, baselineUtilization: base.metrics.utilization, remnantsUsed: opt.metrics.remnantsUsed, shortage, loads: loadSeq },
      });
    }
    for (const o of orders) await recomputeOrder(cx.tx, o.id);
    const sched = await rescheduleAll(cx);
    return { plans, schedule: sched };
});

async function planRow(tx: Tx, id: string) {
  return one<{ id: string; plan_no: string; status: string; material_id: string; layout: { kind: string; stockId: string; placements: { ref: string; w: number; h: number }[]; reusable: { w: number; h: number }[] }[]; metrics: { sheetsBySku: Record<string, number>; newSheets: number }; order_ids: string[]; version: number }>(
    tx,
    `select id, plan_no, status, material_id, layout, metrics, order_ids, version from cut_plans where id = $1 for update`,
    [id],
    "생산계획",
  );
}

export const releasePlan = command({
  name: "plan.release",
  roles: ["production", "ceo"],
  args: v.obj({ planId: v.id("cpl_"), expectedVersion: v.int({ min: 1 }) }),
}).run(async (cx, a) => {
    await lockInventory(cx.tx, cx.actor.companyId);
    const p = await planRow(cx.tx, a.planId);
    if (p.status !== "PLANNED") throw stateError("계획 상태에서만 작업 지시할 수 있습니다.");
    // 부족분 추가 예약 시도
    for (const [skuId, cnt] of Object.entries(p.metrics.sheetsBySku)) {
      const have = await reservedFor(cx.tx, skuId, a.planId);
      const need = cnt - have;
      if (need <= 0) continue;
      const avail = (await skuBalance(cx.tx, skuId)).available;
      if (avail < need) throw stateError(`원판 부족: ${skuId} ${need - Math.max(0, avail)}장 — 입고 후 작업 지시할 수 있습니다.`, { skuId, need, available: avail });
      await addMove(cx, { skuId, kind: "RESERVE", dOnHand: 0, dReserved: need, refType: "cut_plan", refId: a.planId });
    }
    await updateVersioned(cx.tx, "cut_plans", a.planId, a.expectedVersion, { status: "RELEASED", released_at: cx.now }, { touch: false });
    await cx.audit("cut_plan", a.planId, { status: "PLANNED" }, { status: "RELEASED" });
    await cx.emit({ type: "PLAN_RELEASED", entityType: "cut_plan", entityId: a.planId, payload: { planNo: p.plan_no, orders: p.order_ids } });
    return { status: "RELEASED" };
});

export const cancelPlan = command({
  name: "plan.cancel",
  roles: ["production", "ceo"],
  args: v.obj({ planId: v.id("cpl_"), expectedVersion: v.int({ min: 1 }), reason: v.str({ min: 2, max: 300, label: "취소 사유" }) }),
}).run(async (cx, a) => {
    await lockInventory(cx.tx, cx.actor.companyId);
    const p = await planRow(cx.tx, a.planId);
    if (!["PLANNED", "RELEASED"].includes(p.status)) throw stateError("재단 전 계획만 취소할 수 있습니다.");
    for (const skuId of Object.keys(p.metrics.sheetsBySku)) {
      const have = await reservedFor(cx.tx, skuId, a.planId);
      if (have > 0) await addMove(cx, { skuId, kind: "RELEASE", dOnHand: 0, dReserved: -have, refType: "cut_plan", refId: a.planId, note: a.reason });
    }
    await cx.tx.query(`update remnants set status = 'AVAILABLE', reserved_plan_id = null, version = version + 1, updated_at = now() where reserved_plan_id = $1 and status = 'RESERVED'`, [a.planId]);
    await cx.tx.query(`update furnace_loads set status = 'CANCELLED', version = version + 1 where cut_plan_id = $1 and status = 'PLANNED'`, [a.planId]);
    await updateVersioned(cx.tx, "cut_plans", a.planId, a.expectedVersion, { status: "CANCELLED", cancelled_at: cx.now }, { touch: false });
    for (const o of p.order_ids) await recomputeOrder(cx.tx, o);
    await rescheduleAll(cx);
    await cx.audit("cut_plan", a.planId, { status: p.status }, { status: "CANCELLED", reason: a.reason });
    await cx.emit({ type: "PLAN_CANCELLED", entityType: "cut_plan", entityId: a.planId, payload: { planNo: p.plan_no, reason: a.reason } });
    return { status: "CANCELLED" };
});

const qtyLines = v.arr(v.obj({ orderLineId: v.id("orl_"), good: v.int({ min: 0, max: 20000, label: "양품" }), defect: v.dflt(v.int({ min: 0, max: 20000, label: "불량" }), 0), materialId: v.opt(v.str({ max: 20, label: "재질" })) }), { min: 1, max: 200 });

/** 재단 완료: 원판 소비(FIFO LOT)·잔재 사용/생성·재단 실적 */
export const cutDone = command({
  name: "plan.cutDone",
  roles: ["production", "ceo"],
  args: v.obj({
    planId: v.id("cpl_"),
    expectedVersion: v.int({ min: 1 }),
    lines: v.opt(qtyLines),
    extraSheets: v.dflt(v.arr(v.obj({ skuId: v.id(), count: v.int({ min: 1, max: 100 }), reason: v.str({ min: 2, max: 200 }) }), { max: 10 }), []),
    remnantsCreated: v.opt(v.arr(v.obj({ widthMm: v.int({ min: 50, max: 4000 }), heightMm: v.int({ min: 50, max: 4000 }) }), { max: 50 })),
    workMinutes: v.dflt(v.int({ min: 0, max: 10000 }), 0),
    note: v.dflt(v.str({ max: 500 }), ""),
  }),
}).run(async (cx, a) => {
    await lockInventory(cx.tx, cx.actor.companyId);
    const p = await planRow(cx.tx, a.planId);
    if (p.status !== "RELEASED") throw stateError(p.status === "CUT" ? "이미 재단 완료한 계획입니다." : "작업 지시된 계획만 재단 완료할 수 있습니다.");
    const items = await cx.tx.query<{ order_line_id: string; pieces: number; order_id: string }>(`select i.order_line_id, i.pieces, ol.order_id from cut_plan_items i join order_lines ol on ol.id = i.order_line_id where i.cut_plan_id = $1`, [a.planId]);
    // 재단 실적은 이 계획의 재질 판 기준 (접합 유리의 다른 재질 판은 다른 계획에서)
    const lines = (a.lines ?? items.map((i) => ({ orderLineId: i.order_line_id, good: i.pieces, defect: 0 }))).map((l) => ({ ...l, materialId: p.material_id }));
    for (const l of lines) {
      const it = items.find((i) => i.order_line_id === l.orderLineId);
      if (!it) throw new AppError("VALIDATION", "계획에 없는 주문 줄입니다.");
      if (l.good + l.defect > it.pieces) throw new AppError("VALIDATION", `재단 수량(${l.good + l.defect})이 계획 수량(${it.pieces})보다 많습니다.`);
    }
    // 원판 소비
    const used: unknown[] = [];
    for (const [skuId, cnt] of Object.entries(p.metrics.sheetsBySku)) {
      const res = await reservedFor(cx.tx, skuId, a.planId);
      used.push({ skuId, lots: await consumeSheets(cx, skuId, cnt, "cut_plan", a.planId, Math.min(res, cnt)) });
    }
    for (const ex of a.extraSheets) used.push({ skuId: ex.skuId, extra: true, reason: ex.reason, lots: await consumeSheets(cx, ex.skuId, ex.count, "cut_plan", a.planId, 0) });
    // 잔재: 사용 → CONSUMED, 생성 → AVAILABLE
    await cx.tx.query(`update remnants set status = 'CONSUMED', version = version + 1, updated_at = now() where reserved_plan_id = $1 and status = 'RESERVED'`, [a.planId]);
    const created = a.remnantsCreated ?? p.layout.flatMap((s) => s.reusable.map((r) => ({ widthMm: Math.floor(r.w), heightMm: Math.floor(r.h) })));
    const createdIds: string[] = [];
    for (const r of created) {
      const id = newId("rem");
      createdIds.push(id);
      await insertRow(cx.tx, "remnants", { id, company_id: cx.actor.companyId, material_id: p.material_id, width_mm: r.widthMm, height_mm: r.heightMm, status: "AVAILABLE", source_plan_id: a.planId, location: `${p.plan_no} 잔재`, data_class: cx.dataClass, created_at: cx.now, updated_at: cx.now });
    }
    // 주문별 재단 실적
    const byOrder = new Map<string, { orderLineId: string; good: number; defect: number }[]>();
    for (const l of lines) {
      const it = items.find((i) => i.order_line_id === l.orderLineId)!;
      if (!byOrder.has(it.order_id)) byOrder.set(it.order_id, []);
      byOrder.get(it.order_id)!.push(l);
    }
    for (const [orderId, ls] of byOrder) {
      // 같은 줄을 수기 재단 실적으로 이미 기록했다면 그만큼은 다시 셀 수 없다 (이중 집계 방지)
      const os = (await cx.tx.query<{ status: string }>(`select status from orders where id = $1 for update`, [orderId]))[0];
      if (os?.status === "CANCELLED") throw stateError("취소된 주문이 들어 있는 계획입니다. 계획을 취소하세요.");
      await assertStageLimit(cx.tx, orderId, "CUT", ls, { hint: "수기 재단 실적이 이미 있으면 계획 재단 수량을 줄이거나 계획을 취소하세요." });
      await insertRow(cx.tx, "production_results", { id: newId("prs"), company_id: cx.actor.companyId, order_id: orderId, stage: "CUT", lines: ls, sheets_used: used, remnants_created: createdIds, work_minutes: Math.round(a.workMinutes / byOrder.size), cut_plan_id: a.planId, note: a.note, data_class: cx.dataClass, recorded_by: cx.actor.memberId, recorded_at: cx.now });
      await cx.tx.query(`update production_jobs set status = 'DONE', updated_at = now() where order_id = $1 and stage in ('CUT','DRILL','EDGE')`, [orderId]);
      await assertConsistent(cx.tx, orderId, "이 기록을 더하면");
      await recomputeOrder(cx.tx, orderId);
    }
    await updateVersioned(cx.tx, "cut_plans", a.planId, a.expectedVersion, { status: "CUT", cut_at: cx.now }, { touch: false });
    const actualSheets = Object.values(p.metrics.sheetsBySku).reduce((s, x) => s + x, 0) + a.extraSheets.reduce((s, x) => s + x.count, 0);
    await cx.audit("cut_plan", a.planId, { status: "RELEASED" }, { status: "CUT", actualSheets, extra: a.extraSheets, remnantsCreated: createdIds.length });
    await cx.emit({ type: "CUT_DONE", entityType: "cut_plan", entityId: a.planId, payload: { planNo: p.plan_no, plannedSheets: p.metrics.newSheets, actualSheets, extraSheets: a.extraSheets.reduce((s, x) => s + x.count, 0), remnantsCreated: createdIds.length, orders: [...byOrder.keys()] } });
    return { actualSheets, remnantsCreated: createdIds.length };
});

/** 강화로 1회 가동 완료 */
export const loadDone = command({
  name: "load.done",
  roles: ["production", "ceo"],
  args: v.obj({ loadId: v.id("fld_"), expectedVersion: v.int({ min: 1 }), lines: v.opt(qtyLines), note: v.dflt(v.str({ max: 500 }), "") }),
}).run(async (cx, a) => {
    const ld = await one<{ id: string; load_no: string; status: string; cut_plan_id: string | null }>(cx.tx, `select id, load_no, status, cut_plan_id from furnace_loads where id = $1 for update`, [a.loadId], "강화로 적재");
    if (ld.status !== "PLANNED") throw stateError("계획된 적재만 완료 처리할 수 있습니다.");
    if (ld.cut_plan_id) {
      const plan = await one<{ status: string }>(cx.tx, `select status from cut_plans where id = $1`, [ld.cut_plan_id]);
      if (plan.status !== "CUT") throw stateError("재단을 먼저 완료해야 강화할 수 있습니다.");
    }
    // 적재는 판(ply) 단위 → 실적은 제품 단위: 이 계획 재질의 '강화 대상 판 수'로 나눈다 (접합 유리에서 비강화 판은 세지 않음)
    const planMat = ld.cut_plan_id ? (await one<{ material_id: string }>(cx.tx, `select material_id from cut_plans where id = $1`, [ld.cut_plan_id])).material_id : null;
    const items = await cx.tx.query<{ order_line_id: string; pieces: number; order_id: string }>(`select i.order_line_id, i.pieces, ol.order_id from furnace_load_items i join order_lines ol on ol.id = i.order_line_id where i.load_id = $1`, [a.loadId]);
    // 강화로 실적은 판(ply) 단위로 기록 → 제품 수 환산은 lineQty가 (같은 제품의 판이 다른 적재에 나뉘어도 정확)
    // 기본(전량 양품): 계획된 판 수와 '실제로 재단된 판 중 아직 강화 안 한 판' 중 적은 쪽 — 재단이 덜 됐으면 있는 판만 강화
    let defaults: { orderLineId: string; good: number; defect: number; materialId?: string }[] = [];
    if (!a.lines) {
      const orderIds = [...new Set(items.map((i) => i.order_id))];
      const ols = await cx.tx.query<OrderLineRow>(`select * from order_lines where order_id = any($1)`, [orderIds]);
      const res = await cx.tx.query<{ stage: string; lines: { orderLineId: string; good: number; defect: number; materialId?: string | null; plies?: boolean }[] }>(`select stage, lines from production_results where order_id = any($1) and status = 'ACTIVE'`, [orderIds]);
      const ins = await cx.tx.query<{ lines: { orderLineId: string; passed: number; failed: number }[] }>(`select lines from inspections where order_id = any($1) and status = 'ACTIVE'`, [orderIds]);
      defaults = items
        .map((i) => {
          const ol = ols.find((x) => x.id === i.order_line_id)!;
          const q = lineQtyOf(ol, res, ins);
          const m = planMat && q.temperMats.includes(planMat) ? planMat : q.temperMats[0];
          return { orderLineId: i.order_line_id, good: Math.min(i.pieces, m ? (q.temperCap[m] ?? 0) : 0), defect: 0, materialId: m };
        })
        .filter((l) => l.good > 0);
    }
    // 강화로 적재에는 그 계획의 재질 판만 들어 있다 → 다른 재질로 기록할 수 없다
    if (planMat && a.lines?.some((l) => l.materialId && l.materialId !== planMat)) throw new AppError("VALIDATION", `이 적재는 ${planMat} 판입니다. 다른 재질로 기록할 수 없습니다.`);
    const lines = (a.lines ?? defaults).map((l) => ({ orderLineId: l.orderLineId, good: l.good, defect: l.defect, materialId: planMat ?? l.materialId, plies: true }));
    const byOrder = new Map<string, typeof lines>();
    for (const l of lines) {
      const it = items.find((i) => i.order_line_id === l.orderLineId);
      if (!it) throw new AppError("VALIDATION", "이 적재에 없는 주문 줄입니다.");
      if (!byOrder.has(it.order_id)) byOrder.set(it.order_id, []);
      byOrder.get(it.order_id)!.push(l);
    }
    for (const [orderId, ls] of byOrder) {
      // 주문을 먼저 잠그고(동시 기록 경쟁 방지) 취소된 주문은 거부
      const os = (await cx.tx.query<{ status: string }>(`select status from orders where id = $1 for update`, [orderId]))[0];
      if (os?.status === "CANCELLED") throw stateError("취소된 주문이 들어 있는 적재입니다.");
      await assertStageLimit(cx.tx, orderId, "TEMPER", ls);
      await insertRow(cx.tx, "production_results", { id: newId("prs"), company_id: cx.actor.companyId, order_id: orderId, stage: "TEMPER", lines: ls, note: `${ld.load_no} ${a.note}`.trim(), data_class: cx.dataClass, recorded_by: cx.actor.memberId, recorded_at: cx.now });
      await cx.tx.query(`update production_jobs set status = 'DONE', updated_at = now() where order_id = $1 and stage = 'TEMPER'`, [orderId]);
      await assertConsistent(cx.tx, orderId, "이 기록을 더하면");
      await recomputeOrder(cx.tx, orderId);
    }
    await updateVersioned(cx.tx, "furnace_loads", a.loadId, a.expectedVersion, { status: "DONE", done_at: cx.now }, { touch: false });
    await cx.audit("furnace_load", a.loadId, { status: "PLANNED" }, { status: "DONE", lines });
    await cx.emit({ type: "LOAD_DONE", entityType: "furnace_load", entityId: a.loadId, payload: { loadNo: ld.load_no, orders: [...byOrder.keys()] } });
    return { ok: true };
});

/**
 * 공정별 상한 (lineQty 기준): 재단 ≤ 재질별 재단 필요 · 강화(판) ≤ 재단 양품 판 − 이미 넣은 판 · 접합 ≤ 접합 가능
 * 재질이 둘 이상인 줄(예: 로이+투명 접합)은 재단·강화 실적에 재질을 지정해야 한다
 */
async function assertStageLimit(tx: Tx, orderId: string, stage: "CUT" | "TEMPER" | "LAMINATE", ls: { orderLineId: string; good: number; defect: number; materialId?: string | null; plies?: boolean }[], opts: { openPlanned?: Map<string, number>; hint?: string } = {}) {
  const lines = await tx.query<OrderLineRow>(`select * from order_lines where order_id = $1`, [orderId]);
  const results = await tx.query<{ stage: string; lines: { orderLineId: string; good: number; defect: number; materialId?: string | null; plies?: boolean }[] }>(`select stage, lines from production_results where order_id = $1 and status = 'ACTIVE'`, [orderId]);
  const insps = await tx.query<{ lines: { orderLineId: string; passed: number; failed: number }[] }>(`select lines from inspections where order_id = $1 and status = 'ACTIVE'`, [orderId]);
  // 같은 요청 안에서 같은 줄·재질이 여러 번 오면 합쳐서 본다
  const pending: typeof results = [];
  for (const l of ls) {
    const ol = lines.find((x) => x.id === l.orderLineId);
    if (!ol) throw new AppError("VALIDATION", "이 주문의 줄이 아닙니다.");
    const q = lineQtyOf(ol, [...results, ...pending], insps);
    const n = l.good + l.defect;
    const pick = (cands: string[], what: string) => {
      if (l.materialId) {
        if (!cands.includes(l.materialId)) throw new AppError("VALIDATION", `${ol.line_no}번 줄에 ${what} 재질 ${l.materialId}이(가) 없습니다.`);
        return l.materialId;
      }
      if (cands.length > 1) throw new AppError("VALIDATION", `${ol.line_no}번 줄은 판 재질이 여러 개입니다 (${cands.join("·")}). ${what} 재질을 지정해주세요.`);
      return cands[0];
    };
    let cap: number;
    if (stage === "CUT") {
      const m = pick(q.mats, "재단");
      // 수기 재단: 열린 생산계획(재단 전)에 이미 잡힌 수량은 그 계획이 재단 완료로 기록한다 → 빼고 본다
      cap = (q.needCut[m] ?? 0) - (opts.openPlanned?.get(`${ol.id}|${m}`) ?? 0);
    }
    else if (stage === "TEMPER") {
      if (!q.needsTemper) throw new AppError("VALIDATION", `${ol.line_no}번 줄은 강화 공정이 없는 품목입니다.`);
      const m = pick(q.temperMats, "강화");
      cap = l.plies ? q.temperCap[m] : Math.floor(q.temperCap[m] / q.temperPliesPerUnit[m]);
    } else {
      if (!q.laminated) throw new AppError("VALIDATION", `${ol.line_no}번 줄은 접합 품목이 아닙니다.`);
      cap = q.lamCap;
    }
    if (n > cap) throw new AppError("VALIDATION", `${ol.line_no}번 줄: 처리 가능 수량 ${Math.max(0, cap)}${stage === "TEMPER" && l.plies ? "판" : "장"}보다 많습니다 (${n}).${stage === "CUT" && opts.openPlanned?.get(`${ol.id}|${l.materialId ?? q.mats[0]}`) ? " 생산계획에 잡힌 수량은 계획의 재단 완료로 기록하세요." : ""}${opts.hint ? ` ${opts.hint}` : ""}`, { cap: Math.max(0, cap) });
    pending.push({ stage, lines: [{ orderLineId: l.orderLineId, good: l.good, defect: l.defect, materialId: l.materialId ?? (stage === "CUT" ? q.mats[0] : stage === "TEMPER" ? q.temperMats[0] : null), plies: l.plies }] });
  }
}

/** 공정 실적 직접 기록 (접합 등 계획 단위가 아닌 공정, 또는 계획 없이 수기 실적) */
export const recordResult = command({
  name: "result.record",
  roles: ["production", "ceo"],
  args: v.obj({ orderId: v.id("ord_"), stage: v.oneOf(["CUT", "TEMPER", "LAMINATE"] as const, "공정"), lines: qtyLines, workMinutes: v.dflt(v.int({ min: 0, max: 10000 }), 0), note: v.dflt(v.str({ max: 500 }), "") }),
}).run(async (cx, a) => {
    const o = await one<{ status: string; case_no: string }>(cx.tx, `select status, case_no from orders where id = $1 for update`, [a.orderId], "주문");
    if (["CANCELLED", "ON_HOLD", "CLOSED"].includes(o.status)) throw stateError("취소·보류·종료된 주문에는 실적을 기록할 수 없습니다.");
    await assertStageLimit(cx.tx, a.orderId, a.stage, a.lines, a.stage === "CUT" ? { openPlanned: await plannedOpenUnits(cx.tx) } : {});
    const id = newId("prs");
    await insertRow(cx.tx, "production_results", { id, company_id: cx.actor.companyId, order_id: a.orderId, stage: a.stage, lines: a.lines, work_minutes: a.workMinutes, note: a.note, data_class: cx.dataClass, recorded_by: cx.actor.memberId, recorded_at: cx.now });
    await assertConsistent(cx.tx, a.orderId, "이 기록을 더하면");
    await cx.tx.query(`update production_jobs set status = 'IN_PROGRESS', updated_at = now() where order_id = $1 and stage = $2 and status = 'PLANNED'`, [a.orderId, a.stage]);
    const r = await recomputeOrder(cx.tx, a.orderId);
    await cx.audit("production_result", id, null, a, o.case_no);
    await cx.emit({ type: "RESULT_RECORDED", entityType: "order", entityId: a.orderId, caseNo: o.case_no, payload: { stage: a.stage, good: a.lines.reduce((s, l) => s + l.good, 0), defect: a.lines.reduce((s, l) => s + l.defect, 0) } });
    return { resultId: id, status: r.status };
});

/** 실적 정정: 기존 기록은 보존(SUPERSEDED) + 새 기록 → 집계 재계산 */
export const correctResult = command({
  name: "result.correct",
  roles: ["production", "ceo"],
  args: v.obj({ resultId: v.id("prs_"), lines: qtyLines, reason: v.str({ min: 2, max: 300, label: "정정 사유" }) }),
}).run(async (cx, a) => {
    const r = await one<{ id: string; order_id: string; stage: string; status: string; lines: unknown; cut_plan_id: string | null; sheets_used: unknown; remnants_created: unknown }>(cx.tx, `select id, order_id, stage, status, lines, cut_plan_id, sheets_used, remnants_created from production_results where id = $1 for update`, [a.resultId], "실적");
    if (r.status !== "ACTIVE") throw stateError("이미 정정·취소된 기록입니다. 최신 기록을 정정하세요.");
    const o = await one<{ case_no: string; status: string }>(cx.tx, `select case_no, status from orders where id = $1 for update`, [r.order_id]);
    if (o.status === "CANCELLED") throw stateError("취소된 주문의 실적은 정정할 수 없습니다.");
    await cx.tx.query(`update production_results set status = 'SUPERSEDED' where id = $1`, [a.resultId]);
    // 정정 기록은 원래 기록의 재질·단위(판/제품)를 이어받는다 (재질을 바꾸려면 명시)
    const orig = (r.lines as { orderLineId: string; materialId?: string | null; plies?: boolean }[]) ?? [];
    a.lines = a.lines.map((l) => {
      const o0 = orig.find((x) => x.orderLineId === l.orderLineId);
      return { ...l, materialId: l.materialId ?? o0?.materialId ?? undefined, ...(o0?.plies ? { plies: true } : {}) };
    });
    // 정정 후 수량이 다음 공정 실적보다 작아지면 거부 (예: 강화 10장을 기록했는데 재단을 8장으로 정정)
    const id = newId("prs");
    await insertRow(cx.tx, "production_results", { id, company_id: cx.actor.companyId, order_id: r.order_id, stage: r.stage, lines: a.lines, cut_plan_id: r.cut_plan_id, sheets_used: r.sheets_used, remnants_created: r.remnants_created, corrects_id: r.id, correction_reason: a.reason, status: "ACTIVE", data_class: cx.dataClass, recorded_by: cx.actor.memberId, recorded_at: cx.now });
    await assertConsistent(cx.tx, r.order_id);
    const rc = await recomputeOrder(cx.tx, r.order_id);
    await cx.audit("production_result", a.resultId, { lines: r.lines }, { lines: a.lines, reason: a.reason, newId: id }, o.case_no);
    await cx.emit({ type: "RESULT_CORRECTED", entityType: "order", entityId: r.order_id, caseNo: o.case_no, payload: { stage: r.stage, reason: a.reason } });
    // 종료된 주문이면 원가 정산 재계산
    if (o.status === "CLOSED") {
      const { computeCloseout } = await import("./finance");
      await computeCloseout(cx, r.order_id);
    }
    return { resultId: id, status: rc.status };
});

/** 공정 순서 정합성 (정정 뒤): lineQty 불변식 — 강화 판 ≤ 재단 양품 판, 접합 ≤ 접합 가능, 검사 ≤ 검사 가능, 출하 ≤ 합격, 합격 ≤ 주문 */
export async function assertConsistent(tx: Tx, orderId: string, what = "정정하면") {
  const lines = await tx.query<OrderLineRow>(`select * from order_lines where order_id = $1`, [orderId]);
  const results = await tx.query<{ stage: string; lines: { orderLineId: string; good: number; defect: number; materialId?: string | null; plies?: boolean }[] }>(`select stage, lines from production_results where order_id = $1 and status = 'ACTIVE'`, [orderId]);
  const insps = await tx.query<{ lines: { orderLineId: string; passed: number; failed: number }[] }>(`select lines from inspections where order_id = $1 and status = 'ACTIVE'`, [orderId]);
  for (const l of lines) {
    const v = lineViolations(lineQtyOf(l, results, insps, l.shipped_qty));
    if (v.length) throw stateError(`${l.line_no}번 줄: ${what} 수량이 맞지 않게 됩니다 (${v[0]}).${what === "정정하면" ? " 뒤 공정 기록을 먼저 정정하세요." : ""}`, { violations: v });
  }
}

const inspLines = v.arr(
  v.obj({
    orderLineId: v.id("orl_"),
    passed: v.int({ min: 0, max: 20000, label: "합격" }),
    failed: v.dflt(v.int({ min: 0, max: 20000, label: "불합격" }), 0),
    defects: v.dflt(v.arr(v.obj({ type: v.oneOf(["BREAKAGE", "SCRATCH", "DISTORTION", "DIMENSION", "EDGE", "HOLE", "BUBBLE", "DELAMINATION", "COATING", "OTHER"] as const, "불량 유형"), cause: v.oneOf(["MATERIAL", "CUTTING", "PROCESSING", "TEMPERING", "LAMINATING", "HANDLING", "ORDER_INFO", "UNKNOWN"] as const, "원인"), qty: v.int({ min: 1, max: 20000 }) }), { max: 10 }), []),
  }),
  { min: 1, max: 200 },
);

function withoutCost<T extends { newSheetCost?: number }>(m: T): Omit<T, "newSheetCost"> {
  const { newSheetCost: _c, ...rest } = m;
  return rest;
}

export const DEFECT_LABEL: Record<string, string> = { BREAKAGE: "파손", SCRATCH: "스크래치", DISTORTION: "왜곡·휨", DIMENSION: "치수 불량", EDGE: "연마 불량", HOLE: "구멍 가공 불량", BUBBLE: "기포", DELAMINATION: "박리", COATING: "코팅 불량", OTHER: "기타" };
export const CAUSE_LABEL: Record<string, string> = { MATERIAL: "원판", CUTTING: "재단", PROCESSING: "가공", TEMPERING: "강화", LAMINATING: "접합", HANDLING: "운반·취급", ORDER_INFO: "주문정보 오류", UNKNOWN: "미상" };

export const recordInspection = command({
  name: "inspection.record",
  roles: ["production", "ceo"],
  args: v.obj({ orderId: v.id("ord_"), lines: inspLines, note: v.dflt(v.str({ max: 500 }), "") }),
}).run(async (cx, a) => {
    const o = await one<{ status: string; case_no: string; customer_id: string }>(cx.tx, `select status, case_no, customer_id from orders where id = $1 for update`, [a.orderId], "주문");
    if (["CANCELLED", "ON_HOLD", "CLOSED"].includes(o.status)) throw stateError("취소·보류·종료된 주문은 검사를 기록할 수 없습니다.");
    const lines = await cx.tx.query<OrderLineRow>(`select * from order_lines where order_id = $1`, [a.orderId]);
    const prev = await cx.tx.query<{ lines: { orderLineId: string; passed: number; failed: number }[] }>(`select lines from inspections where order_id = $1 and status = 'ACTIVE'`, [a.orderId]);
    for (const l of a.lines) {
      const ol = lines.find((x) => x.id === l.orderLineId);
      if (!ol) throw new AppError("VALIDATION", "이 주문의 줄이 아닙니다.");
      const inspected = prev.reduce((s, r) => s + r.lines.filter((x) => x.orderLineId === ol.id).reduce((t, x) => t + x.passed + x.failed, 0), 0);
      const ready = readyForInspection(lineProgress(ol));
      if (l.passed + l.failed > ready - inspected) throw new AppError("VALIDATION", `${ol.line_no}번 줄: 검사 가능 수량 ${Math.max(0, ready - inspected)}장보다 많습니다.`);
      const dsum = l.defects.reduce((s, d) => s + d.qty, 0);
      if (l.failed > 0 && dsum !== l.failed) throw new AppError("VALIDATION", `${ol.line_no}번 줄: 불합격 ${l.failed}장의 불량 유형·원인을 수량만큼 입력해주세요 (현재 ${dsum}장).`);
    }
    const id = newId("ins");
    await insertRow(cx.tx, "inspections", { id, company_id: cx.actor.companyId, order_id: a.orderId, lines: a.lines, note: a.note, data_class: cx.dataClass, inspector: cx.actor.memberId, inspected_at: cx.now });
    // 합격 누계는 주문 수량을 넘을 수 없다 (정정 뒤 재제작분까지 합격 처리하는 경우 등)
    await assertConsistent(cx.tx, a.orderId, "이 기록을 더하면");
    // 불합격 → 재작업(재제작) 지시 · 예상 손실 원가는 견적 줄 원가 기준
    const unitCostOf = await reworkUnitCosts(cx, a.orderId);
    const cfg = await activeConfig(cx.tx);
    let reworks = 0;
    for (const l of a.lines.filter((x) => x.failed > 0)) {
      const ol = lines.find((x) => x.id === l.orderLineId)!;
      const unitCost = unitCostOf(ol.line_no);
      const top = [...l.defects].sort((x, y) => y.qty - x.qty)[0];
      await insertRow(cx.tx, "rework_orders", {
        id: newId("rwk"),
        company_id: cx.actor.companyId,
        order_id: a.orderId,
        order_line_id: ol.id,
        inspection_id: id,
        qty: l.failed,
        defect_type: top?.type ?? "OTHER",
        cause: top?.cause ?? "UNKNOWN",
        decision: "REMAKE",
        est_cost: unitCost * l.failed,
        due_impact_days: cfg.handoffDays.TEMPER + 1,
        status: "OPEN",
        data_class: cx.dataClass,
        created_by: cx.actor.memberId,
        created_at: cx.now,
      });
      reworks++;
    }
    await cx.tx.query(`update production_jobs set status = 'IN_PROGRESS', updated_at = now() where order_id = $1 and stage = 'INSPECT' and status = 'PLANNED'`, [a.orderId]);
    const r = await recomputeOrder(cx.tx, a.orderId);
    if (reworks) await rescheduleAll(cx);
    const passed = a.lines.reduce((s, l) => s + l.passed, 0);
    const failed = a.lines.reduce((s, l) => s + l.failed, 0);
    await cx.audit("inspection", id, null, { passed, failed, lines: a.lines }, o.case_no);
    await cx.emit({ type: "INSPECTION_RECORDED", entityType: "order", entityId: a.orderId, caseNo: o.case_no, customerId: o.customer_id, payload: { passed, failed, inspectionId: id } });
    if (failed) await cx.emit({ type: "DEFECT_FOUND", entityType: "order", entityId: a.orderId, caseNo: o.case_no, payload: { failed, defects: a.lines.flatMap((l) => l.defects) } });
    return { inspectionId: id, status: r.status, reworks };
});

/** 재작업 예상 손실(제품 1장 원가) — 생산 담당은 원가 계산표를 볼 수 없으므로 서버가 내부 권한으로 읽는다 (응답에 포함하지 않음) */
async function reworkUnitCosts(cx: Cx, orderId: string): Promise<(lineNo: number) => number> {
  const cost = await elevated(cx.tx, async () => (await cx.tx.query<{ result: { price: { lines: { key: string; cost: number; qty: number }[] } } }>(`select qc.result from quote_costings qc join orders o on o.quote_id = qc.quote_id where o.id = $1`, [orderId]))[0]);
  return (lineNo) => {
    const pl = cost?.result.price.lines.find((x) => x.key === `L${lineNo}`);
    return pl ? Math.round(pl.cost / pl.qty) : 0;
  };
}

export const correctInspection = command({
  name: "inspection.correct",
  roles: ["production", "ceo"],
  args: v.obj({ inspectionId: v.id("ins_"), lines: inspLines, reason: v.str({ min: 2, max: 300, label: "정정 사유" }) }),
}).run(async (cx, a) => {
    const r = await one<{ id: string; order_id: string; status: string; lines: unknown }>(cx.tx, `select id, order_id, status, lines from inspections where id = $1 for update`, [a.inspectionId], "검사 기록");
    if (r.status !== "ACTIVE") throw stateError("이미 정정된 기록입니다.");
    const o = await one<{ case_no: string; status: string; customer_id: string }>(cx.tx, `select case_no, status, customer_id from orders where id = $1 for update`, [r.order_id]);
    if (o.status === "CANCELLED") throw stateError("취소된 주문의 검사 기록은 정정할 수 없습니다.");
    const oldLines = (r.lines as { orderLineId: string; passed: number; failed: number }[]) ?? [];
    for (const l of a.lines) {
      const dsum = l.defects.reduce((s2, d) => s2 + d.qty, 0);
      if (l.failed > 0 && dsum !== l.failed) throw new AppError("VALIDATION", `불합격 ${l.failed}장의 불량 유형·원인을 수량만큼 입력해주세요 (현재 ${dsum}장).`);
    }
    await cx.tx.query(`update inspections set status = 'SUPERSEDED' where id = $1`, [a.inspectionId]);
    const id = newId("ins");
    await insertRow(cx.tx, "inspections", { id, company_id: cx.actor.companyId, order_id: r.order_id, lines: a.lines, corrects_id: r.id, correction_reason: a.reason, data_class: cx.dataClass, inspector: cx.actor.memberId, inspected_at: cx.now });
    // 재작업은 불합격 '차이'만 맞춘다: 늘면 늘어난 만큼 새 재작업(예상 손실 포함), 줄면 열린 재작업부터 줄인다.
    // 이미 진행·완료된 재작업은 건드리지 않는다 (유형만 고친 정정이 재작업을 다시 만들지 않게)
    const unitCostOf = await reworkUnitCosts(cx, r.order_id);
    const cfg = await activeConfig(cx.tx);
    const olines = await cx.tx.query<{ id: string; line_no: number }>(`select id, line_no from order_lines where order_id = $1`, [r.order_id]);
    let cancelled = 0;
    for (const lineId of new Set([...oldLines.map((x) => x.orderLineId), ...a.lines.map((x) => x.orderLineId)])) {
      const before = oldLines.filter((x) => x.orderLineId === lineId).reduce((s2, x) => s2 + x.failed, 0);
      const nl = a.lines.find((x) => x.orderLineId === lineId);
      const after = nl?.failed ?? 0;
      if (after > before) {
        if (o.status === "CLOSED") throw stateError("종료된 주문입니다. 불합격을 늘리는 정정(새 재작업)은 할 수 없습니다.");
        const ol = olines.find((x) => x.id === lineId);
        if (!ol) throw new AppError("VALIDATION", "이 주문의 줄이 아닙니다.");
        const top = [...(nl?.defects ?? [])].sort((x, y) => y.qty - x.qty)[0];
        await insertRow(cx.tx, "rework_orders", { id: newId("rwk"), company_id: cx.actor.companyId, order_id: r.order_id, order_line_id: lineId, inspection_id: id, qty: after - before, defect_type: top?.type ?? "OTHER", cause: top?.cause ?? "UNKNOWN", decision: "REMAKE", est_cost: unitCostOf(ol.line_no) * (after - before), due_impact_days: cfg.handoffDays.TEMPER + 1, status: "OPEN", data_class: cx.dataClass, created_by: cx.actor.memberId, created_at: cx.now });
      } else if (after < before) {
        let left = before - after;
        const open = await cx.tx.query<{ id: string; qty: number }>(`select id, qty from rework_orders where order_line_id = $1 and status = 'OPEN' order by created_at desc`, [lineId]);
        for (const w of open) {
          if (left <= 0) break;
          if (w.qty <= left) {
            await cx.tx.query(`update rework_orders set status = 'CANCELLED', closed_at = $2, version = version + 1 where id = $1`, [w.id, cx.now.toISOString()]);
            left -= w.qty;
            cancelled++;
          } else {
            await cx.tx.query(`update rework_orders set qty = qty - $2, version = version + 1 where id = $1`, [w.id, left]);
            left = 0;
          }
        }
        // 이미 진행·완료된 재제작분은 그대로 둔다 (남는 양품은 합격 ≤ 주문 검사에서 막힌다)
      }
    }
    await assertConsistent(cx.tx, r.order_id);
    const rc = await recomputeOrder(cx.tx, r.order_id);
    await cx.audit("inspection", a.inspectionId, { lines: r.lines }, { lines: a.lines, reason: a.reason, newId: id }, o.case_no);
    await cx.emit({ type: "INSPECTION_CORRECTED", entityType: "order", entityId: r.order_id, caseNo: o.case_no, payload: { reason: a.reason } });
    // 정정으로 재작업이 취소되면 품질 증거도 닫히도록 같은 종료 이벤트를 남긴다
    if (cancelled) await cx.emit({ type: "REWORK_CLOSED", entityType: "order", entityId: r.order_id, caseNo: o.case_no, customerId: o.customer_id, payload: { orderId: r.order_id, status: "CANCELLED", reason: "검사 정정", qty: 0 } });
    if (o.status === "CLOSED") {
      const { computeCloseout } = await import("./finance");
      await computeCloseout(cx, r.order_id);
    }
    return { inspectionId: id, status: rc.status };
});

export const updateRework = command({
  name: "rework.update",
  roles: ["production", "ceo"],
  args: v.obj({ reworkId: v.id("rwk_"), expectedVersion: v.int({ min: 1 }), decision: v.opt(v.oneOf(["REMAKE", "REPAIR", "SCRAP"] as const, "처리 방법")), status: v.opt(v.oneOf(["OPEN", "IN_PROGRESS", "DONE", "CANCELLED"] as const, "상태")), actualCost: v.opt(v.int({ min: 0, max: 100_000_000 })) }),
}).run(async (cx, a) => {
    const r = await one<{ order_id: string; status: string; decision: string; qty: number; order_line_id: string }>(cx.tx, `select order_id, status, decision, qty, order_line_id from rework_orders where id = $1 for update`, [a.reworkId], "재작업");
    if (["DONE", "CANCELLED"].includes(r.status)) throw stateError("이미 종료된 재작업입니다.");
    if (a.status === "DONE" && (a.decision ?? r.decision) === "REMAKE") {
      const ol = await one<OrderLineRow>(cx.tx, `select * from order_lines where id = $1`, [r.order_line_id]);
      if (ol.passed_qty < ol.qty) throw stateError(`재제작분이 아직 검사 합격되지 않았습니다 (합격 ${ol.passed_qty}/${ol.qty}).`);
    }
    await updateVersioned(cx.tx, "rework_orders", a.reworkId, a.expectedVersion, { decision: a.decision, status: a.status, actual_cost: a.actualCost, closed_at: a.status === "DONE" || a.status === "CANCELLED" ? cx.now : undefined }, { touch: false });
    await recomputeOrder(cx.tx, r.order_id);
    await cx.audit("rework", a.reworkId, { status: r.status, decision: r.decision }, a);
    const o = await one<{ case_no: string; customer_id: string }>(cx.tx, `select case_no, customer_id from orders where id = $1`, [r.order_id], "주문");
    const closing = a.status === "DONE" || a.status === "CANCELLED";
    await cx.emit({ type: closing ? "REWORK_CLOSED" : "REWORK_UPDATED", entityType: "rework", entityId: a.reworkId, caseNo: o.case_no, customerId: o.customer_id, payload: { orderId: r.order_id, status: a.status ?? r.status, decision: a.decision ?? r.decision, qty: r.qty, actualCost: a.actualCost ?? null } });
    return { ok: true };
});

export const recomputeSchedule = command({
  name: "schedule.recompute",
  roles: ["production", "ceo", "office"],
  args: v.obj({}),
}).run((cx) => rescheduleAll(cx));

/** 긴급 주문: 우선순위를 바꾸고 전체 재계산 → 다른 주문 영향 반환 */
export const setPriority = command({
  name: "order.setPriority",
  roles: ["production", "ceo", "office"],
  args: v.obj({ orderId: v.id("ord_"), expectedVersion: v.int({ min: 1 }), priority: v.int({ min: 0, max: 9, label: "우선순위" }), reason: v.str({ min: 2, max: 300, label: "사유" }) }),
}).run(async (cx, a) => {
    const o = await one<{ case_no: string; priority: number; status: string }>(cx.tx, `select case_no, priority, status from orders where id = $1 for update`, [a.orderId], "주문");
    if (!["CONFIRMED", "SCHEDULED", "IN_PRODUCTION", "PARTIALLY_SHIPPED"].includes(o.status)) throw stateError("생산 전·생산 중 주문만 우선순위를 바꿀 수 있습니다.");
    await updateVersioned(cx.tx, "orders", a.orderId, a.expectedVersion, { priority: a.priority });
    const res = await rescheduleAll(cx);
    await cx.audit("order", a.orderId, { priority: o.priority }, { priority: a.priority, reason: a.reason }, o.case_no);
    await cx.emit({ type: "PRIORITY_CHANGED", entityType: "order", entityId: a.orderId, caseNo: o.case_no, payload: { from: o.priority, to: a.priority, reason: a.reason, impacts: res.impacts.length } });
    return res;
});

/**
 * 약속 출하일 변경 — 거래처와 합의한 결과만 기록한다 (혼자 미루는 버튼이 아니다).
 * 우리 사정으로 미루면 납기 준수율은 처음 약속일로 계속 재고, 거래처 요청이면 새 약속일로 잰다.
 * 단, 우리가 이미 어긴 약속(먼저 우리 사정으로 미뤘거나 약속일이 지난 뒤)은 거래처 요청이 뒤따라도 지워지지 않는다.
 */
const DUE_MAX_DAYS = 365;
export function kpiDueAfter(o: { promised: string | null; kpiDue: string | null }, cause: "CUSTOMER" | "US", newDate: string, today: string): string | null {
  const base = cause === "US" ? (o.kpiDue ?? o.promised) : (o.kpiDue ?? (o.promised && o.promised < today ? o.promised : null));
  return base && base < newDate ? base : null;
}

export const changeDue = command({
  name: "order.changeDue",
  roles: ["office", "ceo"],
  args: v.obj({
    orderId: v.id("ord_"),
    expectedVersion: v.int({ min: 1 }),
    newDate: v.date("새 출하일"),
    cause: v.oneOf(["CUSTOMER", "US"] as const, "누구 사정"),
    agreed: v.bool(),
    /** 아직 출발하지 않은 출하도 새 날짜로 함께 옮긴다 */
    moveShipments: v.dflt(v.bool(), false),
    reason: v.str({ min: 2, max: 300, label: "합의 내용 (내부 기록)" }),
    note: v.dflt(v.str({ max: 200, label: "거래처에 보이는 안내" }), ""),
  }),
}).run(async (cx, a) => {
    const o = await one<{ case_no: string; status: string; customer_id: string; promised_date: string | null; kpi_due_date: string | null }>(cx.tx, `select case_no, status, customer_id, promised_date, kpi_due_date from orders where id = $1 for update`, [a.orderId], "주문");
    if (![...TO_SHIP_STATUSES, "ON_HOLD"].includes(o.status)) throw stateError("출하가 남은 주문만 출하일을 바꿀 수 있습니다.");
    if (!a.agreed) throw new AppError("VALIDATION", "거래처와 합의한 뒤에 기록해주세요. 합의 없이 약속일을 바꾸지 않습니다.", { fieldErrors: { agreed: "합의 확인 필요" } });
    if (a.newDate < cx.today) throw new AppError("VALIDATION", "새 출하일은 오늘 이후로 정해주세요.", { fieldErrors: { newDate: "오늘 이후 날짜" } });
    if (a.newDate > addDays(cx.today, DUE_MAX_DAYS)) throw new AppError("VALIDATION", "새 출하일이 1년 넘게 남았습니다. 연도를 확인해주세요.", { fieldErrors: { newDate: "1년 안의 날짜" } });
    if (a.newDate === o.promised_date) throw new AppError("VALIDATION", "지금 약속일과 같은 날짜입니다.", { fieldErrors: { newDate: "지금과 같은 날짜" } });
    if (!isWorkday(a.newDate, await activeConfig(cx.tx))) throw new AppError("VALIDATION", "휴무일에는 출하할 수 없습니다. 근무일로 정해주세요.", { fieldErrors: { newDate: "휴무일" } });
    const kpiDue = kpiDueAfter({ promised: o.promised_date, kpiDue: o.kpi_due_date }, a.cause, a.newDate, cx.today);
    await updateVersioned(cx.tx, "orders", a.orderId, a.expectedVersion, { promised_date: a.newDate, due_prev: o.promised_date, due_note: a.note, due_changed_at: cx.now, due_change_cause: a.cause, kpi_due_date: kpiDue });
    // 잡아 둔 출하가 옛 날짜에 남으면 거래처 화면에 두 날짜가 함께 보인다 → 함께 옮기거나, 남은 건수를 알려 준다
    const planned = await cx.tx.query<{ id: string; shipment_no: string; planned_date: string | null }>(`select id, shipment_no, planned_date from shipments where order_id = $1 and status = 'PLANNED' and planned_date is distinct from $2 for update`, [a.orderId, a.newDate]);
    if (a.moveShipments && planned.length) {
      await cx.tx.query(`update shipments set planned_date = $2, version = version + 1 where id = any($1)`, [planned.map((s) => s.id), a.newDate]);
      for (const s of planned) await cx.audit("shipment", s.id, { plannedDate: s.planned_date }, { plannedDate: a.newDate, reason: "약속 출하일 변경" }, o.case_no);
    }
    await rescheduleAll(cx);
    await cx.audit("order", a.orderId, { promised: o.promised_date, kpiDue: o.kpi_due_date }, { promised: a.newDate, kpiDue, cause: a.cause, reason: a.reason, note: a.note }, o.case_no);
    await cx.emit({ type: "DUE_CHANGED", entityType: "order", entityId: a.orderId, caseNo: o.case_no, customerId: o.customer_id, payload: { from: o.promised_date, to: a.newDate, cause: a.cause, reason: a.reason, note: a.note } });
    const f = (await shipForecast(cx.tx, cx.today)).get(a.orderId);
    // 거래처 화면에 실제로 볼 계정이 있는지 — 없으면 '알렸다'고 말하지 않는다
    const accounts = (await cx.tx.query<{ n: number }>(`select count(*)::int as n from members where customer_id = $1 and role = 'customer' and active`, [o.customer_id]))[0].n;
    return { promised: a.newDate, forecast: f?.ship ?? null, stillLate: Math.max(0, f?.lateDays ?? 0), moved: a.moveShipments ? planned.length : 0, shipmentsLeft: a.moveShipments ? 0 : planned.length, portalAccounts: accounts };
});

/** 화면용: 계획을 저장하지 않고 미리 계산 (긴급 주문 영향 미리보기) */
export function previewRush(items: WorkItem[], rushId: string, cfg: Parameters<typeof schedule>[1], today: string) {
  const before = schedule(items, cfg, today);
  const after = schedule(
    items.map((i) => (i.id === rushId ? { ...i, priority: 0 } : i)),
    cfg,
    today,
  );
  return compareSchedules(before, after, cfg);
}

export async function costParamsForPlan(tx: Tx) {
  return activeCost(tx);
}

export const areaOf = (w: number, h: number) => areaM2(w, h);
