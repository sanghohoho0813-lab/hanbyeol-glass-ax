/**
 * 출하 · 매출 · 청구 · 입금 · 원가 정산(예상 vs 실제) · 원가 보정 제안 · 주문 보류/취소/복구
 * 상태는 서로 섞지 않는다:
 *   출하(shipments) PLANNED → DISPATCHED(매출 인식) → DELIVERED
 *   청구(invoices) ISSUED → PARTIALLY_PAID → PAID / VOID
 *   입금(payments) ACTIVE / VOID(정정)
 */
import { elevated } from "../context";
import { addDays } from "@/lib/engine/calendar";
import { materialRatio, stats, usableCloseout } from "@/lib/engine/calibration";
import { GLASS_KG_PER_M2_MM, type CostParams } from "@/lib/engine/config";
import type { QuoteResult } from "@/lib/engine/quoteEngine";
import { areaM2 } from "@/lib/engine/types";
import { AppError, stateError } from "@/lib/shared/errors";
import { v } from "@/lib/shared/v";
import { command, insertRow, newId, nextNumber, one, updateVersioned, yymm, yymmdd, type Cx } from "../kernel";
import { routeRequest } from "./intake";
import { activeConfig, activeCost, materials as loadMaterials, recomputeOrder, type OrderLineRow } from "./common";
import { addMove, reservedFor } from "./inventory";
import { rescheduleAll } from "./reschedule";
import type { Tx } from "../sql";

const shipLines = v.arr(v.obj({ orderLineId: v.id("orl_"), qty: v.int({ min: 1, max: 20000, label: "출하 수량" }) }), { min: 1, max: 200 });

async function plannedShipQty(tx: Tx, orderId: string, excludeId?: string): Promise<Map<string, number>> {
  const rows = await tx.query<{ id: string; lines: { orderLineId: string; qty: number }[] }>(`select id, lines from shipments where order_id = $1 and status = 'PLANNED'`, [orderId]);
  const m = new Map<string, number>();
  for (const r of rows) if (r.id !== excludeId) for (const l of r.lines) m.set(l.orderLineId, (m.get(l.orderLineId) ?? 0) + l.qty);
  return m;
}

export const createShipment = command({
  name: "shipment.create",
  planning: "LOCK",
  roles: ["office", "production", "ceo"],
  args: v.obj({ orderId: v.id("ord_"), plannedDate: v.date("출하 예정일"), lines: shipLines, vehicle: v.dflt(v.str({ max: 60 }), ""), driver: v.dflt(v.str({ max: 60 }), ""), note: v.dflt(v.str({ max: 500 }), "") }),
}).run(async (cx, a) => {
  const o = await one<{ status: string; case_no: string; customer_id: string }>(cx.tx, `select status, case_no, customer_id from orders where id = $1 for update`, [a.orderId], "주문");
  if (!["IN_PRODUCTION", "READY_TO_SHIP", "PARTIALLY_SHIPPED"].includes(o.status))
    throw stateError(o.status === "ON_HOLD" ? "보류된 주문은 출하할 수 없습니다." : o.status === "SHIPPED" ? "이미 전량 출하된 주문입니다." : "출하할 수 있는 상태가 아닙니다 (검사 합격 수량이 있어야 합니다).");
  const lines = await cx.tx.query<OrderLineRow>(`select * from order_lines where order_id = $1`, [a.orderId]);
  const planned = await plannedShipQty(cx.tx, a.orderId);
  for (const l of a.lines) {
    const ol = lines.find((x) => x.id === l.orderLineId);
    if (!ol) throw new AppError("VALIDATION", "이 주문의 줄이 아닙니다.");
    const avail = ol.passed_qty - ol.shipped_qty - (planned.get(ol.id) ?? 0);
    if (l.qty > avail) throw new AppError("VALIDATION", `${ol.line_no}번 줄: 출하 가능 수량(검사 합격 − 출하·예정) ${Math.max(0, avail)}장보다 많습니다.`);
  }
  const n = await nextNumber(cx.tx, cx.actor.companyId, `ship:${yymmdd(a.plannedDate)}`);
  const id = newId("shp");
  const no = `SH-${yymmdd(a.plannedDate)}-${String(n).padStart(2, "0")}`;
  await insertRow(cx.tx, "shipments", { id, company_id: cx.actor.companyId, order_id: a.orderId, customer_id: o.customer_id, shipment_no: no, status: "PLANNED", planned_date: a.plannedDate, vehicle: a.vehicle, driver: a.driver, lines: a.lines, note: a.note, data_class: cx.dataClass, created_at: cx.now });
  await cx.audit("shipment", id, null, a, o.case_no);
  await cx.emit({ type: "SHIPMENT_PLANNED", entityType: "shipment", entityId: id, caseNo: o.case_no, customerId: o.customer_id, payload: { shipmentNo: no, plannedDate: a.plannedDate } });
  return { shipmentId: id, shipmentNo: no };
});

export const dispatchShipment = command({
  name: "shipment.dispatch",
  planning: "LOCK",
  roles: ["office", "production", "ceo"],
  args: v.obj({ shipmentId: v.id("shp_"), expectedVersion: v.int({ min: 1 }), vehicle: v.opt(v.str({ max: 60 })), driver: v.opt(v.str({ max: 60 })), deliveryCost: v.opt(v.int({ min: 0, max: 10_000_000, label: "실제 운송비" })) }),
}).run(async (cx, a) => {
  const s = await one<{ order_id: string; status: string; shipment_no: string; customer_id: string; lines: { orderLineId: string; qty: number }[] }>(cx.tx, `select order_id, status, shipment_no, customer_id, lines from shipments where id = $1 for update`, [a.shipmentId], "출하");
  if (s.status !== "PLANNED") throw stateError("출하 예정 건만 출발 처리할 수 있습니다.");
  const o = await one<{ status: string; case_no: string }>(cx.tx, `select status, case_no from orders where id = $1 for update`, [s.order_id]);
  if (o.status === "ON_HOLD" || o.status === "CANCELLED") throw stateError("보류·취소된 주문은 출하할 수 없습니다.");
  await updateVersioned(cx.tx, "shipments", a.shipmentId, a.expectedVersion, { status: "DISPATCHED", dispatched_at: cx.now, vehicle: a.vehicle, driver: a.driver, delivery_cost: a.deliveryCost }, { touch: false });
  const r = await recomputeOrder(cx.tx, s.order_id);
  const lines = await cx.tx.query<{ id: string; unit_price: number }>(`select id, unit_price from order_lines where order_id = $1`, [s.order_id]);
  const revenue = s.lines.reduce((sum, l) => sum + (lines.find((x) => x.id === l.orderLineId)?.unit_price ?? 0) * l.qty, 0);
  await cx.audit("shipment", a.shipmentId, { status: "PLANNED" }, { status: "DISPATCHED", revenue }, o.case_no);
  await cx.emit({ type: "SHIPMENT_DISPATCHED", entityType: "shipment", entityId: a.shipmentId, caseNo: o.case_no, customerId: s.customer_id, payload: { shipmentNo: s.shipment_no, revenue, orderStatus: r.status } });
  // 생산 담당도 출하할 수 있으므로 응답에 매출 금액을 넣지 않는다 (감사·이벤트에는 남음)
  return { orderStatus: r.status };
});

export const deliverShipment = command({
  name: "shipment.deliver",
  planning: "LOCK",
  roles: ["office", "production", "ceo", "customer"],
  args: v.obj({ shipmentId: v.id("shp_"), expectedVersion: v.int({ min: 1 }), receivedBy: v.dflt(v.str({ max: 60, label: "인수자" }), "") }),
}).run(async (cx, a) => {
  const s = await one<{ order_id: string; status: string; shipment_no: string; customer_id: string }>(cx.tx, `select order_id, status, shipment_no, customer_id from shipments where id = $1 for update`, [a.shipmentId], "출하");
  if (s.status !== "DISPATCHED") throw stateError("출발한 출하만 인수 완료로 바꿀 수 있습니다.");
  await updateVersioned(cx.tx, "shipments", a.shipmentId, a.expectedVersion, { status: "DELIVERED", delivered_at: cx.now, received_by: a.receivedBy || cx.actor.name }, { touch: false });
  // 진행 수량은 검사·실적 기록에서 다시 계산 — 거래처가 누른 경우에도 내부 기록 전체로 계산해야 하므로 시스템 권한
  const r = await elevated(cx.tx, () => recomputeOrder(cx.tx, s.order_id));
  const o = await one<{ case_no: string; status: string }>(cx.tx, `select case_no, status from orders where id = $1`, [s.order_id]);
  await cx.emit({ type: "SHIPMENT_DELIVERED", entityType: "shipment", entityId: a.shipmentId, caseNo: o.case_no, customerId: s.customer_id, payload: { shipmentNo: s.shipment_no } });
  await cx.audit("shipment", a.shipmentId, { status: "DISPATCHED" }, { status: "DELIVERED" }, o.case_no);
  // 전량 인수 → 원가 정산(예상 vs 실제) 후 종료. 거래처가 인수해도 정산은 서버가 내부 권한으로 (결과는 거래처 응답에 포함하지 않음)
  let closed = false;
  if (r.stage === "DELIVERED") {
    await elevated(cx.tx, () => computeCloseout(cx, s.order_id));
    closed = true;
  }
  return { orderStage: r.stage, closed };
});

export const cancelShipment = command({
  name: "shipment.cancel",
  planning: "LOCK",
  roles: ["office", "production", "ceo"],
  args: v.obj({ shipmentId: v.id("shp_"), expectedVersion: v.int({ min: 1 }), reason: v.str({ min: 2, max: 300, label: "사유" }) }),
}).run(async (cx, a) => {
  const s = await one<{ order_id: string; status: string; shipment_no: string; customer_id: string }>(cx.tx, `select order_id, status, shipment_no, customer_id from shipments where id = $1 for update`, [a.shipmentId], "출하");
  if (!["PLANNED", "DISPATCHED"].includes(s.status)) throw stateError("인수 완료·취소된 출하는 취소할 수 없습니다 (인수 후 반품은 별도 처리).");
  const inv = await cx.tx.query(`select id from invoices where shipment_id = $1 and status <> 'VOID'`, [a.shipmentId]);
  if (inv.length) throw stateError("이 출하로 발행한 청구서가 있습니다. 청구를 먼저 취소하세요.");
  await updateVersioned(cx.tx, "shipments", a.shipmentId, a.expectedVersion, { status: "CANCELLED", note: `취소: ${a.reason}` }, { touch: false });
  const o = await one<{ case_no: string }>(cx.tx, `select case_no from orders where id = $1`, [s.order_id]);
  await recomputeOrder(cx.tx, s.order_id);
  await cx.audit("shipment", a.shipmentId, { status: s.status }, { status: "CANCELLED", reason: a.reason }, o.case_no);
  await cx.emit({ type: "SHIPMENT_CANCELLED", entityType: "shipment", entityId: a.shipmentId, caseNo: o.case_no, customerId: s.customer_id, payload: { wasDispatched: s.status === "DISPATCHED", reason: a.reason } });
  return { ok: true };
});

// ─────────────── 청구 · 입금 ───────────────

export const issueInvoice = command({
  name: "invoice.issue",
  roles: ["office", "ceo"],
  args: v.obj({ orderId: v.id("ord_"), shipmentId: v.opt(v.id("shp_")), issuedOn: v.date("발행일"), dueOn: v.opt(v.date("결제 기한")), supplyAmount: v.opt(v.int({ min: 1, max: 2_000_000_000, label: "청구 공급가" })) }),
}).run(async (cx, a) => {
  const o = await one<{ case_no: string; customer_id: string; supply_amount: number; status: string }>(cx.tx, `select case_no, customer_id, supply_amount, status from orders where id = $1 for update`, [a.orderId], "주문");
  if (o.status === "CANCELLED") throw stateError("취소된 주문은 청구할 수 없습니다.");
  const billed = Number((await cx.tx.query<{ n: number }>(`select coalesce(sum(supply_amount),0)::int as n from invoices where order_id = $1 and status <> 'VOID'`, [a.orderId]))[0].n);
  let supply = a.supplyAmount;
  if (a.shipmentId) {
    const s = await one<{ status: string; lines: { orderLineId: string; qty: number }[]; order_id: string }>(cx.tx, `select status, lines, order_id from shipments where id = $1`, [a.shipmentId], "출하");
    if (s.order_id !== a.orderId) throw new AppError("VALIDATION", "다른 주문의 출하입니다.");
    if (!["DISPATCHED", "DELIVERED"].includes(s.status)) throw stateError("출발한 출하만 청구할 수 있습니다.");
    const dup = await cx.tx.query(`select id from invoices where shipment_id = $1 and status <> 'VOID'`, [a.shipmentId]);
    if (dup.length) throw new AppError("DUPLICATE", "이 출하는 이미 청구했습니다.");
    const lines = await cx.tx.query<{ id: string; unit_price: number }>(`select id, unit_price from order_lines where order_id = $1`, [a.orderId]);
    supply ??= s.lines.reduce((sum, l) => sum + (lines.find((x) => x.id === l.orderLineId)?.unit_price ?? 0) * l.qty, 0);
  }
  supply ??= o.supply_amount - billed;
  if (supply <= 0) throw stateError("청구할 금액이 없습니다 (이미 전액 청구).");
  if (billed + supply > o.supply_amount) throw stateError(`주문 공급가(${o.supply_amount.toLocaleString()}원)를 넘게 청구할 수 없습니다 (기청구 ${billed.toLocaleString()}원).`);
  const terms = (await cx.tx.query<{ payment_terms_days: number }>(`select payment_terms_days from customers where id = $1`, [o.customer_id]))[0]?.payment_terms_days ?? 30;
  const vat = Math.round(supply * 0.1);
  const n = await nextNumber(cx.tx, cx.actor.companyId, `inv:${yymm(a.issuedOn)}`);
  const id = newId("inv");
  const no = `INV-${yymm(a.issuedOn)}-${String(n).padStart(4, "0")}`;
  await insertRow(cx.tx, "invoices", { id, company_id: cx.actor.companyId, order_id: a.orderId, customer_id: o.customer_id, shipment_id: a.shipmentId ?? null, invoice_no: no, issued_on: a.issuedOn, due_on: a.dueOn ?? addDays(a.issuedOn, terms), supply_amount: supply, vat, total: supply + vat, status: "ISSUED", data_class: cx.dataClass, created_at: cx.now });
  await cx.audit("invoice", id, null, { invoiceNo: no, supply, vat }, o.case_no);
  await cx.emit({ type: "INVOICE_ISSUED", entityType: "invoice", entityId: id, caseNo: o.case_no, customerId: o.customer_id, payload: { invoiceNo: no, total: supply + vat, orderId: a.orderId } });
  return { invoiceId: id, invoiceNo: no, total: supply + vat };
});

async function refreshInvoice(tx: Tx, invoiceId: string) {
  const inv = await one<{ total: number; status: string }>(tx, `select total, status from invoices where id = $1 for update`, [invoiceId]);
  if (inv.status === "VOID") return;
  const paid = Number((await tx.query<{ n: number }>(`select coalesce(sum(amount),0)::int as n from payments where invoice_id = $1 and status = 'ACTIVE'`, [invoiceId]))[0].n);
  const status = paid <= 0 ? "ISSUED" : paid >= inv.total ? "PAID" : "PARTIALLY_PAID";
  if (status !== inv.status) await tx.query(`update invoices set status = $2, version = version + 1 where id = $1`, [invoiceId, status]);
}

export const voidInvoice = command({
  name: "invoice.void",
  roles: ["office", "ceo"],
  args: v.obj({ invoiceId: v.id("inv_"), expectedVersion: v.int({ min: 1 }), reason: v.str({ min: 2, max: 300, label: "취소 사유" }) }),
}).run(async (cx, a) => {
  const inv = await one<{ order_id: string; invoice_no: string; customer_id: string }>(cx.tx, `select order_id, invoice_no, customer_id from invoices where id = $1 for update`, [a.invoiceId], "청구서");
  const paid = await cx.tx.query(`select id from payments where invoice_id = $1 and status = 'ACTIVE'`, [a.invoiceId]);
  if (paid.length) throw stateError("입금이 기록된 청구서는 취소할 수 없습니다. 입금을 먼저 정정하세요.");
  await updateVersioned(cx.tx, "invoices", a.invoiceId, a.expectedVersion, { status: "VOID", void_reason: a.reason }, { touch: false });
  await cx.audit("invoice", a.invoiceId, null, { status: "VOID", reason: a.reason });
  await cx.emit({ type: "INVOICE_VOIDED", entityType: "invoice", entityId: a.invoiceId, caseNo: await caseOfOrder(cx, inv.order_id), customerId: inv.customer_id, payload: { invoiceNo: inv.invoice_no, reason: a.reason, orderId: inv.order_id } });
  return { ok: true };
});

export const recordPayment = command({
  name: "payment.record",
  roles: ["office", "ceo"],
  args: v.obj({ invoiceId: v.id("inv_"), amount: v.int({ min: 1, max: 2_000_000_000, label: "입금액" }), paidOn: v.date("입금일"), method: v.dflt(v.oneOf(["TRANSFER", "BILL", "CARD", "CASH", "OFFSET"] as const, "결제 수단"), "TRANSFER"), note: v.dflt(v.str({ max: 300 }), "") }),
}).run(async (cx, a) => {
  const inv = await one<{ status: string; total: number; customer_id: string; invoice_no: string; order_id: string }>(cx.tx, `select status, total, customer_id, invoice_no, order_id from invoices where id = $1 for update`, [a.invoiceId], "청구서");
  if (inv.status === "VOID") throw stateError("취소된 청구서입니다.");
  const paid = Number((await cx.tx.query<{ n: number }>(`select coalesce(sum(amount),0)::int as n from payments where invoice_id = $1 and status = 'ACTIVE'`, [a.invoiceId]))[0].n);
  if (paid + a.amount > inv.total) throw new AppError("VALIDATION", `미수 잔액 ${(inv.total - paid).toLocaleString()}원보다 큰 금액입니다.`);
  const id = newId("pay");
  await insertRow(cx.tx, "payments", { id, company_id: cx.actor.companyId, invoice_id: a.invoiceId, customer_id: inv.customer_id, amount: a.amount, paid_on: a.paidOn, method: a.method, note: a.note, data_class: cx.dataClass, created_by: cx.actor.memberId, created_at: cx.now });
  await refreshInvoice(cx.tx, a.invoiceId);
  await cx.audit("payment", id, null, a);
  await cx.emit({ type: "PAYMENT_RECORDED", entityType: "payment", entityId: id, caseNo: await caseOfOrder(cx, inv.order_id), customerId: inv.customer_id, payload: { invoiceNo: inv.invoice_no, amount: a.amount, orderId: inv.order_id, invoiceId: a.invoiceId } });
  return { paymentId: id, outstanding: inv.total - paid - a.amount };
});

export const voidPayment = command({
  name: "payment.void",
  roles: ["office", "ceo"],
  args: v.obj({ paymentId: v.id("pay_"), reason: v.str({ min: 2, max: 300, label: "정정 사유" }) }),
}).run(async (cx, a) => {
  const p = await one<{ invoice_id: string; status: string; amount: number; customer_id: string }>(cx.tx, `select invoice_id, status, amount, customer_id from payments where id = $1 for update`, [a.paymentId], "입금");
  if (p.status !== "ACTIVE") throw stateError("이미 정정된 입금입니다.");
  await cx.tx.query(`update payments set status = 'VOID', void_reason = $2 where id = $1`, [a.paymentId, a.reason]);
  await refreshInvoice(cx.tx, p.invoice_id);
  await cx.audit("payment", a.paymentId, { status: "ACTIVE" }, { status: "VOID", reason: a.reason });
  const vo = (await cx.tx.query<{ order_id: string }>(`select order_id from invoices where id = $1`, [p.invoice_id]))[0];
  await cx.emit({ type: "PAYMENT_VOIDED", entityType: "payment", entityId: a.paymentId, caseNo: vo ? await caseOfOrder(cx, vo.order_id) : null, customerId: p.customer_id, payload: { amount: p.amount, reason: a.reason } });
  return { ok: true };
});

// ─────────────── 원가 정산 (예상 vs 실제) ───────────────

interface CostComp {
  material: number;
  remnantCredit: number;
  processing: number;
  furnace: number;
  lamination: number;
  rework: number;
  delivery: number;
  overhead: number;
  total: number;
}

/**
 * 실제 원가 = 실제 소비 원판(LOT 단가, 계획 내 면적 비중 배분) − 생성 잔재 환입 + 실제 처리 수량 기준 가공비
 *           + 완료된 강화로 가동(면적 비중) + 접합 + 재작업 + 실제 운송비 + 간접비(같은 비율)
 * 예상 원가 = 승인 견적 스냅샷의 원가 분해 (개별/통합 기준)
 * 데이터가 없는 항목은 estimate로 채우지 않고 0과 "미기록"으로 남긴다.
 */
/** 원가 정산은 원가 표·원판 단가를 읽는 서버 정의 계산 — 어느 역할이 호출해도 범위 제한 내부 권한으로 (결과는 대표 전용 표에 저장) */
/** 청구·입금 이벤트에도 사건번호를 남긴다 (같은 사건의 추천 결과·증거와 연결) */
async function caseOfOrder(cx: Cx, orderId: string): Promise<string | null> {
  return (await cx.tx.query<{ case_no: string }>(`select case_no from orders where id = $1`, [orderId]))[0]?.case_no ?? null;
}

export async function computeCloseout(cx: Cx, orderId: string) {
  return elevated(cx.tx, () => computeCloseoutInner(cx, orderId));
}

async function computeCloseoutInner(cx: Cx, orderId: string) {
  const tx = cx.tx;
  const cost: CostParams = await activeCost(tx);
  const cfg = await activeConfig(tx);
  const mats = new Map((await loadMaterials(tx)).map((m) => [m.id, m]));
  const o = await one<{ quote_id: string; case_no: string; status: string; data_class: string }>(tx, `select quote_id, case_no, status, data_class from orders where id = $1 for update`, [orderId]);
  const costing = await one<{ result: QuoteResult; est_cost: number }>(tx, `select result, est_cost from quote_costings where quote_id = $1`, [o.quote_id], "견적 계산 기록");
  const lines = await tx.query<OrderLineRow>(`select * from order_lines where order_id = $1`, [orderId]);
  const lineIds = new Set(lines.map((l) => l.id));
  const missing: string[] = [];
  // 원판: 이 주문이 들어간 재단 완료 계획
  const plans = await tx.query<{ id: string; material_id: string; layout: { kind: string; placements: { ref: string; w: number; h: number }[]; reusable: { w: number; h: number }[]; w: number; h: number }[] }>(
    `select distinct p.id, p.material_id, p.layout from cut_plans p join cut_plan_items i on i.cut_plan_id = p.id where i.order_line_id = any($1) and p.status = 'CUT'`,
    [[...lineIds]],
  );
  let material = 0;
  let credit = 0;
  // 계획의 원판 ㎡당 원가 (잔재 원가 기준을 정할 때도 같은 값)
  const perM2Of = async (planId: string) => {
    const mv = await tx.query<{ d_on_hand: number; lot_cost: number | null; sku_cost: number; w: number; h: number }>(
      `select m.d_on_hand, l.unit_cost as lot_cost, s.unit_cost as sku_cost, s.width_mm as w, s.height_mm as h from inventory_moves m left join sheet_lots l on l.id = m.lot_id join sheet_skus s on s.id = m.sku_id where m.ref_id = $1 and m.kind = 'CONSUME'`,
      [planId],
    );
    const a2 = mv.reduce((s2, m) => s2 + -m.d_on_hand * areaM2(m.w, m.h), 0);
    return a2 > 0 ? mv.reduce((s2, m) => s2 + -m.d_on_hand * (m.lot_cost ?? m.sku_cost), 0) / a2 : null;
  };
  for (const p of plans) {
    const all = p.layout.flatMap((s) => s.placements);
    const totalA = all.reduce((s, x) => s + x.w * x.h, 0) || 1;
    const mine = all.filter((x) => lineIds.has(x.ref)).reduce((s, x) => s + x.w * x.h, 0);
    const share = mine / totalA;
    const moves = await tx.query<{ d_on_hand: number; lot_cost: number | null; sku_cost: number; w: number; h: number }>(
      `select m.d_on_hand, l.unit_cost as lot_cost, s.unit_cost as sku_cost, s.width_mm as w, s.height_mm as h from inventory_moves m left join sheet_lots l on l.id = m.lot_id join sheet_skus s on s.id = m.sku_id where m.ref_id = $1 and m.kind = 'CONSUME'`,
      [p.id],
    );
    const planSheetCost = moves.reduce((s, m) => s + -m.d_on_hand * (m.lot_cost ?? m.sku_cost), 0);
    const perM2 = moves.length ? planSheetCost / moves.reduce((s, m) => s + -m.d_on_hand * areaM2(m.w, m.h), 0) : 0;
    const created = await tx.query<{ width_mm: number; height_mm: number }>(`select width_mm, height_mm from remnants where source_plan_id = $1`, [p.id]);
    const cr = created.reduce((s, r) => s + areaM2(r.width_mm, r.height_mm), 0) * perM2 * cost.remnantCreditRate;
    // 사용한 잔재: 만든 계획이 받은 잔재 공제와 같은 기준(원 계획 ㎡당 원가 × 잔재 인정률)으로 원가를 부담한다
    // (만든 쪽은 공제·쓰는 쪽은 0원이면 회사 전체 원판 원가가 그만큼 빠진다)
    let remnantCost = 0;
    const usedRem = await tx.query<{ width_mm: number; height_mm: number; source_plan_id: string | null }>(`select width_mm, height_mm, source_plan_id from remnants where reserved_plan_id = $1 and status = 'CONSUMED'`, [p.id]);
    for (const r of usedRem) {
      const src = r.source_plan_id ? await perM2Of(r.source_plan_id) : null;
      if (src === null) {
        if (!missing.includes("잔재 원가 기준 없음 (수기 등록 잔재 · 0원으로 계산)")) missing.push("잔재 원가 기준 없음 (수기 등록 잔재 · 0원으로 계산)");
        continue;
      }
      remnantCost += areaM2(r.width_mm, r.height_mm) * src * cost.remnantCreditRate;
    }
    if (!moves.length && !usedRem.length) missing.push(`재단 계획의 원판·잔재 소비 기록 없음`);
    // 운영 기록: 확인 전(가설) 기준 단가로 들어온 원판을 썼으면 실제 원판 원가로 볼 수 없다
    if (o.data_class === "LIVE") {
      const unconfirmed = Number((await tx.query<{ n: number }>(`select count(*)::int as n from inventory_moves m join sheet_lots l on l.id = m.lot_id join sheet_skus s on s.id = m.sku_id where m.ref_id = $1 and m.kind = 'CONSUME' and l.price_source = 'SKU_DEFAULT' and s.price_status <> 'CONFIRMED'`, [p.id]))[0].n);
      const msg = "원판 단가 확인 전(가설 기준 단가) LOT 사용";
      if (unconfirmed > 0 && !missing.includes(msg)) missing.push(msg);
    }
    material += (planSheetCost + remnantCost) * share;
    credit += cr * share;
  }
  if (!plans.length) missing.push("재단 계획(원판 소비) 기록 없음");
  // 처리 수량 기준 가공비 (재제작 포함 — 실제 재단·연마·가공한 판 수)
  const results = await tx.query<{ stage: string; lines: { orderLineId: string; good: number; defect: number; materialId?: string | null }[] }>(`select stage, lines from production_results where order_id = $1 and status = 'ACTIVE'`, [orderId]);
  let processing = 0;
  let lamination = 0;
  let kg = 0;
  for (const l of lines) {
    const s = l.spec;
    const plies = s.plies.length;
    const cutRecs = results.filter((r) => r.stage === "CUT").flatMap((r) => r.lines.filter((x) => x.orderLineId === l.id));
    const cutUnits = cutRecs.reduce((u, x) => u + x.good + x.defect, 0);
    // 재단 실적은 재질별 판 기록이다: 그 재질의 판 수만큼만 곱한다 (로이+투명 접합처럼 재질이 다른 판을 두 번 세지 않게)
    const cutPieces = cutRecs.reduce((u, x) => u + (x.good + x.defect) * (x.materialId ? s.plies.filter((p) => p.materialId === x.materialId).length || 1 : plies), 0);
    const per = (2 * (s.widthMm + s.heightMm)) / 1000;
    processing += (cost.cutPerPiece + cost.edgePerM[s.edge] * per + s.holes.length * cost.holeEach + s.notches * cost.notchEach + s.cutouts * cost.cutoutEach) * cutPieces;
    processing += cost.inspectPackPerM2 * areaM2(s.widthMm, s.heightMm) * l.passed_qty;
    if (s.kind === "LAMINATED" && s.interlayer) {
      const lamUnits = results.filter((r) => r.stage === "LAMINATE").reduce((t, r) => t + r.lines.filter((x) => x.orderLineId === l.id).reduce((u, x) => u + x.good + x.defect, 0), 0);
      const a = areaM2(s.widthMm, s.heightMm) * lamUnits;
      lamination += cost.interlayerPerM2[s.interlayer] * a * (plies - 1) + cost.layupPerM2 * a + (a / cfg.laminating.autoclaveAreaM2) * cost.autoclaveCycleCost;
    }
    kg += areaM2(s.widthMm, s.heightMm) * l.shipped_qty * s.plies.reduce((t, p) => t + (mats.get(p.materialId)?.thicknessMm ?? 0), 0) * GLASS_KG_PER_M2_MM;
    if (!cutUnits) missing.push(`${l.line_no}번 줄 재단 실적 없음`);
  }
  processing += cost.packagingPerOrder;
  // 강화로: 완료된 적재 중 이 주문 면적 비중
  const loads = await tx.query<{ id: string; process: string; layout: { ref: string; w: number; h: number }[] }>(`select distinct f.id, f.process, f.layout from furnace_loads f join furnace_load_items i on i.load_id = f.id where i.order_line_id = any($1) and f.status = 'DONE'`, [[...lineIds]]);
  let furnace = 0;
  for (const ld of loads) {
    const tot = ld.layout.reduce((s, x) => s + x.w * x.h, 0) || 1;
    const mine = ld.layout.filter((x) => lineIds.has(x.ref)).reduce((s, x) => s + x.w * x.h, 0);
    furnace += cost.furnaceLoadCost * (ld.process === "HS" ? cost.hsLoadFactor : 1) * (mine / tot);
  }
  const needsFurnace = lines.some((l) => l.spec.plies.some((p) => p.process !== "ANNEALED"));
  if (needsFurnace && !loads.length) missing.push("강화로 가동 완료 기록 없음 (수기 실적만 있음)");
  // 재작업: 기록된 실제 비용 (없으면 예상 손실)
  // 재작업: 재제작(REMAKE)의 원판·가공·강화는 이미 위 실제 기록(계획·실적·적재)에 들어 있다 → 추가 비용(기록된 실제 비용)만 더한다.
  // 수리·폐기는 기록된 실제 비용(없으면 예상 손실). 재제작분 크기는 손실률 보정에 쓰도록 따로 남긴다(합계에는 넣지 않음).
  const reworks = await tx.query<{ est_cost: number; actual_cost: number | null; status: string; decision: string }>(`select est_cost, actual_cost, status, decision from rework_orders where order_id = $1 and status <> 'CANCELLED'`, [orderId]);
  const rework = reworks.reduce((s, r) => s + (r.decision === "REMAKE" ? (r.actual_cost ?? 0) : (r.actual_cost ?? r.est_cost)), 0);
  const remakeIncluded = reworks.filter((r) => r.decision === "REMAKE").reduce((s, r) => s + r.est_cost, 0);
  // 운송: 실제 운송비 기록 (없으면 0 · 미기록 표시)
  const ships = await tx.query<{ delivery_cost: number | null; lines: { orderLineId: string; qty: number }[] }>(`select delivery_cost, lines from shipments where order_id = $1 and status in ('DISPATCHED','DELIVERED')`, [orderId]);
  let delivery = ships.reduce((s, x) => s + (x.delivery_cost ?? 0), 0);
  const uncosted = ships.filter((x) => x.delivery_cost === null);
  if (uncosted.length) {
    missing.push("실제 운송비 미기록 — 기본 산식으로 추정");
    // 기록 안 된 출하만: 출하마다 기본료 + 그 출하에 실린 무게
    for (const sh of uncosted) {
      const shKg = sh.lines.reduce((t, x) => {
        const ln = lines.find((y) => y.id === x.orderLineId);
        return ln ? t + areaM2(ln.spec.widthMm, ln.spec.heightMm) * x.qty * ln.spec.plies.reduce((u, p) => u + (mats.get(p.materialId)?.thicknessMm ?? 0), 0) * GLASS_KG_PER_M2_MM : t;
      }, 0);
      delivery += cost.deliveryBase + cost.deliveryPerKg * shKg;
    }
  }
  const direct = material - credit + processing + furnace + lamination + rework + delivery;
  const overhead = direct * cost.overheadRate;
  const actual: CostComp = { material: Math.round(material), remnantCredit: -Math.round(credit), processing: Math.round(processing), furnace: Math.round(furnace), lamination: Math.round(lamination), rework: Math.round(rework), delivery: Math.round(delivery), overhead: Math.round(overhead), total: Math.round(direct + overhead) };
  const e = costing.result.cost.standalone;
  const ratio = costing.est_cost / (e.total || 1);
  const est: CostComp = {
    material: Math.round(e.material * ratio),
    remnantCredit: Math.round(e.remnantCredit * ratio),
    processing: Math.round((e.cutting + e.drilling + e.edging + e.inspectPack) * ratio),
    furnace: Math.round(e.furnace * ratio),
    lamination: Math.round(e.lamination * ratio),
    rework: Math.round(e.breakage * ratio),
    delivery: Math.round(e.delivery * ratio),
    overhead: Math.round(e.overhead * ratio),
    total: costing.est_cost,
  };
  const variance = Object.fromEntries(Object.keys(actual).map((k) => [k, actual[k as keyof CostComp] - est[k as keyof CostComp]]));
  const exists = (await tx.query(`select order_id from order_closeouts where order_id = $1`, [orderId])).length > 0;
  const payload = { est: { ...est, basis: costing.result.cost.basis }, actual: { ...actual, missing, remakeIncluded: Math.round(remakeIncluded) }, variance };
  if (exists) await tx.query(`update order_closeouts set est = $2, actual = $3, variance = $4, est_cost = $5, actual_cost = $6, computed_at = now(), recomputed = recomputed + 1 where order_id = $1`, [orderId, JSON.stringify(payload.est), JSON.stringify(payload.actual), JSON.stringify(variance), est.total, actual.total]);
  else await insertRow(tx, "order_closeouts", { order_id: orderId, company_id: cx.actor.companyId, est: payload.est, actual: payload.actual, variance, est_cost: est.total, actual_cost: actual.total, data_class: o.data_class, computed_at: cx.now });
  if (o.status !== "CLOSED") await tx.query(`update orders set status = 'CLOSED', closed_at = now(), version = version + 1 where id = $1`, [orderId]);
  await cx.emit({ type: exists ? "CLOSEOUT_RECOMPUTED" : "ORDER_CLOSED", entityType: "order", entityId: orderId, caseNo: o.case_no, payload: { estCost: est.total, actualCost: actual.total, variance: actual.total - est.total, missing: missing.length } });
  return { est, actual, variance, missing };
}

export const recomputeCloseout = command({ name: "closeout.recompute", roles: ["ceo"], args: v.obj({ orderId: v.id("ord_") }) }).run(async (cx, a) => {
  const o = await one<{ status: string }>(cx.tx, `select status from orders where id = $1`, [a.orderId], "주문");
  if (o.status !== "CLOSED") throw stateError("종료(전량 인수)된 주문만 원가 정산을 다시 계산합니다.");
  return computeCloseout(cx, a.orderId);
});

// ─────────────── 원가 보정 제안 (통계적 보정 · 학습형 아님) ───────────────

export const CALIBRATION_MIN_N = 5;

export const proposeCalibration = command({ name: "calibration.propose", roles: ["ceo"], args: v.obj({}) }).run(async (cx) => {
  // 표본: 실측(LIVE) 정산만. 데모 배포는 데모 정산으로 시연하되 분류를 그대로 표시
  const cls = cx.dataClass === "DEMO" ? "DEMO" : "LIVE";
  // 견적에 쓴 원가 설정 버전의 보정률을 함께 읽어, 보정하지 않은 예상과 비교한다 (applied)
  const rows = await cx.tx.query<{ est: CostComp; actual: CostComp & { missing: string[]; remakeIncluded?: number }; applied: number | null }>(
    `select oc.est, oc.actual, (cp.params->>'materialContingencyRate')::float as applied
       from order_closeouts oc join orders o on o.id = oc.order_id join quote_costings qc on qc.quote_id = o.quote_id
       left join cost_params cp on cp.company_id = oc.company_id and cp.version_no = qc.cost_params_version where oc.data_class = $1`,
    [cls],
  );
  const usable = rows.filter((r) => usableCloseout(r.actual.missing));
  const cost = await activeCost(cx.tx);
  const all: { factor: string; n: number; mean: number; sd: number; current: number; proposed: number }[] = [];
  if (usable.length >= CALIBRATION_MIN_N) {
    // ① 원판 원가 보정률: 실제 원판 / 보정 전 예상 원판
    const mat = usable.filter((r) => r.est.material > 0 && r.actual.material > 0).map((r) => materialRatio({ estMaterial: r.est.material, actualMaterial: r.actual.material, appliedRate: Number(r.applied ?? 0) }));
    if (mat.length >= CALIBRATION_MIN_N) {
      const s = stats(mat);
      all.push({ factor: "materialContingencyRate", n: mat.length, mean: s.mean, sd: s.sd, current: cost.materialContingencyRate ?? 0, proposed: Math.round((s.mean - 1) * 1000) / 1000 });
    }
    // ② 파손·재작업 손실률: 실제 재작업 원가 / 실제 직접원가
    // 재제작분은 원판·가공에 들어가 있으므로(합계에 이미 포함) 손실률은 기록된 재작업 비용 + 재제작 예상 손실로 본다
    const loss = usable.map((r) => (r.actual.rework + (r.actual.remakeIncluded ?? 0)) / Math.max(1, r.actual.total - r.actual.overhead));
    const s2 = stats(loss);
    all.push({ factor: "breakageRate", n: loss.length, mean: s2.mean, sd: s2.sd, current: cost.breakageRate, proposed: Math.round(s2.mean * 1000) / 1000 });
  }
  // 지금 값과 같으면(0.1%p 미만) 제안하지 않는다 — 승인할 것이 없는 제안을 쌓지 않게
  const out = all.filter((p) => Math.abs(p.proposed - p.current) >= 0.001 - 1e-9);
  await cx.tx.query(`update calibration_proposals set status = 'DISMISSED', decided_at = now() where status = 'PROPOSED'`);
  for (const p of out) await insertRow(cx.tx, "calibration_proposals", { id: newId("cal"), company_id: cx.actor.companyId, factor: p.factor, sample_n: p.n, ratio_mean: p.mean, ratio_sd: p.sd, current_value: p.current, proposed_value: p.proposed, created_at: cx.now });
  await cx.emit({ type: "CALIBRATION_PROPOSED", entityType: "calibration", entityId: "-", payload: { samples: usable.length, proposals: out.length, minN: CALIBRATION_MIN_N, dataClass: cls } });
  return { samples: usable.length, minN: CALIBRATION_MIN_N, proposals: out, unchanged: all.length - out.length };
});

export const decideCalibration = command({
  name: "calibration.decide",
  roles: ["ceo"],
  args: v.obj({ proposalId: v.id("cal_"), apply: v.bool(), note: v.dflt(v.str({ max: 300 }), "") }),
}).run(async (cx, a) => {
  const p = await one<{ factor: string; proposed_value: number; status: string; sample_n: number }>(cx.tx, `select factor, proposed_value, status, sample_n from calibration_proposals where id = $1 for update`, [a.proposalId], "보정 제안");
  if (p.status !== "PROPOSED") throw stateError("이미 처리된 제안입니다.");
  let version: number | null = null;
  if (a.apply) {
    const cur = await one<{ params: Record<string, unknown>; version_no: number; base_source: string | null }>(cx.tx, `select params, version_no, base_source from cost_params where active order by version_no desc limit 1`, []);
    version = cur.version_no + 1;
    await cx.tx.query(`update cost_params set active = false where active`);
    await insertRow(cx.tx, "cost_params", { id: newId("cpr"), company_id: cx.actor.companyId, version_no: version, source: "CALIBRATION", base_source: cur.base_source ?? "DEMO_DEFAULT", params: { ...cur.params, [p.factor]: p.proposed_value }, active: true, note: `보정 적용: ${p.factor} = ${p.proposed_value} (표본 ${p.sample_n}) ${a.note}`.trim(), created_by: cx.actor.memberId, created_at: cx.now });
  }
  await cx.tx.query(`update calibration_proposals set status = $2, applied_version = $3, decided_by = $4, decided_at = now() where id = $1`, [a.proposalId, a.apply ? "APPLIED" : "DISMISSED", version, cx.actor.memberId]);
  await cx.audit("calibration", a.proposalId, { status: "PROPOSED" }, { applied: a.apply, version, factor: p.factor, value: p.proposed_value });
  await cx.emit({ type: "CALIBRATION_DECIDED", entityType: "calibration", entityId: a.proposalId, payload: { applied: a.apply, factor: p.factor, version } });
  return { applied: a.apply, costVersion: version };
});

// ─────────────── 주문 보류 · 취소 · 복구 · 취소 요청 ───────────────

export const holdOrder = command({
  name: "order.hold",
  planning: "RESCHEDULE",
  roles: ["office", "ceo"],
  args: v.obj({ orderId: v.id("ord_"), expectedVersion: v.int({ min: 1 }), hold: v.bool(), reason: v.dflt(v.str({ max: 300 }), "") }),
}).run(async (cx, a) => {
  const o = await one<{ status: string; status_before_hold: string | null; case_no: string; customer_id: string }>(cx.tx, `select status, status_before_hold, case_no, customer_id from orders where id = $1 for update`, [a.orderId], "주문");
  if (a.hold) {
    if (["CANCELLED", "CLOSED", "SHIPPED", "ON_HOLD"].includes(o.status)) throw stateError("보류할 수 없는 상태입니다.");
    if (!a.reason) throw new AppError("VALIDATION", "보류 사유를 입력해주세요.");
    await updateVersioned(cx.tx, "orders", a.orderId, a.expectedVersion, { status: "ON_HOLD", status_before_hold: o.status, hold_reason: a.reason, customer_stage: "ON_HOLD" });
  } else {
    if (o.status !== "ON_HOLD") throw stateError("보류 중인 주문이 아닙니다.");
    await updateVersioned(cx.tx, "orders", a.orderId, a.expectedVersion, { status: o.status_before_hold ?? "CONFIRMED", hold_reason: "" });
    await recomputeOrder(cx.tx, a.orderId);
  }
  await rescheduleAll(cx, a.hold ? "다른 주문 보류" : "주문 보류 해제");
  await cx.audit("order", a.orderId, { status: o.status }, { hold: a.hold, reason: a.reason }, o.case_no);
  await cx.emit({ type: a.hold ? "ORDER_HELD" : "ORDER_RESUMED", entityType: "order", entityId: a.orderId, caseNo: o.case_no, customerId: o.customer_id, payload: { reason: a.reason } });
  return { ok: true };
});

export const cancelOrder = command({
  name: "order.cancel",
  planning: "RESCHEDULE",
  roles: ["office", "ceo"],
  args: v.obj({ orderId: v.id("ord_"), expectedVersion: v.int({ min: 1 }), reason: v.str({ min: 2, max: 300, label: "취소 사유" }) }),
}).run(async (cx, a) => {
  const o = await one<{ status: string; case_no: string; customer_id: string }>(cx.tx, `select status, case_no, customer_id from orders where id = $1 for update`, [a.orderId], "주문");
  if (["CANCELLED", "CLOSED"].includes(o.status)) throw stateError("이미 취소·종료된 주문입니다.");
  const shipped = await cx.tx.query(`select id from shipments where order_id = $1 and status in ('DISPATCHED','DELIVERED')`, [a.orderId]);
  if (shipped.length) throw stateError("출하된 수량이 있는 주문은 취소할 수 없습니다 (반품·부분 취소는 별도 협의).");
  // 이 주문만 들어간 재단 전 계획은 자동 취소(예약 해제), 다른 주문과 묶인 계획은 생산 담당 정리 필요
  const plans = await cx.tx.query<{ id: string; plan_no: string; order_ids: string[]; status: string; metrics: { sheetsBySku: Record<string, number> } }>(
    `select distinct p.id, p.plan_no, p.order_ids, p.status, p.metrics from cut_plans p join cut_plan_items i on i.cut_plan_id = p.id join order_lines ol on ol.id = i.order_line_id where ol.order_id = $1 and p.status in ('PLANNED','RELEASED')`,
    [a.orderId],
  );
  const shared = plans.filter((p) => p.order_ids.some((x) => x !== a.orderId));
  if (shared.length) throw stateError(`다른 주문과 함께 묶인 생산계획(${shared.map((p) => p.plan_no).join(", ")})이 있습니다. 생산 담당이 계획을 취소·재계획한 뒤 취소하세요.`);
  for (const p of plans) {
    for (const skuId of Object.keys(p.metrics.sheetsBySku)) {
      const have = await reservedFor(cx.tx, skuId, p.id);
      if (have > 0) await addMove(cx, { skuId, kind: "RELEASE", dOnHand: 0, dReserved: -have, refType: "cut_plan", refId: p.id, note: `주문 취소 ${o.case_no}` });
    }
    await cx.tx.query(`update remnants set status = 'AVAILABLE', reserved_plan_id = null, version = version + 1 where reserved_plan_id = $1 and status = 'RESERVED'`, [p.id]);
    await cx.tx.query(`update furnace_loads set status = 'CANCELLED', version = version + 1 where cut_plan_id = $1 and status = 'PLANNED'`, [p.id]);
    await cx.tx.query(`update cut_plans set status = 'CANCELLED', cancelled_at = now(), version = version + 1 where id = $1`, [p.id]);
  }
  const started = (await cx.tx.query(`select id from production_results where order_id = $1 and status = 'ACTIVE'`, [a.orderId])).length > 0;
  await updateVersioned(cx.tx, "orders", a.orderId, a.expectedVersion, { status: "CANCELLED", status_before_cancel: o.status, cancel_reason: a.reason, cancelled_at: cx.now, cancelled_by: cx.actor.memberId, customer_stage: "CANCELLED", cancel_requested: false });
  await cx.tx.query(`update production_jobs set status = 'CANCELLED' where order_id = $1 and status <> 'DONE'`, [a.orderId]);
  await cx.tx.query(`update shipments set status = 'CANCELLED' where order_id = $1 and status = 'PLANNED'`, [a.orderId]);
  await rescheduleAll(cx, "다른 주문 취소");
  await cx.audit("order", a.orderId, { status: o.status }, { status: "CANCELLED", reason: a.reason, productionStarted: started, plansCancelled: plans.map((p) => p.plan_no) }, o.case_no);
  await cx.emit({ type: "ORDER_CANCELLED", entityType: "order", entityId: a.orderId, caseNo: o.case_no, customerId: o.customer_id, payload: { reason: a.reason, productionStarted: started } });
  return { plansCancelled: plans.map((p) => p.plan_no), productionStarted: started };
});

export const restoreOrder = command({
  name: "order.restore",
  planning: "RESCHEDULE",
  roles: ["office", "ceo"],
  args: v.obj({ orderId: v.id("ord_"), expectedVersion: v.int({ min: 1 }), reason: v.str({ min: 2, max: 300, label: "복구 사유" }) }),
}).run(async (cx, a) => {
  const o = await one<{ status: string; status_before_cancel: string | null; case_no: string; customer_id: string; cancelled_at: Date | string | null }>(cx.tx, `select status, status_before_cancel, case_no, customer_id, cancelled_at from orders where id = $1 for update`, [a.orderId], "주문");
  if (o.status !== "CANCELLED") throw stateError("취소된 주문만 복구할 수 있습니다.");
  await updateVersioned(cx.tx, "orders", a.orderId, a.expectedVersion, { status: "CONFIRMED", cancel_reason: "" });
  await cx.tx.query(`update orders set cancelled_at = null, cancelled_by = null where id = $1`, [a.orderId]);
  await cx.tx.query(`update production_jobs set status = 'PLANNED' where order_id = $1 and status = 'CANCELLED'`, [a.orderId]);
  await recomputeOrder(cx.tx, a.orderId);
  await rescheduleAll(cx, "주문 복구");
  await cx.audit("order", a.orderId, { status: "CANCELLED" }, { status: "RESTORED", reason: a.reason }, o.case_no);
  await cx.emit({ type: "ORDER_RESTORED", entityType: "order", entityId: a.orderId, caseNo: o.case_no, customerId: o.customer_id, payload: { reason: a.reason } });
  return { ok: true };
});

export const requestCancel = command({
  name: "order.requestCancel",
  roles: ["customer"],
  args: v.obj({ orderId: v.id("ord_"), expectedVersion: v.int({ min: 1 }), reason: v.str({ min: 2, max: 500, label: "취소 요청 사유" }) }),
}).run(async (cx, a) => {
  const o = await one<{ status: string; case_no: string; customer_id: string }>(cx.tx, `select status, case_no, customer_id from orders where id = $1 for update`, [a.orderId], "주문");
  if (["CANCELLED", "CLOSED", "SHIPPED"].includes(o.status)) throw stateError("취소를 요청할 수 없는 상태입니다.");
  await updateVersioned(cx.tx, "orders", a.orderId, a.expectedVersion, { cancel_requested: true });
  const inq = newId("inq");
  await insertRow(cx.tx, "inquiries", { id: inq, company_id: cx.actor.companyId, customer_id: o.customer_id, case_no: o.case_no, subject: `[취소 요청] ${o.case_no}`, status: "OPEN", created_by: cx.actor.memberId, data_class: cx.dataClass, created_at: cx.now, updated_at: cx.now });
  await insertRow(cx.tx, "inquiry_messages", { id: newId("iqm"), company_id: cx.actor.companyId, inquiry_id: inq, customer_id: o.customer_id, author_member_id: cx.actor.memberId, author_side: "CUSTOMER", body: a.reason, created_at: cx.now });
  await cx.emit({ type: "ORDER_CANCEL_REQUESTED", entityType: "order", entityId: a.orderId, caseNo: o.case_no, customerId: o.customer_id, payload: { reason: a.reason.slice(0, 200) } });
  await routeRequest(cx, "INQUIRY", inq, { reason: "NEW" });
  return { inquiryId: inq };
});

