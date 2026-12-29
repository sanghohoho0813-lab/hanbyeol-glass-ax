/** 내부: 생산계획 · 재고 · 품질 · 주문 상세 · 기술 비교시험 */
import { v } from "@/lib/shared/v";
import { AppError } from "@/lib/shared/errors";
import { materialMap } from "@/lib/engine/config";
import { nestBaseline, nestOptimized, validateNest, type NestPiece, type NestStock } from "@/lib/engine/nesting";
import { planFurnace } from "@/lib/engine/furnace";
import { needCut } from "@/lib/engine/progress";
import { feeChange } from "@/lib/engine/lateFee";
import { planMaterials } from "@/lib/engine/material";
import { STAGES } from "@/lib/engine/schedule";
import { addWorkdays } from "@/lib/engine/calendar";
import { mulberry32, type LineSpec } from "@/lib/engine/types";
import { query } from "../kernel";
import type { Tx } from "../sql";
import { caseEvents, costOk, marginGradeSql } from "./redact";
import { stripNestCost } from "@/lib/engine/salesView";
import { activeConfig, availableRemnants, feeTerms, lineProgress, materialInput, materials, openWork, plannedOpenUnits, inspectWaiting, atRisk, shipForecast, stageLeft, TO_SHIP_STATUSES, sheetStock, skus, type OrderLineRow } from "../domain/common";
import { previewRush } from "../domain/production";

const INTERNAL = ["ceo", "office", "production"] as const;

export const productionBoard = query({ name: "prod.board", roles: [...INTERNAL], args: v.obj({}) }).run(async (qx) => {
  const tx = qx.tx;
  const cfg = await activeConfig(tx);
  const orders = await tx.query<{ id: string; case_no: string; status: string; promised_date: string | null; planned_ship_date: string | null; priority: number; customer_name: string; version: number; site_name: string }>(
    `select o.id, o.case_no, o.status, o.promised_date, o.planned_ship_date, o.priority, o.version, o.site_name, c.name as customer_name from orders o join customers c on c.id = o.customer_id where o.status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION','READY_TO_SHIP','PARTIALLY_SHIPPED','ON_HOLD') order by o.promised_date nulls last`,
  );
  const lines = orders.length ? await tx.query<OrderLineRow>(`select * from order_lines where order_id = any($1) order by line_no`, [orders.map((o) => o.id)]) : [];
  const forecast = await shipForecast(tx, qx.today, cfg);
  const open = await plannedOpenUnits(tx);
  const plans = await tx.query(`select id, plan_no, material_id, status, metrics, baseline_metrics, order_ids, planned_date, created_at, released_at, cut_at, version, algorithm from cut_plans where status in ('PLANNED','RELEASED') or (status = 'CUT' and cut_at > now() - interval '14 days') order by created_at desc`);
  const loads = await tx.query(`select f.id, f.load_no, f.process, f.thickness_mm, f.coated, f.status, f.planned_date, f.utilization, f.cycle_sec, f.version, f.cut_plan_id, p.status as plan_status, p.plan_no from furnace_loads f left join cut_plans p on p.id = f.cut_plan_id where f.status = 'PLANNED' or (f.status = 'DONE' and f.done_at > now() - interval '7 days') order by f.planned_date, f.load_no`);
  const shortNow = await planShortNow(tx);
  const jobs = await tx.query<{ order_id: string; stage: string; seq: number; planned_start: string; planned_end: string; work_sec: number; status: string }>(`select order_id, stage, seq, planned_start, planned_end, work_sec, status from production_jobs where order_id = any($1) order by order_id, seq`, [orders.map((o) => o.id)]);
  const rework = await tx.query(`select r.id, r.order_id, r.order_line_id, r.qty, r.defect_type, r.cause, r.decision, r.status, r.version, o.case_no from rework_orders r join orders o on o.id = r.order_id where r.status in ('OPEN','IN_PROGRESS') order by r.created_at`);
  const shaped = orders.map((o) => {
    const ls = lines.filter((l) => l.order_id === o.id).map((l) => {
      const p = lineProgress(l);
      return { id: l.id, lineNo: l.line_no, description: l.description, spec: l.spec, qty: l.qty, cut: l.cut_qty, tempered: l.tempered_qty, laminated: l.laminated_qty, passed: l.passed_qty, failed: l.failed_qty, shipped: l.shipped_qty, needCut: needCut(p), planned: open.get(l.id) ?? 0, inspectWaiting: inspectWaiting(l), needsTemper: p.needsTemper, needsLaminate: p.needsLaminate };
    });
    // 보류 주문은 일정에 넣지 않으므로 약속일이 지났는지만 본다
    const f = forecast.get(o.id);
    const late = f ? atRisk(f) : !!o.promised_date && o.promised_date < qx.today;
    return { ...o, forecast_ship: f?.ship ?? null, late_days: f?.lateDays ?? 0, material_on: f?.materialOn ?? null, sheets_to_order: f?.sheetsToOrder ?? 0, no_sheet: f?.noSheet ?? 0, lines: ls, late, toPlan: ls.reduce((s, l) => s + Math.max(0, l.needCut - l.planned), 0), jobs: jobs.filter((j) => j.order_id === o.id) };
  });
  // 공정별 앞으로 15근무일 부하 (저장된 일정 기준)
  const days: string[] = [];
  let d = qx.today;
  for (let i = 0; i < 15; i++) {
    d = i === 0 ? d : addWorkdays(d, 1, cfg);
    days.push(d);
  }
  const loadByStage: Record<string, { day: string; sec: number }[]> = {};
  for (const st of STAGES) loadByStage[st] = days.map((day) => ({ day, sec: 0 }));
  // 보류 주문은 일정 계산에서 빠진다 → 보류 전에 잡아 둔 작업도 부하에 넣지 않는다
  const held = new Set(orders.filter((o) => o.status === "ON_HOLD").map((o) => o.id));
  for (const j of jobs) {
    if (held.has(j.order_id) || j.status === "DONE" || j.status === "CANCELLED" || !j.planned_start) continue;
    const span = days.filter((x) => x >= j.planned_start && x <= j.planned_end);
    for (const x of span) {
      const slot = loadByStage[j.stage]?.find((s) => s.day === x);
      if (slot) slot.sec += j.work_sec / Math.max(1, span.length);
    }
  }
  // 통합 생산 묶음 후보: 계획 전 주문을 재질별로
  const groups = new Map<string, { materialId: string; orders: Set<string>; pieces: number }>();
  for (const o of shaped.filter((x) => x.toPlan > 0 && x.status !== "ON_HOLD"))
    for (const l of o.lines)
      for (const ply of l.spec.plies) {
        const g = groups.get(ply.materialId) ?? { materialId: ply.materialId, orders: new Set(), pieces: 0 };
        g.orders.add(o.id);
        g.pieces += Math.max(0, l.needCut - l.planned);
        groups.set(ply.materialId, g);
      }
  return {
    today: qx.today,
    orders: shaped,
    plans: plans.map((p) => ({ ...p, short_now: shortNow.get((p as { id: string }).id)?.short ?? 0 })),
    loads,
    rework,
    capacity: Object.fromEntries(STAGES.map((s) => [s, s === "TEMPER" ? cfg.furnace.hoursPerDay * 3600 * cfg.furnace.availability : s === "LAMINATE" ? cfg.laminating.cyclesPerDay * cfg.laminating.autoclaveCycleHours * 3600 : (cfg.capacity as Record<string, { hoursPerDay: number }>)[s].hoursPerDay * 3600])),
    loadByStage,
    mergeGroups: [...groups.values()].filter((g) => g.orders.size > 1).map((g) => ({ materialId: g.materialId, orderIds: [...g.orders], pieces: g.pieces })),
    configStatus: cfg.status,
  };
});

/**
 * 계획을 세울 때 모자랐던 장수가 아니라 지금 모자란 장수 (입고하면 줄어든다).
 * short: 급한 계획부터 재고를 나눠 쓴 뒤 모자란 장수 — 같은 재고를 계획마다 '있다'고 세지 않는다
 * alone: 이 계획만 먼저 작업 지시한다고 볼 때 모자란 장수 (작업 지시할 때의 확인과 같은 계산)
 */
async function planShortNow(tx: Tx): Promise<Map<string, { short: number; alone: number }>> {
  const stock = await sheetStock(tx);
  const rows = await tx.query<{ id: string; sku_id: string; need: number; held: number }>(
    `select p.id, s.key as sku_id, s.value::int as need, coalesce((select sum(m.d_reserved) from inventory_moves m where m.ref_id = p.id and m.sku_id = s.key), 0)::int as held
       from cut_plans p cross join lateral jsonb_each_text(p.metrics->'sheetsBySku') s
       left join lateral (select min(o.priority) as pri, min(o.promised_date) as due from orders o where p.order_ids ? o.id) u on true
      where p.status = 'PLANNED' order by u.pri nulls last, u.due nulls last, p.id, s.key`,
  );
  const have = new Map(Object.entries(stock).map(([id, s]) => [id, Math.max(0, s.available)]));
  const left = new Map(have);
  const out = new Map<string, { short: number; alone: number }>();
  for (const r of rows) {
    const need = Math.max(0, Number(r.need) - Number(r.held));
    const take = Math.min(need, left.get(r.sku_id) ?? 0);
    left.set(r.sku_id, (left.get(r.sku_id) ?? 0) - take);
    const cur = out.get(r.id) ?? { short: 0, alone: 0 };
    out.set(r.id, { short: cur.short + need - take, alone: cur.alone + Math.max(0, need - (have.get(r.sku_id) ?? 0)) });
  }
  return out;
}

export const planDetail = query({ name: "plan.detail", roles: [...INTERNAL], args: v.obj({ planId: v.id("cpl_") }) }).run(async (qx, a) => {
  // 계획 원가 지표(cost_metrics)는 대표만 — 영업·생산 DB 역할은 이 열을 읽을 수 없다
  const p = (await qx.tx.query<Record<string, unknown>>(`select id, plan_no, material_id, status, algorithm, engine_version, layout, metrics, baseline_metrics, order_ids, planned_date, data_class, created_by, released_at, cut_at, cancelled_at, version, created_at${costOk(qx.actor.role) ? ", cost_metrics" : ""} from cut_plans where id = $1`, [a.planId]))[0];
  if (!p) throw new AppError("NOT_FOUND", "생산계획을 찾을 수 없습니다.");
  const items = await qx.tx.query(`select i.order_line_id, i.pieces, ol.line_no, ol.description, ol.spec, o.case_no, o.id as order_id, c.name as customer_name from cut_plan_items i join order_lines ol on ol.id = i.order_line_id join orders o on o.id = ol.order_id join customers c on c.id = o.customer_id where i.cut_plan_id = $1`, [a.planId]);
  const loads = await qx.tx.query(`select id, load_no, process, thickness_mm, coated, status, planned_date, layout, utilization, cycle_sec, version from furnace_loads where cut_plan_id = $1 order by load_no`, [a.planId]);
  const moves = await qx.tx.query(`select m.kind, m.sku_id, m.d_on_hand, m.d_reserved, m.created_at, l.lot_no from inventory_moves m left join sheet_lots l on l.id = m.lot_id where m.ref_id = $1 order by m.created_at`, [a.planId]);
  const created = await qx.tx.query(`select id, width_mm, height_mm, status from remnants where source_plan_id = $1`, [a.planId]);
  const short = (await planShortNow(qx.tx)).get(a.planId);
  return { plan: { ...p, short_now: short?.short ?? 0, short_alone: short?.alone ?? 0 }, items, loads, moves, remnantsCreated: created };
});

export const orderDetail = query({ name: "order.detail", roles: [...INTERNAL], args: v.obj({ orderId: v.id("ord_") }) }).run(async (qx, a) => {
  const priceOk = qx.actor.role !== "production";
  const o = (await qx.tx.query<Record<string, unknown>>(`select o.*, c.name as customer_name, c.id as customer_id from orders o join customers c on c.id = o.customer_id where o.id = $1`, [a.orderId]))[0];
  if (!o) throw new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");
  const lines = await qx.tx.query<OrderLineRow & { note: string }>(`select ol.*, rl.note from order_lines ol join rfq_lines rl on rl.id = ol.rfq_line_id where ol.order_id = $1 order by ol.line_no`, [a.orderId]);
  const plans = await qx.tx.query(`select distinct p.id, p.plan_no, p.status, p.material_id, p.metrics->>'newSheets' as sheets, p.planned_date from cut_plans p join cut_plan_items i on i.cut_plan_id = p.id join order_lines ol on ol.id = i.order_line_id where ol.order_id = $1 order by p.planned_date`, [a.orderId]);
  const results = await qx.tx.query(`select r.id, r.stage, r.lines, r.status, r.corrects_id, r.correction_reason, r.recorded_at, r.note, m.name as recorded_by_name from production_results r left join members m on m.id = r.recorded_by where r.order_id = $1 order by r.recorded_at`, [a.orderId]);
  const inspections = await qx.tx.query(`select i.id, i.lines, i.status, i.corrects_id, i.correction_reason, i.inspected_at, m.name as inspector_name from inspections i left join members m on m.id = i.inspector where i.order_id = $1 order by i.inspected_at`, [a.orderId]);
  const rework = await qx.tx.query(`select id, order_id, order_line_id, inspection_id, qty, defect_type, cause, decision, status, due_impact_days, version, created_at, closed_at${costOk(qx.actor.role) ? ", est_cost, actual_cost" : ""} from rework_orders where order_id = $1 order by created_at`, [a.orderId]);
  const shipments = await qx.tx.query(`select id, shipment_no, status, planned_date, dispatched_at, delivered_at, lines, vehicle, driver, ${priceOk ? "delivery_cost," : ""} version from shipments where order_id = $1 order by created_at`, [a.orderId]);
  const invoices = priceOk ? await qx.tx.query(`select i.*, (i.total - coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id and p.status = 'ACTIVE'),0))::int as outstanding from invoices i where i.order_id = $1 order by created_at`, [a.orderId]) : [];
  const jobs = await qx.tx.query(`select stage, seq, planned_start, planned_end, work_sec, status from production_jobs where order_id = $1 order by seq`, [a.orderId]);
  // 원가 정산·견적 원가는 대표만 · 영업은 판정·추천가·하한가·마진 등급 · 생산은 없음
  const closeout = costOk(qx.actor.role) ? ((await qx.tx.query(`select * from order_closeouts where order_id = $1`, [a.orderId]))[0] ?? null) : null;
  const costing = costOk(qx.actor.role)
    ? ((await qx.tx.query(`select verdict, est_cost, est_margin_rate, recommended_price, floor_price, result->'cost' as cost, result->'merge'->'applied' as merged_with from quote_costings where quote_id = $1`, [o.quote_id]))[0] ?? null)
    : priceOk
      ? ((await qx.tx.query(`select verdict, recommended_price, floor_price, ${marginGradeSql("$2::int", "qc")} as margin_grade from quote_costings qc where quote_id = $1`, [o.quote_id, o.supply_amount]))[0] ?? null)
      : null;
  const events = await caseEvents(qx, o.case_no as string);
  const forecast = (TO_SHIP_STATUSES as readonly string[]).includes(o.status as string) ? ((await shipForecast(qx.tx, qx.today)).get(a.orderId) ?? null) : null;
  const shaped = lines.map((l) => {
    const p = lineProgress(l);
    return { ...l, unit_price: priceOk ? l.unit_price : null, amount: priceOk ? l.amount : null, needCut: needCut(p), left: stageLeft(l), inspectWaiting: inspectWaiting(l), needsTemper: p.needsTemper, needsLaminate: p.needsLaminate };
  });
  return { forecast, order: priceOk ? o : { ...o, supply_amount: null, vat: null, total: null }, lines: shaped, plans, results, inspections, rework, shipments, invoices, jobs, closeout, costing, events, canPrice: priceOk, canCost: costOk(qx.actor.role) };
});

export const inventoryOverview = query({ name: "inventory.overview", roles: [...INTERNAL], args: v.obj({}) }).run(async (qx) => {
  const sk = await skus(qx.tx);
  const bal = await sheetStock(qx.tx);
  const mats = await materials(qx.tx);
  // LOT 매입 단가·원판 기준 단가는 대표만 (남은 수량은 소비·보정 이동 반영)
  const lots = await qx.tx.query(`select l.id, l.lot_no, l.sku_id, l.supplier, l.received_on, l.qty_received, l.data_class, l.cancelled_at, l.cancel_reason${costOk(qx.actor.role) ? ", l.unit_cost" : ""}, (l.qty_received + coalesce((select sum(m.d_on_hand) from inventory_moves m where m.lot_id = l.id and m.kind in ('CONSUME','ADJUST')),0))::int as remaining from sheet_lots l order by l.received_on desc limit 200`);
  const remnants = await qx.tx.query(`select r.id, r.material_id, r.width_mm, r.height_mm, r.status, r.location, r.version, r.created_at, p.plan_no as source_plan, rp.plan_no as reserved_plan from remnants r left join cut_plans p on p.id = r.source_plan_id left join cut_plans rp on rp.id = r.reserved_plan_id where r.status in ('AVAILABLE','RESERVED') order by r.material_id, r.width_mm * r.height_mm desc`);
  const moves = await qx.tx.query(`select m.id, m.kind, m.sku_id, m.d_on_hand, m.d_reserved, m.ref_type, m.note, m.created_at, l.lot_no, p.plan_no from inventory_moves m left join sheet_lots l on l.id = m.lot_id left join cut_plans p on p.id = m.ref_id order by m.created_at desc limit 100`);
  const purchases = await qx.tx.query(`select id, sku_id, (qty - received_qty)::int as left, expected_on from sheet_orders where status = 'ORDERED' and qty > received_qty order by expected_on, created_at`);
  return { purchases, skus: sk.map((s) => ({ ...s, ...(bal[s.id] ?? { onHand: 0, reserved: 0, available: 0 }), unitCost: costOk(qx.actor.role) ? s.unitCost : null })), materials: mats, lots, remnants, moves, canCost: costOk(qx.actor.role) };
});

export const qualityOverview = query({ name: "quality.overview", roles: [...INTERNAL], args: v.obj({ days: v.dflt(v.int({ min: 7, max: 365 }), 90) }) }).run(async (qx, a) => {
  const insp = await qx.tx.query<{ id: string; order_id: string; lines: { orderLineId: string; passed: number; failed: number; defects: { type: string; cause: string; qty: number }[] }[]; status: string; inspected_at: Date | string; case_no: string; customer_name: string; correction_reason: string; corrects_id: string | null }>(
    `select i.id, i.order_id, i.lines, i.status, i.inspected_at, i.correction_reason, i.corrects_id, o.case_no, c.name as customer_name from inspections i join orders o on o.id = i.order_id join customers c on c.id = o.customer_id where i.inspected_at > now() - ($1 || ' days')::interval order by i.inspected_at desc`,
    [String(a.days)],
  );
  const active = insp.filter((i) => i.status === "ACTIVE");
  const passed = active.reduce((s, i) => s + i.lines.reduce((t, l) => t + l.passed, 0), 0);
  const failed = active.reduce((s, i) => s + i.lines.reduce((t, l) => t + l.failed, 0), 0);
  const byType = new Map<string, number>();
  const byCause = new Map<string, number>();
  for (const i of active) for (const l of i.lines) for (const d of l.defects ?? []) {
    byType.set(d.type, (byType.get(d.type) ?? 0) + d.qty);
    byCause.set(d.cause, (byCause.get(d.cause) ?? 0) + d.qty);
  }
  const stageDefects = await qx.tx.query<{ stage: string; defects: number }>(`select stage, sum((x->>'defect')::int)::int as defects from production_results r, jsonb_array_elements(r.lines) x where r.status = 'ACTIVE' and r.recorded_at > now() - ($1 || ' days')::interval group by stage`, [String(a.days)]);
  // 재작업 예상·실제 비용은 대표만
  const rework = await qx.tx.query(`select r.id, r.order_id, r.order_line_id, r.inspection_id, r.qty, r.defect_type, r.cause, r.decision, r.status, r.due_impact_days, r.version, r.created_at, r.closed_at${costOk(qx.actor.role) ? ", r.est_cost, r.actual_cost" : ""}, o.case_no, ol.line_no, ol.description from rework_orders r join orders o on o.id = r.order_id join order_lines ol on ol.id = r.order_line_id order by r.created_at desc limit 100`);
  const queue = await qx.tx.query<OrderLineRow & { case_no: string; customer_name: string; status: string }>(`select ol.*, o.case_no, o.status, c.name as customer_name from order_lines ol join orders o on o.id = ol.order_id join customers c on c.id = o.customer_id where o.status in ('IN_PRODUCTION','SCHEDULED','READY_TO_SHIP','PARTIALLY_SHIPPED') order by o.promised_date nulls last`);
  const pending = queue
    .map((l) => ({ orderId: l.order_id, caseNo: l.case_no, customerName: l.customer_name, orderLineId: l.id, lineNo: l.line_no, description: l.description, ready: inspectWaiting(l) }))
    .filter((x) => x.ready > 0);
  return { days: a.days, inspections: insp, passed, failed, defectRate: passed + failed ? failed / (passed + failed) : null, byType: [...byType.entries()].map(([k, n]) => ({ key: k, n })), byCause: [...byCause.entries()].map(([k, n]) => ({ key: k, n })), stageDefects, rework, pending };
});

/** 긴급 주문 미리보기 (저장 없이) */
export const rushPreview = query({ name: "schedule.rushPreview", roles: [...INTERNAL], args: v.obj({ orderId: v.id("ord_") }) }).run(async (qx, a) => {
  const cfg = await activeConfig(qx.tx);
  const input = await materialInput(qx.tx, cfg, qx.today);
  const plan = planMaterials(input);
  const items = await openWork(qx.tx, cfg, await materials(qx.tx), qx.today, plan);
  if (!items.some((i) => i.id === a.orderId)) throw new AppError("STATE", "생산 전·생산 중 주문만 긴급 처리할 수 있습니다.");
  // 맞는 원판 규격이 없는 주문은 순서를 올려도 만들 수 없다 → 날짜를 지어내지 않는다 (다른 화면의 '계산 불가'와 같게)
  const blocked = new Map(plan.noSheet.map((x) => [x.orderId, x.pieces]));
  if (blocked.has(a.orderId)) return { before: undefined, after: undefined, impacts: [], fee: undefined, noSheet: blocked.get(a.orderId)! };
  const r = previewRush(items, a.orderId, input);
  const { before, after } = r;
  const impacts = r.impacts.filter((i) => !blocked.has(i.id));
  // 늦어지는 만큼의 지체상금 (거래처 조건을 입력한 주문만) — 주문 금액에서 나온 값이라 생산 담당에게는 주지 않는다
  const fee = qx.actor.role === "production" ? undefined : feeChange(impacts, await feeTerms(qx.tx, impacts.map((i) => i.id)));
  return { before, after, impacts, fee, noSheet: 0 };
});

// ─────────────── 기술 비교시험 (같은 조각·같은 조건으로 일반 방식 vs 최적화) ───────────────

const PRESETS: Record<string, { label: string; lines: [number, number, number][] }> = {
  window: { label: "창호 혼합 (거실창·방창·욕실창)", lines: [[1180, 1980, 18], [860, 1950, 14], [590, 1980, 12], [730, 1180, 10], [450, 900, 16]] },
  facade: { label: "외장·대형판 (커튼월)", lines: [[1800, 1200, 14], [1500, 2400, 8], [900, 2400, 10], [600, 1200, 20]] },
  interior: { label: "인테리어 소형 다품종", lines: [[900, 2000, 6], [400, 600, 30], [300, 800, 24], [1200, 600, 12], [250, 250, 40]] },
};

export const labCompare = query({
  name: "lab.compare",
  roles: [...INTERNAL],
  args: v.obj({
    materialId: v.dflt(v.id(), "CL8"),
    mode: v.dflt(v.oneOf(["preset", "random", "custom", "pending"] as const), "preset"),
    preset: v.dflt(v.oneOf(["window", "facade", "interior"] as const), "window"),
    seed: v.dflt(v.int({ min: 1, max: 1_000_000 }), 7),
    count: v.dflt(v.int({ min: 5, max: 300 }), 60),
    rotation: v.dflt(v.bool(), true),
    useRemnants: v.dflt(v.bool(), true),
    custom: v.dflt(v.arr(v.obj({ w: v.int({ min: 50, max: 4000 }), h: v.int({ min: 50, max: 4000 }), qty: v.int({ min: 1, max: 500 }) }), { max: 30 }), []),
  }),
}).run(async (qx, a) => {
  const cfg = await activeConfig(qx.tx);
  const mats = await materials(qx.tx);
  const mm = materialMap(mats);
  const m = mm.get(a.materialId);
  if (!m) throw new AppError("VALIDATION", "재질을 찾을 수 없습니다.");
  const sk = (await skus(qx.tx)).filter((s) => s.materialId === a.materialId);
  let pieces: NestPiece[] = [];
  let source = "";
  if (a.mode === "preset") {
    const p = PRESETS[a.preset];
    source = `프리셋: ${p.label}`;
    p.lines.forEach(([w, h, qty], i) => {
      for (let k = 0; k < qty; k++) pieces.push({ id: `P${i + 1}#${k + 1}`, ref: `P${i + 1}`, materialId: a.materialId, w: w + 2, h: h + 2, rotatable: a.rotation });
    });
  } else if (a.mode === "random") {
    const r = mulberry32(a.seed);
    source = `무작위 ${a.count}장 (시드 ${a.seed})`;
    for (let k = 0; k < a.count; k++) pieces.push({ id: `R#${k + 1}`, ref: `R${k % 6}`, materialId: a.materialId, w: 200 + Math.floor(r() * 1700), h: 200 + Math.floor(r() * 1300), rotatable: a.rotation });
  } else if (a.mode === "custom") {
    source = "직접 입력";
    a.custom.forEach((c, i) => {
      for (let k = 0; k < c.qty; k++) pieces.push({ id: `C${i + 1}#${k + 1}`, ref: `C${i + 1}`, materialId: a.materialId, w: c.w, h: c.h, rotatable: a.rotation });
    });
  } else {
    // 현재 계획 전 주문 전체 (실제 통합 생산 효과 미리보기)
    const lines = await qx.tx.query<OrderLineRow & { case_no: string }>(`select ol.*, o.case_no from order_lines ol join orders o on o.id = ol.order_id where o.status in ('CONFIRMED','SCHEDULED')`);
    const open = await plannedOpenUnits(qx.tx);
    source = "현재 계획 전 주문 (실제 데이터)";
    for (const l of lines) {
      l.spec.plies.forEach((ply, pi) => {
        if (ply.materialId !== a.materialId) return;
        const units = needCut(lineProgress(l), ply.materialId) - (open.get(`${l.id}|${ply.materialId}`) ?? 0);
        const allow = cfg.cutting.cutAllowanceMm[l.spec.edge] ?? 0;
        for (let u = 0; u < units; u++) pieces.push({ id: `${l.case_no}:L${l.line_no}#${u + 1}-p${pi + 1}`, ref: `${l.case_no}`, materialId: a.materialId, w: l.spec.widthMm + allow, h: l.spec.heightMm + allow, rotatable: a.rotation && l.spec.rotationAllowed });
      });
    }
  }
  if (!pieces.length) return { empty: true, source, material: m };
  const bal = await sheetStock(qx.tx);
  const rems = a.useRemnants ? (await availableRemnants(qx.tx)).filter((r) => r.materialId === a.materialId) : [];
  const sheets: NestStock[] = sk.map((s) => ({ kind: "SHEET", id: s.id, materialId: a.materialId, w: s.widthMm, h: s.heightMm, unitCost: s.unitCost, available: Math.max(0, bal[s.id]?.available ?? 0) }));
  const remStocks: NestStock[] = rems.map((r) => ({ kind: "REMNANT", id: r.id, materialId: a.materialId, w: r.widthMm, h: r.heightMm, unitCost: 0, available: 1 }));
  const opts = { kerfMm: cfg.cutting.kerfMm, trimMm: cfg.cutting.trimMm, remnantTrimMm: cfg.cutting.remnantTrimMm, remnantRule: { minShortMm: cfg.cutting.remnantMinShortMm, minLongMm: cfg.cutting.remnantMinLongMm, minAreaM2: cfg.cutting.remnantMinAreaM2 }, useRemnants: false, allowShortage: true };
  const t0 = Date.now();
  const baseline = nestBaseline(pieces, sheets, opts);
  const t1 = Date.now();
  const optimized = nestOptimized(pieces, sheets, opts);
  const t2 = Date.now();
  const withRemnants = a.useRemnants && remStocks.length ? nestOptimized(pieces, [...remStocks, ...sheets], { ...opts, useRemnants: true }) : null;
  const t3 = Date.now();
  const check = (r: typeof baseline, st: NestStock[], useR: boolean) => validateNest(r, pieces, st, { ...opts, useRemnants: useR }).map((i) => `${i.code}: ${i.message}`);
  // 원판 단가·신규 원판 원가는 대표만 (배치 형상·장수·활용률은 모두)
  const view = (r: typeof baseline) => (costOk(qx.actor.role) ? r : stripNestCost(r));
  const furnaceIn = pieces.map((p) => ({ id: p.id, ref: p.ref, process: "TEMPER" as const, thicknessMm: m.thicknessMm, coated: m.coated, w: p.w - 2, h: p.h - 2 }));
  const furnace = planFurnace(furnaceIn, cfg);
  return {
    source,
    material: m,
    pieces: pieces.length,
    conditions: { kerfMm: opts.kerfMm, trimMm: opts.trimMm, rotation: a.rotation, sheetSizes: sk.map((s) => `${s.widthMm}×${s.heightMm}`), remnantRule: opts.remnantRule },
    baseline: { result: view(baseline), ms: t1 - t0, issues: check(baseline, sheets, false) },
    optimized: { result: view(optimized), ms: t2 - t1, issues: check(optimized, sheets, false) },
    withRemnants: withRemnants ? { result: view(withRemnants), ms: t3 - t2, issues: check(withRemnants, [...remStocks, ...sheets], true) } : null,
    canCost: costOk(qx.actor.role),
    furnace: { loads: furnace.totalLoads, avgUtilization: furnace.avgUtilization, cycleSec: furnace.groups[0]?.cycleSec ?? 0 },
    limits: ["휴리스틱 다중 탐색 — 전역 최적해 보장 없음", "일반 방식은 선반형 FFDH(기본 규격 1종·잔재 미사용)로 모사한 비교 기준이며, 한별강화의 실제 현재 재단 방식은 확인되지 않음", "LiSEC·Glaston 등 상용 최적화 결과와의 비교는 같은 조각 세트로 별도 시험 필요"],
  };
});

export function specKey(l: LineSpec) {
  return `${l.kind}|${l.plies.map((p) => p.materialId).join("+")}`;
}
