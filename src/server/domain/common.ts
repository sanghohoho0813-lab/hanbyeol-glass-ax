/** 도메인 공통: 행 ↔ 엔진 타입, 설정·재고 불러오기, 주문 수량 재계산 */
import type { GlassNames } from "@/lib/shared/glassName";
import { lateDaysOf, type FeeTerm } from "@/lib/engine/lateFee";
import { nextWorkday, workdaysBetween } from "@/lib/engine/calendar";
import { DEMO_COST_PARAMS, DEMO_FACTORY_CONFIG, type CostParams, type FactoryConfig } from "@/lib/engine/config";
import { customerStage, deriveOrderStatus, needCut, readyForInspection, type LineProgress, type OrderStatus } from "@/lib/engine/progress";
import { schedule, stageWork, type ScheduleResult, type WorkItem } from "@/lib/engine/schedule";
import type { EngineContext, MergeCandidate } from "@/lib/engine/quoteEngine";
import type { LineSpec, Material, RemnantStock, SheetSku } from "@/lib/engine/types";
import { materialMap } from "@/lib/engine/config";
import { planMaterials, type Incoming, type MatDemand, type MaterialInput, type MaterialPlan, type PlanShort } from "@/lib/engine/material";
import { AppError } from "@/lib/shared/errors";
import { lineQty, type LineQty, type Ply, type StageRec } from "@/lib/engine/lineQty";
import type { Tx } from "../sql";
import { elevated } from "../context";

export interface RfqLineRow {
  id: string;
  line_no: number;
  label: string;
  kind: LineSpec["kind"];
  plies: LineSpec["plies"];
  interlayer: LineSpec["interlayer"] | null;
  width_mm: number;
  height_mm: number;
  qty: number;
  edge: LineSpec["edge"];
  holes: LineSpec["holes"];
  notches: number;
  cutouts: number;
  rotation_allowed: boolean;
  note: string;
}

export function lineSpecOf(r: RfqLineRow, key = `L${r.line_no}`): LineSpec {
  return {
    key,
    label: r.label,
    kind: r.kind,
    plies: r.plies,
    interlayer: r.interlayer ?? undefined,
    widthMm: r.width_mm,
    heightMm: r.height_mm,
    qty: r.qty,
    edge: r.edge,
    holes: r.holes ?? [],
    notches: r.notches,
    cutouts: r.cutouts,
    rotationAllowed: r.rotation_allowed,
  };
}

export async function activeConfig(tx: Tx): Promise<FactoryConfig> {
  const r = (await tx.query<{ config: FactoryConfig; version_no: number; status: FactoryConfig["status"] }>(`select config, version_no, status from factory_configs where active order by version_no desc limit 1`))[0];
  // 활성 제조조건이 없거나(설정 누락) 이 역할로 보이지 않으면 데모 값으로 대신하지 않고 멈춘다
  if (!r) throw new AppError("CONFIG", "사용 중인 제조조건이 없습니다. 설정에서 제조조건을 저장하거나 관리자에게 문의하세요.");
  return { ...DEMO_FACTORY_CONFIG, ...r.config, version: r.version_no, status: r.status };
}

/**
 * 원가 설정 — 계산(견적 엔진·정산·KPI)용. 영업·생산 DB 역할은 원가 표를 읽을 수 없으므로 서버 정의 계산으로 읽는다.
 * 반환값을 화면 응답에 그대로 넣지 말 것 (응답은 역할별 DTO에서 원가를 뺀다 — tests/integration/staffCost.test.ts).
 */
export async function activeCost(tx: Tx): Promise<CostParams> {
  const r = (await elevated(tx, () => tx.query<{ params: CostParams; version_no: number; source: CostParams["source"]; base_source: CostParams["baseSource"] }>(`select params, version_no, source, base_source from cost_params where active order by version_no desc limit 1`)))[0];
  if (!r) throw new AppError("CONFIG", "사용 중인 원가 설정이 없거나 이 역할로 볼 수 없습니다.");
  return { ...DEMO_COST_PARAMS, ...r.params, version: r.version_no, source: r.source, baseSource: r.base_source };
}

export async function materials(tx: Tx): Promise<Material[]> {
  const rows = await tx.query<{ id: string; code: string; name: string; base: Material["base"]; thickness_mm: number; coated: boolean }>(`select id, code, name, base, thickness_mm, coated from materials where active order by base, thickness_mm`);
  return rows.map((r) => ({ id: r.id, code: r.code, name: r.name, base: r.base, thicknessMm: r.thickness_mm, coated: r.coated }));
}

/** 재질 id → 이름 (쓰지 않게 된 재질도 지난 문서에 필요하므로 모두) */
export async function glassNames(tx: Tx): Promise<GlassNames> {
  return new Map((await tx.query<{ id: string; name: string }>(`select id, name from materials`)).map((r) => [r.id, r.name]));
}

/** 사용 중인 원판 규격 (ids를 주면 사용을 중지한 것도 그 규격만) */
export async function skus(tx: Tx, ids?: string[]): Promise<SheetSku[]> {
  // 원판 단가는 계산용 (영업·생산 DB 역할은 단가 열을 읽을 수 없다 → 서버 정의 계산)
  const rows = await elevated(tx, () => tx.query<{ id: string; material_id: string; width_mm: number; height_mm: number; unit_cost: number; price_status: string }>(`select id, material_id, width_mm, height_mm, unit_cost, price_status from sheet_skus where ${ids ? "id = any($1)" : "active"} order by material_id, width_mm desc`, ids ? [ids] : []));
  return rows.map((r) => ({ id: r.id, materialId: r.material_id, widthMm: r.width_mm, heightMm: r.height_mm, unitCost: r.unit_cost, priceStatus: r.price_status as "HYPOTHESIS" | "CONFIRMED" }));
}

/** 원판 규격별 재고·예약·가용 */
export async function sheetStock(tx: Tx): Promise<Record<string, { onHand: number; reserved: number; available: number }>> {
  const rows = await tx.query<{ sku_id: string; on_hand: number; reserved: number }>(`select sku_id, coalesce(sum(d_on_hand),0)::int as on_hand, coalesce(sum(d_reserved),0)::int as reserved from inventory_moves group by sku_id`);
  const out: Record<string, { onHand: number; reserved: number; available: number }> = {};
  for (const r of rows) out[r.sku_id] = { onHand: Number(r.on_hand), reserved: Number(r.reserved), available: Number(r.on_hand) - Number(r.reserved) };
  return out;
}

export async function availableRemnants(tx: Tx): Promise<RemnantStock[]> {
  const rows = await tx.query<{ id: string; material_id: string; width_mm: number; height_mm: number }>(`select id, material_id, width_mm, height_mm from remnants where status = 'AVAILABLE' order by created_at`);
  return rows.map((r) => ({ id: r.id, materialId: r.material_id, widthMm: r.width_mm, heightMm: r.height_mm }));
}

export interface OrderLineRow {
  id: string;
  order_id: string;
  line_no: number;
  description: string;
  spec: LineSpec;
  qty: number;
  unit_price: number;
  amount: number;
  cut_qty: number;
  tempered_qty: number;
  laminated_qty: number;
  passed_qty: number;
  failed_qty: number;
  shipped_qty: number;
  progress?: { needCut?: Record<string, number>; lamDef?: number; inspFailed?: number } | null;
}

export function lineProgress(l: OrderLineRow, delivered = 0): LineProgress {
  return {
    qty: l.qty,
    needsTemper: l.spec.plies.some((p) => p.process !== "ANNEALED"),
    needsLaminate: l.spec.kind === "LAMINATED",
    cut: l.cut_qty,
    tempered: l.tempered_qty,
    laminated: l.laminated_qty,
    passed: l.passed_qty,
    failed: l.failed_qty,
    shipped: l.shipped_qty,
    delivered,
    needCutBy: l.progress?.needCut,
  };
}

/**
 * 열린 생산계획(재단 전)에 잡혀 있는 수량 (제품 단위)
 * 키: "주문줄id|재질" (재질별 계획) — 그리고 줄 단위 키 "주문줄id"에는 재질 중 최대값 (화면 표시용)
 */
export async function plannedOpenUnits(tx: Tx): Promise<Map<string, number>> {
  const rows = await tx.query<{ order_line_id: string; material_id: string; pieces: number }>(`select i.order_line_id, p.material_id, sum(i.pieces)::int as pieces from cut_plan_items i join cut_plans p on p.id = i.cut_plan_id where p.status in ('PLANNED','RELEASED') group by i.order_line_id, p.material_id`);
  const m = new Map<string, number>();
  for (const r of rows) {
    m.set(`${r.order_line_id}|${r.material_id}`, Number(r.pieces));
    m.set(r.order_line_id, Math.max(m.get(r.order_line_id) ?? 0, Number(r.pieces)));
  }
  return m;
}

/** 줄의 공정 기록 → 재질별 수량 계산 (lineQty) */
export function lineQtyOf(l: OrderLineRow, results: { stage: string; lines: { orderLineId: string; good: number; defect: number; materialId?: string | null; plies?: boolean }[] }[], insps: { lines: { orderLineId: string; passed: number; failed: number }[] }[], shipped = 0): LineQty {
  const recs: StageRec[] = [];
  for (const r of results) for (const x of r.lines) if (x.orderLineId === l.id) recs.push({ stage: r.stage as StageRec["stage"], good: x.good ?? 0, defect: x.defect ?? 0, materialId: x.materialId ?? null, plies: !!x.plies });
  const ins = insps.flatMap((r) => r.lines.filter((x) => x.orderLineId === l.id).map((x) => ({ passed: x.passed, failed: x.failed })));
  return lineQty({ qty: l.qty, kind: l.spec.kind, plies: l.spec.plies as Ply[], results: recs, inspections: ins, shipped });
}

/**
 * 주문 줄의 공정별 남은 개수 (제품 단위 · 접합유리도 완성품 1장이 1) — 일정 계산과 화면의 진행 막대가 같은 값을 쓴다.
 * 뒤 공정 불량·검사 불합격만큼 앞 공정을 다시 거친다.
 */
export function stageLeft(l: OrderLineRow): { cut: number; temper: number; laminate: number; inspect: number } {
  const p = lineProgress(l);
  const insp = l.progress?.inspFailed ?? 0;
  const pos = (n: number) => Math.max(0, n);
  return {
    cut: needCut(p),
    temper: p.needsTemper ? pos(l.qty + (l.progress?.lamDef ?? 0) + insp - l.tempered_qty) : 0,
    laminate: p.needsLaminate ? pos(l.qty + insp - l.laminated_qty) : 0,
    inspect: pos(l.qty - l.passed_qty),
  };
}

/** 지금 검사할 수 있는 수량 = 마지막 공정까지 끝난 수량 − 이미 검사한 수량(합격·불합격) — 검사 저장·주문 화면·품질 화면이 같은 값을 쓴다 */
export function inspectWaiting(l: OrderLineRow): number {
  return Math.max(0, readyForInspection(lineProgress(l)) - l.passed_qty - (l.progress?.inspFailed ?? 0));
}

/** 아직 출하가 남은 주문 상태 (보류 제외) */
export const TO_SHIP_STATUSES = ["CONFIRMED", "SCHEDULED", "IN_PRODUCTION", "READY_TO_SHIP", "PARTIALLY_SHIPPED"] as const;

/** 아직 다 들어오지 않은 원판 발주 (남은 장수) — 단가는 다루지 않는다 */
export async function openPurchases(tx: Tx): Promise<Incoming[]> {
  const rows = await tx.query<{ id: string; sku_id: string; left: number; expected_on: string }>(`select id, sku_id, (qty - received_qty)::int as left, expected_on from sheet_orders where status = 'ORDERED' and qty > received_qty`);
  return rows.map((r) => ({ id: r.id, skuId: r.sku_id, qty: Number(r.left), date: r.expected_on }));
}

/**
 * 확정 주문 전체가 원판을 어떻게 나눠 쓰는가 (급한 순서 · 재고 → 입고 예정 → 새 발주).
 * 보류 주문은 순서에 넣지 않는다 (이미 예약한 원판은 예약대로 남는다).
 */
export async function materialPlan(tx: Tx, cfg: FactoryConfig, today: string): Promise<MaterialPlan> {
  return planMaterials(await materialInput(tx, cfg, today));
}

/** 위 계산에 넣는 값 — 견적(새 주문 끼워 넣기)·긴급 미리보기(순서 바꾸기)는 이 값을 고쳐 같은 계산을 다시 돌린다 */
export async function materialInput(tx: Tx, cfg: FactoryConfig, today: string): Promise<MaterialInput> {
  const [sk, stock, remnants, incoming, planned] = await Promise.all([skus(tx), sheetStock(tx), availableRemnants(tx), openPurchases(tx), plannedOpenUnits(tx)]);
  const lines = await tx.query<OrderLineRow & { due: string | null; priority: number }>(`select ol.*, o.promised_date as due, o.priority from order_lines ol join orders o on o.id = ol.order_id where o.status = any($1) order by ol.order_id, ol.line_no`, [[...TO_SHIP_STATUSES]]);
  const demands = new Map<string, MatDemand>();
  for (const l of lines) {
    const lp = lineProgress(l);
    const allow = cfg.cutting.cutAllowanceMm[l.spec.edge] ?? 0;
    l.spec.plies.forEach((ply, pi) => {
      const units = needCut(lp, ply.materialId) - (planned.get(`${l.id}|${ply.materialId}`) ?? 0);
      if (units <= 0) return;
      const key = `${l.order_id}|${ply.materialId}`;
      const d = demands.get(key) ?? { orderId: l.order_id, priority: l.priority, due: l.due ?? undefined, materialId: ply.materialId, pieces: [] };
      for (let u = 0; u < units; u++) d.pieces.push({ id: `${l.id}#${u + 1}-p${pi + 1}`, ref: l.id, materialId: ply.materialId, w: l.spec.widthMm + allow, h: l.spec.heightMm + allow, rotatable: l.spec.rotationAllowed });
      demands.set(key, d);
    });
  }
  // 세워 둔 계획이 아직 못 잡은 원판 — 묶인 주문 중 보류가 아닌 것만, 순서는 그중 가장 급한 주문으로
  const plans = await tx.query<{ order_ids: string[]; sku_id: string; sheets: number; priority: number; due: string | null }>(
    `select x.order_ids, s.key as sku_id, x.priority, x.due, (s.value::int - coalesce((select sum(m.d_reserved) from inventory_moves m where m.ref_id = x.id and m.sku_id = s.key), 0))::int as sheets
       from (select p.id, p.metrics, array_agg(o.id order by o.priority, o.promised_date nulls last, o.id) as order_ids, min(o.priority)::int as priority,
                    (array_agg(o.promised_date order by o.priority, o.promised_date nulls last, o.id))[1] as due
               from cut_plans p join lateral jsonb_array_elements_text(p.order_ids) i(id) on true join orders o on o.id = i.id and o.status = any($1)
              where p.status = 'PLANNED' group by p.id, p.metrics) x
       cross join lateral jsonb_each_text(x.metrics->'sheetsBySku') s order by x.id, s.key`,
    [[...TO_SHIP_STATUSES]],
  );
  const planShorts: PlanShort[] = plans.filter((p) => Number(p.sheets) > 0).map((p) => ({ orderIds: p.order_ids, skuId: p.sku_id, sheets: Number(p.sheets), priority: p.priority, due: p.due ?? undefined }));
  // 사용을 중지했는데 계획이 아직 기다리는 규격
  const gone = [...new Set(planShorts.map((p) => p.skuId))].filter((id) => !sk.some((x) => x.id === id));
  const retired = gone.length ? await skus(tx, gone) : [];
  return { demands: [...demands.values()], planShorts, skus: sk, retired, available: Object.fromEntries([...sk, ...retired].map((x) => [x.id, stock[x.id]?.available ?? 0])), remnants, incoming, cfg, today };
}

/**
 * 열린 주문의 남은 작업 — 견적·긴급 미리보기·생산 일정·지연 예상이 모두 이 계산 하나를 쓴다.
 * 공정별로 아직 안 끝난 수량만 센다 (이미 끝난 재단·강화를 다시 할 일로 세지 않는다).
 * 원판이 모자란 주문은 원판이 들어오는 날부터 시작할 수 있다 (material: 원판 몫 계산을 이미 했으면 넘긴다).
 */
export async function remainingWork(tx: Tx, cfg: FactoryConfig, mats: Material[], today: string, material?: MaterialPlan): Promise<(WorkItem & { plannedShip: string | null; shipUnknown: boolean; status: string; noSheet: number })[]> {
  const orders = await tx.query<{ id: string; case_no: string; status: string; promised_date: string | null; planned_ship_date: string | null; ship_unknown: boolean; priority: number; customer_name: string }>(
    `select o.id, o.case_no, o.status, o.promised_date, o.planned_ship_date, o.ship_unknown, o.priority, c.name as customer_name from orders o join customers c on c.id = o.customer_id where o.status = any($1) order by o.promised_date nulls last, o.id`,
    [[...TO_SHIP_STATUSES]],
  );
  if (!orders.length) return [];
  const lines = new Map<string, OrderLineRow[]>();
  for (const l of await tx.query<OrderLineRow>(`select * from order_lines where order_id = any($1)`, [orders.map((o) => o.id)])) lines.set(l.order_id, [...(lines.get(l.order_id) ?? []), l]);
  const mm = materialMap(mats);
  const mp = material ?? (await materialPlan(tx, cfg, today));
  return orders.map((o) => {
    const ls = lines.get(o.id) ?? [];
    const remain = (f: (l: OrderLineRow) => number) => ls.map((l) => ({ ...l.spec, qty: Math.max(0, f(l)) })).filter((l) => l.qty > 0);
    const of = (f: (l: OrderLineRow) => number, stages: string[]) => stageWork(remain(f), cfg, mm).filter((s) => stages.includes(s.stage));
    const stages = [
      ...of((l) => stageLeft(l).cut, ["CUT", "DRILL", "EDGE"]),
      ...of((l) => stageLeft(l).temper, ["TEMPER"]),
      ...of((l) => stageLeft(l).laminate, ["LAMINATE"]),
      ...of((l) => stageLeft(l).inspect, ["INSPECT"]),
    ];
    return { id: o.id, caseNo: o.case_no, label: o.customer_name, due: o.promised_date ?? undefined, priority: o.priority, release: mp.orders.get(o.id)?.release ?? "0000-00-00", stages, plannedShip: o.planned_ship_date, shipUnknown: o.ship_unknown, status: o.status, noSheet: mp.orders.get(o.id)?.unplaced ?? 0 };
  });
}

/** 견적·긴급 계산에 넣는 다른 주문의 남은 작업 (할 일이 남은 주문만) */
export async function openWork(tx: Tx, cfg: FactoryConfig, mats: Material[], today: string, material?: MaterialPlan): Promise<WorkItem[]> {
  return (await remainingWork(tx, cfg, mats, today, material)).filter((w) => w.stages.length).map(({ plannedShip: _p, shipUnknown: _u, status: _s, noSheet: _n, ...w }) => w);
}

export interface ShipForecast {
  /** 지금부터 남은 작업을 그대로 진행할 때 출하할 수 있는 날 — 맞는 원판 규격이 없으면 말할 수 없다(null) */
  ship: string | null;
  due: string | null;
  /** 약속일을 넘기는 날수 (달력일 · 0이면 약속일 안) */
  lateDays: number;
  /** 원판이 다 모이는 날 — 재고로 만들 수 있으면 null */
  materialOn: string | null;
  /** 새로 발주해야 하는 원판 장수 (materialOn은 '오늘 발주하면' 들어오는 날) */
  sheetsToOrder: number;
  /** 등록된 원판 규격에 들어가지 않는 조각 수 */
  noSheet: number;
  /** 늦게 들어올 발주를 기다리지 않고 오늘 따로 발주했을 때의 출하일 (더 빠를 때만) */
  shipIfOrdered: string | null;
}

/** 약속일을 지키기 어려운 주문인가 — 날짜로 늦거나, 맞는 원판 규격이 없어 날짜를 말할 수도 없거나 (모든 화면의 '지연 위험'이 이 판정 하나) */
export const atRisk = (f: Pick<ShipForecast, "lateDays" | "noSheet">) => f.lateDays > 0 || f.noSheet > 0;

/**
 * 지금 기준 출하 예상 (저장하지 않음). 저장된 계획 출하일은 계획을 세운 날의 값이라
 * ① 계획 전 주문에는 없고 ② 날이 지나면 낡는다 → 지연 위험은 항상 이 값으로 판단한다.
 */
export async function shipForecast(tx: Tx, today: string, cfg?: FactoryConfig, mats?: Material[], material?: MaterialPlan): Promise<Map<string, ShipForecast>> {
  const c = cfg ?? (await activeConfig(tx));
  const mp = material ?? (await materialPlan(tx, c, today));
  const work = await remainingWork(tx, c, mats ?? (await materials(tx)), today, mp);
  // 입고 예정이 늦은 주문이 있을 때만: 그 주문들을 오늘 따로 발주했다고 보고 한 번 더
  const again = [...mp.orders.values()].filter((o) => o.releaseIfOrdered);
  const alt = again.length ? new Map(shipDates(work.map((w) => ({ ...w, release: mp.orders.get(w.id)?.releaseIfOrdered ?? w.release })), c, today).items.map((i) => [i.id, i.shipDate])) : null;
  return new Map(
    shipDates(work, c, today).items.map((i): [string, ShipForecast] => {
      const m = mp.orders.get(i.id);
      const other = m?.releaseIfOrdered ? alt!.get(i.id)! : null;
      const base = { due: i.due ?? null, materialOn: m?.release ?? null, sheetsToOrder: m?.toOrder ?? 0, noSheet: m?.unplaced ?? 0 };
      if (base.noSheet) return [i.id, { ...base, ship: null, lateDays: 0, shipIfOrdered: null }];
      return [i.id, { ...base, ship: i.shipDate, lateDays: lateDaysOf(i.due, i.shipDate), shipIfOrdered: other && other < i.shipDate ? other : null }];
    }),
  );
}

/** 유한용량 일정 + 만들 것이 다 끝난 주문은 다음 근무일에 바로 출하 가능으로 */
export function shipDates(work: WorkItem[], cfg: FactoryConfig, today: string): ScheduleResult {
  const res = schedule(work, cfg, today);
  const start = nextWorkday(today, cfg);
  return { ...res, items: res.items.map((i) => (i.slots.length ? i : { ...i, completion: start, shipDate: start, lateDays: i.due ? workdaysBetween(i.due, start, cfg) : 0, onTime: !i.due || start <= i.due })) };
}

/** 주문별 지체상금 조건 (공급가 · 거래처의 하루 지체상금률) */
export async function feeTerms(tx: Tx, orderIds: string[]): Promise<FeeTerm[]> {
  if (!orderIds.length) return [];
  const rows = await tx.query<{ id: string; amount: number; pct: number | null }>(`select o.id, o.supply_amount as amount, c.late_fee_pct as pct from orders o join customers c on c.id = o.customer_id where o.id = any($1)`, [orderIds]);
  return rows.map((r) => ({ id: r.id, amount: Number(r.amount), pctPerDay: r.pct === null ? null : Number(r.pct) }));
}

/** 아직 재단 전인 다른 주문 (통합 생산 후보) */
export async function mergeCandidates(tx: Tx): Promise<MergeCandidate[]> {
  const orders = await tx.query<{ id: string; case_no: string; promised_date: string | null; customer_name: string }>(
    `select o.id, o.case_no, o.promised_date, c.name as customer_name from orders o join customers c on c.id = o.customer_id
     where o.status in ('CONFIRMED','SCHEDULED')
       and not exists (select 1 from cut_plan_items i join cut_plans p on p.id = i.cut_plan_id join order_lines ol on ol.id = i.order_line_id where ol.order_id = o.id and p.status in ('RELEASED','CUT'))
     order by o.promised_date nulls last limit 30`,
  );
  if (!orders.length) return [];
  const lines = await tx.query<OrderLineRow>(`select * from order_lines where order_id = any($1)`, [orders.map((o) => o.id)]);
  return orders
    .map((o) => ({
      orderId: o.id,
      caseNo: o.case_no,
      label: o.customer_name,
      promisedDate: o.promised_date ?? undefined,
      lines: lines.filter((l) => l.order_id === o.id && l.cut_qty === 0).map((l) => ({ ...l.spec, key: `L${l.line_no}`, qty: l.qty })),
    }))
    .filter((m) => m.lines.length > 0);
}

export async function engineContext(tx: Tx, today: string): Promise<EngineContext> {
  const [cfg, cost, mats, sk, stock] = await Promise.all([activeConfig(tx), activeCost(tx), materials(tx), skus(tx), sheetStock(tx)]);
  const input = await materialInput(tx, cfg, today);
  const plan = planMaterials(input);
  return {
    cfg,
    cost,
    materials: mats,
    skus: sk,
    sheetStock: Object.fromEntries(sk.map((x) => [x.id, Math.max(0, stock[x.id]?.available ?? 0)])),
    material: { input, plan },
    remnants: input.remnants,
    openWork: await openWork(tx, cfg, mats, today, plan),
    mergeCandidates: await mergeCandidates(tx),
  };
}

/**
 * 주문 줄 수량을 실적(유효 기록만)에서 다시 계산하고, 주문 상태·거래처 단계를 갱신한다.
 * 정정·취소가 있어도 합계가 어긋나지 않게 항상 원본 기록에서 다시 계산한다.
 */
export async function recomputeOrder(tx: Tx, orderId: string): Promise<{ status: OrderStatus; stage: string; changed: boolean }> {
  const order = (await tx.query<{ id: string; status: OrderStatus; customer_stage: string; version: number }>(`select id, status, customer_stage, version from orders where id = $1 for update`, [orderId]))[0];
  if (!order) throw new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");
  const lines = await tx.query<OrderLineRow>(`select * from order_lines where order_id = $1 order by line_no`, [orderId]);
  const results = await tx.query<{ stage: string; lines: { orderLineId: string; good: number; defect: number; materialId?: string | null; plies?: boolean }[] }>(`select stage, lines from production_results where order_id = $1 and status = 'ACTIVE'`, [orderId]);
  const insps = await tx.query<{ lines: { orderLineId: string; passed: number; failed: number }[] }>(`select lines from inspections where order_id = $1 and status = 'ACTIVE'`, [orderId]);
  const ships = await tx.query<{ status: string; lines: { orderLineId: string; qty: number }[] }>(`select status, lines from shipments where order_id = $1 and status in ('DISPATCHED','DELIVERED')`, [orderId]);
  const planned = Number((await tx.query<{ n: number }>(`select count(*)::int as n from cut_plan_items i join cut_plans p on p.id = i.cut_plan_id join order_lines ol on ol.id = i.order_line_id where ol.order_id = $1 and p.status <> 'CANCELLED'`, [orderId]))[0].n) > 0;
  const rework = Number((await tx.query<{ n: number }>(`select coalesce(sum(qty),0)::int as n from rework_orders where order_id = $1 and status in ('OPEN','IN_PROGRESS') and decision = 'REMAKE'`, [orderId]))[0].n);
  const delivered = new Map<string, number>();
  const progress: LineProgress[] = [];
  for (const l of lines) {
    const shipped = ships.reduce((s, r) => s + r.lines.filter((x) => x.orderLineId === l.id).reduce((a, x) => a + x.qty, 0), 0);
    const deliv = ships.filter((r) => r.status === "DELIVERED").reduce((s, r) => s + r.lines.filter((x) => x.orderLineId === l.id).reduce((a, x) => a + x.qty, 0), 0);
    delivered.set(l.id, deliv);
    // 재질별·공정별 수량을 한 함수로 계산 (부분 생산·재제작·접합 판 재질이 달라도 같은 규칙)
    const q = lineQtyOf(l, results, insps, shipped);
    if (shipped > q.passed) throw new AppError("STATE", `출하 수량(${shipped})이 합격 수량(${q.passed})보다 많아집니다. 출하를 먼저 정정하세요.`);
    const row = { cut_qty: q.cutUnits, tempered_qty: q.needsTemper ? q.temperedUnits : 0, laminated_qty: q.lamGood, passed_qty: q.passed, failed_qty: q.failedTotal, shipped_qty: shipped };
    const progressJson = { needCut: q.needCut, cutGood: q.cutGood, cutDef: q.cutDef, temperGood: q.temperGood, temperDef: q.temperDef, lamDef: q.lamDef, inspFailed: q.inspFailed, temperCap: q.temperCap, lamCap: q.lamCap, inspectable: q.inspectable };
    await tx.query(`update order_lines set cut_qty = $2, tempered_qty = $3, laminated_qty = $4, passed_qty = $5, failed_qty = $6, shipped_qty = $7, progress = $8 where id = $1`, [l.id, row.cut_qty, row.tempered_qty, row.laminated_qty, row.passed_qty, row.failed_qty, row.shipped_qty, JSON.stringify(progressJson)]);
    progress.push(lineProgress({ ...l, ...row, progress: progressJson }, deliv));
  }
  const status = deriveOrderStatus({ status: order.status, planned, lines: progress, openRework: rework });
  const st = customerStage({ status, planned, lines: progress, openRework: rework });
  const changed = status !== order.status || st.stage !== order.customer_stage;
  if (changed) await tx.query(`update orders set status = $2, customer_stage = $3, version = version + 1, updated_at = now() where id = $1`, [orderId, status, st.stage]);
  return { status, stage: st.stage, changed };
}
