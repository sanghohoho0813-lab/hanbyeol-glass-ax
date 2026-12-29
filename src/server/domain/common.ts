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

export async function skus(tx: Tx): Promise<SheetSku[]> {
  // 원판 단가는 계산용 (영업·생산 DB 역할은 단가 열을 읽을 수 없다 → 서버 정의 계산)
  const rows = await elevated(tx, () => tx.query<{ id: string; material_id: string; width_mm: number; height_mm: number; unit_cost: number; price_status: string }>(`select id, material_id, width_mm, height_mm, unit_cost, price_status from sheet_skus where active order by material_id, width_mm desc`));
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

/**
 * 열린 주문의 남은 작업 — 견적·긴급 미리보기·생산 일정·지연 예상이 모두 이 계산 하나를 쓴다.
 * 공정별로 아직 안 끝난 수량만 센다 (이미 끝난 재단·강화를 다시 할 일로 세지 않는다).
 */
export async function remainingWork(tx: Tx, cfg: FactoryConfig, mats: Material[], exclude: string[] = []): Promise<(WorkItem & { plannedShip: string | null; status: string })[]> {
  const orders = await tx.query<{ id: string; case_no: string; status: string; promised_date: string | null; planned_ship_date: string | null; priority: number; customer_name: string }>(
    `select o.id, o.case_no, o.status, o.promised_date, o.planned_ship_date, o.priority, c.name as customer_name from orders o join customers c on c.id = o.customer_id where o.status = any($1) order by o.promised_date nulls last, o.id`,
    [[...TO_SHIP_STATUSES]],
  );
  const use = orders.filter((o) => !exclude.includes(o.id));
  if (!use.length) return [];
  const lines = new Map<string, OrderLineRow[]>();
  for (const l of await tx.query<OrderLineRow>(`select * from order_lines where order_id = any($1)`, [use.map((o) => o.id)])) lines.set(l.order_id, [...(lines.get(l.order_id) ?? []), l]);
  const mm = materialMap(mats);
  return use.map((o) => {
    const ls = lines.get(o.id) ?? [];
    const remain = (f: (l: OrderLineRow) => number) => ls.map((l) => ({ ...l.spec, qty: Math.max(0, f(l)) })).filter((l) => l.qty > 0);
    const of = (f: (l: OrderLineRow) => number, stages: string[]) => stageWork(remain(f), cfg, mm).filter((s) => stages.includes(s.stage));
    const stages = [
      ...of((l) => stageLeft(l).cut, ["CUT", "DRILL", "EDGE"]),
      ...of((l) => stageLeft(l).temper, ["TEMPER"]),
      ...of((l) => stageLeft(l).laminate, ["LAMINATE"]),
      ...of((l) => stageLeft(l).inspect, ["INSPECT"]),
    ];
    return { id: o.id, caseNo: o.case_no, label: o.customer_name, due: o.promised_date ?? undefined, priority: o.priority, release: "0000-00-00", stages, plannedShip: o.planned_ship_date, status: o.status };
  });
}

/** 견적·긴급 계산에 넣는 다른 주문의 남은 작업 (할 일이 남은 주문만) */
export async function openWork(tx: Tx, cfg: FactoryConfig, mats: Material[], exclude: string[] = []): Promise<WorkItem[]> {
  return (await remainingWork(tx, cfg, mats, exclude)).filter((w) => w.stages.length).map(({ plannedShip: _p, status: _s, ...w }) => w);
}

export interface ShipForecast {
  /** 지금부터 남은 작업을 그대로 진행할 때 출하할 수 있는 날 */
  ship: string;
  due: string | null;
  /** 약속일을 넘기는 날수 (달력일 · 0이면 약속일 안) */
  lateDays: number;
}

/**
 * 지금 기준 출하 예상 (저장하지 않음). 저장된 계획 출하일은 계획을 세운 날의 값이라
 * ① 계획 전 주문에는 없고 ② 날이 지나면 낡는다 → 지연 위험은 항상 이 값으로 판단한다.
 */
export async function shipForecast(tx: Tx, today: string, cfg?: FactoryConfig, mats?: Material[]): Promise<Map<string, ShipForecast>> {
  const c = cfg ?? (await activeConfig(tx));
  const work = await remainingWork(tx, c, mats ?? (await materials(tx)));
  return new Map(shipDates(work, c, today).items.map((i) => [i.id, { ship: i.shipDate, due: i.due ?? null, lateDays: lateDaysOf(i.due, i.shipDate) }]));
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
export async function mergeCandidates(tx: Tx, exclude: string[] = []): Promise<MergeCandidate[]> {
  const orders = await tx.query<{ id: string; case_no: string; promised_date: string | null; customer_name: string }>(
    `select o.id, o.case_no, o.promised_date, c.name as customer_name from orders o join customers c on c.id = o.customer_id
     where o.status in ('CONFIRMED','SCHEDULED')
       and not exists (select 1 from cut_plan_items i join cut_plans p on p.id = i.cut_plan_id join order_lines ol on ol.id = i.order_line_id where ol.order_id = o.id and p.status in ('RELEASED','CUT'))
     order by o.promised_date nulls last limit 30`,
  );
  if (!orders.length) return [];
  const lines = await tx.query<OrderLineRow>(`select * from order_lines where order_id = any($1)`, [orders.map((o) => o.id)]);
  return orders
    .filter((o) => !exclude.includes(o.id))
    .map((o) => ({
      orderId: o.id,
      caseNo: o.case_no,
      label: o.customer_name,
      promisedDate: o.promised_date ?? undefined,
      lines: lines.filter((l) => l.order_id === o.id && l.cut_qty === 0).map((l) => ({ ...l.spec, key: `L${l.line_no}`, qty: l.qty })),
    }))
    .filter((m) => m.lines.length > 0);
}

export async function engineContext(tx: Tx, opts: { excludeOrders?: string[] } = {}): Promise<EngineContext> {
  const [cfg, cost, mats, sk, stock, rems] = await Promise.all([activeConfig(tx), activeCost(tx), materials(tx), skus(tx), sheetStock(tx), availableRemnants(tx)]);
  const avail: Record<string, number> = {};
  for (const s of sk) avail[s.id] = Math.max(0, stock[s.id]?.available ?? 0);
  return {
    cfg,
    cost,
    materials: mats,
    skus: sk,
    sheetStock: avail,
    remnants: rems,
    openWork: await openWork(tx, cfg, mats, opts.excludeOrders),
    mergeCandidates: await mergeCandidates(tx, opts.excludeOrders),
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
