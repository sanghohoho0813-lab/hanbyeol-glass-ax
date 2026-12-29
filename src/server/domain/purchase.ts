/**
 * 원판 발주 기록 — 언제 몇 장 들어오는지 적어 두면 출하 예상·견적의 시작 가능일이 그 날짜로 바뀐다.
 * - 발주서를 거래처(유리 공급사)에 보내는 기능이 아니다: 전화·메일로 낸 발주를 적어 두는 기록이다.
 * - 단가·금액은 적지 않는다 (매입 단가는 입고할 때 LOT에, 대표만).
 * - 입고(inventory.receive)에서 이 발주를 고르면 들어온 만큼 줄어들고, 다 들어오면 끝난다.
 */
import { AppError, stateError } from "@/lib/shared/errors";
import { addDays } from "@/lib/engine/calendar";
import { v } from "@/lib/shared/v";
import { command, insertRow, newId, one, updateVersioned, type Cx } from "../kernel";
import { activeConfig, materialPlan } from "./common";
import { lockInventory } from "./inventory";
import { rescheduleAll } from "./reschedule";

const MAX_DAYS = 365;

function assertExpected(cx: Cx, d: string) {
  if (d < cx.today) throw new AppError("VALIDATION", "입고 예정일이 오늘보다 빠릅니다. 이미 들어온 원판은 '원판 입고'로 기록해주세요.");
  if (d > addDays(cx.today, MAX_DAYS)) throw new AppError("VALIDATION", "입고 예정일이 1년 넘게 남았습니다. 연도를 확인해주세요.");
}

export const orderSheets = command({
  name: "purchase.order",
  roles: ["production", "office", "ceo"],
  args: v.obj({
    skuId: v.id(),
    qty: v.int({ min: 1, max: 5000, label: "수량" }),
    expectedOn: v.date("입고 예정일"),
    orderedOn: v.opt(v.date("발주일")),
    supplier: v.dflt(v.str({ max: 80 }), ""),
    note: v.dflt(v.str({ max: 300 }), ""),
  }),
}).run(async (cx, a) => {
  const orderedOn = a.orderedOn ?? cx.today;
  if (orderedOn > cx.today) throw new AppError("VALIDATION", "발주일은 오늘까지만 적을 수 있습니다.");
  assertExpected(cx, a.expectedOn);
  await lockInventory(cx.tx, cx.actor.companyId);
  await one(cx.tx, `select id from sheet_skus where id = $1 and active`, [a.skuId], "원판 규격");
  const id = newId("sho");
  await insertRow(cx.tx, "sheet_orders", { id, company_id: cx.actor.companyId, sku_id: a.skuId, supplier: a.supplier, qty: a.qty, ordered_on: orderedOn, expected_on: a.expectedOn, note: a.note, data_class: cx.dataClass, created_by: cx.actor.memberId, created_at: cx.now, updated_at: cx.now });
  await cx.audit("sheet_order", id, null, { skuId: a.skuId, qty: a.qty, orderedOn, expectedOn: a.expectedOn, supplier: a.supplier });
  const s = await rescheduleAll(cx, "원판 발주 기록");
  // 이 발주를 기다리는 주문 — 'n장 발주 필요' 추천을 따른 것인지 실행 기록과 잇는다
  await cx.emit({ type: "SHEET_ORDERED", entityType: "sheet_order", entityId: id, payload: { skuId: a.skuId, qty: a.qty, expectedOn: a.expectedOn, orders: await waitingFor(cx, a.skuId) } });
  return { purchaseId: id, moved: s.impacts.length, late: s.late };
});

/** 이 규격의 입고 예정분을 기다리는 주문 */
async function waitingFor(cx: Cx, skuId: string): Promise<string[]> {
  const mp = await materialPlan(cx.tx, await activeConfig(cx.tx), cx.today);
  return [...mp.orders.values()].filter((o) => o.claims.some((c) => c.skuId === skuId && c.from === "INCOMING")).map((o) => o.orderId);
}

const open = (cx: Cx, id: string) => one<{ status: string; sku_id: string; qty: number; received_qty: number; expected_on: string }>(cx.tx, `select status, sku_id, qty, received_qty, expected_on from sheet_orders where id = $1 for update`, [id], "원판 발주");

export const updatePurchase = command({
  name: "purchase.update",
  roles: ["production", "office", "ceo"],
  args: v.obj({ purchaseId: v.id("sho_"), expectedVersion: v.int({ min: 1 }), expectedOn: v.date("입고 예정일"), reason: v.str({ min: 2, max: 300, label: "바뀐 이유" }) }),
}).run(async (cx, a) => {
  await lockInventory(cx.tx, cx.actor.companyId);
  const p = await open(cx, a.purchaseId);
  if (p.status !== "ORDERED") throw stateError("이미 끝난 발주입니다.");
  assertExpected(cx, a.expectedOn);
  if (a.expectedOn === p.expected_on) throw new AppError("VALIDATION", "지금 입고 예정일과 같습니다.");
  await updateVersioned(cx.tx, "sheet_orders", a.purchaseId, a.expectedVersion, { expected_on: a.expectedOn });
  await cx.audit("sheet_order", a.purchaseId, { expectedOn: p.expected_on }, { expectedOn: a.expectedOn, reason: a.reason });
  const s = await rescheduleAll(cx, "원판 입고 예정일 변경");
  // 앞당긴 것만 지연 대응으로 센다 (공급사 사정으로 밀린 기록은 대응이 아니다)
  await cx.emit({ type: "SHEET_ORDER_MOVED", entityType: "sheet_order", entityId: a.purchaseId, payload: { skuId: p.sku_id, before: p.expected_on, after: a.expectedOn, reason: a.reason, orders: a.expectedOn < p.expected_on ? await waitingFor(cx, p.sku_id) : [] } });
  return { expectedOn: a.expectedOn, moved: s.impacts.length, late: s.late };
});

export const cancelPurchase = command({
  name: "purchase.cancel",
  roles: ["production", "office", "ceo"],
  args: v.obj({ purchaseId: v.id("sho_"), expectedVersion: v.int({ min: 1 }), reason: v.str({ min: 2, max: 300, label: "취소 사유" }) }),
}).run(async (cx, a) => {
  await lockInventory(cx.tx, cx.actor.companyId);
  const p = await open(cx, a.purchaseId);
  if (p.status !== "ORDERED") throw stateError("이미 끝난 발주입니다.");
  await updateVersioned(cx.tx, "sheet_orders", a.purchaseId, a.expectedVersion, { status: "CANCELLED" });
  await cx.audit("sheet_order", a.purchaseId, { status: p.status, received: p.received_qty }, { status: "CANCELLED", reason: a.reason });
  await cx.emit({ type: "SHEET_ORDER_CANCELLED", entityType: "sheet_order", entityId: a.purchaseId, payload: { skuId: p.sku_id, left: Math.max(0, p.qty - p.received_qty), reason: a.reason } });
  const s = await rescheduleAll(cx, "원판 발주 취소");
  return { left: Math.max(0, p.qty - p.received_qty), moved: s.impacts.length, late: s.late };
});
