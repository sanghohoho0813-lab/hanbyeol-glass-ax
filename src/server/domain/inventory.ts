/**
 * 원판 재고 원장 (입고·예약·해제·소비·조정) · 잔재
 * - 재고는 이동(move) 기록의 합으로만 계산한다 (재고 수치를 직접 덮어쓰지 않음 → 추적 가능).
 * - 가용 = 보유 − 예약. 모든 변경 후 보유 ≥ 0, 예약 ≥ 0, 가용 ≥ 0 을 같은 트랜잭션 안에서 확인한다.
 * - 동시에 두 계획이 같은 원판을 예약하지 못하게 회사 단위 잠금(advisory lock)을 먼저 잡는다.
 * - 소비는 입고 순서(FIFO)로 LOT를 배정해 LOT 추적이 가능하다.
 */
import { AppError, stateError } from "@/lib/shared/errors";
import { v } from "@/lib/shared/v";
import { command, insertRow, newId, one, updateVersioned, type Cx } from "../kernel";
import { rescheduleAll } from "./reschedule";
import { elevated } from "../context";
import type { Tx } from "../sql";

export async function skuBalance(tx: Tx, skuId: string): Promise<{ onHand: number; reserved: number; available: number }> {
  const r = (await tx.query<{ on_hand: number; reserved: number }>(`select coalesce(sum(d_on_hand),0)::int as on_hand, coalesce(sum(d_reserved),0)::int as reserved from inventory_moves where sku_id = $1`, [skuId]))[0];
  const onHand = Number(r?.on_hand ?? 0);
  const reserved = Number(r?.reserved ?? 0);
  return { onHand, reserved, available: onHand - reserved };
}

/** 화면에 보이는 원판 이름 (코드 대신) */
export async function skuLabel(tx: Tx, skuId: string): Promise<string> {
  const s = (await tx.query<{ name: string; width_mm: number; height_mm: number }>(`select m.name, s.width_mm, s.height_mm from sheet_skus s join materials m on m.id = s.material_id where s.id = $1`, [skuId]))[0];
  return s ? `${s.name} ${s.width_mm}×${s.height_mm}` : skuId;
}

/** 넣은 만큼 되돌릴 재고가 없는 이유 — 계획이 잡았는지, 이미 조정·사용으로 줄었는지 가려서 말한다 */
export function shortReason(b: { onHand: number; reserved: number; available: number }, qty: number): string {
  if (b.onHand >= qty) return `생산계획이 잡고 있어 뺄 수 없습니다 (재고 ${b.onHand}장 중 계획이 잡은 것 ${b.reserved}장 · 되돌릴 것 ${qty}장). 계획을 먼저 취소해주세요.`;
  return `재고 조정이나 재단으로 이미 줄었습니다 (지금 재고 ${b.onHand}장 · 되돌릴 것 ${qty}장). 남은 차이는 '재고 조정'으로 맞춰주세요.`;
}

async function assertBalance(tx: Tx, skuId: string) {
  const b = await skuBalance(tx, skuId);
  if (b.onHand < 0 || b.reserved < 0 || b.available < 0) throw new AppError("STATE", `원판 재고가 맞지 않게 됩니다 (보유 ${b.onHand}장 · 계획이 잡은 것 ${b.reserved}장). 재고를 먼저 확인해주세요.`, { skuId, ...b });
}

interface MoveOpts {
  skuId: string;
  kind: "RECEIPT" | "RESERVE" | "RELEASE" | "CONSUME" | "ADJUST";
  dOnHand: number;
  dReserved: number;
  refType?: string;
  refId?: string;
  note?: string;
  lotId?: string | null;
}

export async function addMove(cx: Cx, m: MoveOpts) {
  await insertRow(cx.tx, "inventory_moves", {
    id: newId("mov"),
    company_id: cx.actor.companyId,
    sku_id: m.skuId,
    lot_id: m.lotId ?? null,
    kind: m.kind,
    d_on_hand: m.dOnHand,
    d_reserved: m.dReserved,
    ref_type: m.refType ?? "",
    ref_id: m.refId ?? "",
    note: m.note ?? "",
    data_class: cx.dataClass,
    created_by: cx.actor.memberId,
    created_at: cx.now,
  });
  await assertBalance(cx.tx, m.skuId);
}

/** 계획이 이 규격을 몇 장 예약하고 있는가 */
export async function reservedFor(tx: Tx, skuId: string, refId: string): Promise<number> {
  const r = (await tx.query<{ n: number }>(`select coalesce(sum(d_reserved),0)::int as n from inventory_moves where sku_id = $1 and ref_id = $2`, [skuId, refId]))[0];
  return Number(r?.n ?? 0);
}

/** 소비: 입고 순서(FIFO)로 LOT 배정. fromReserved=true면 예약에서 차감 */
export async function consumeSheets(cx: Cx, skuId: string, count: number, refType: string, refId: string, fromReserved: number) {
  if (count <= 0) return [];
  // 단가는 읽지 않는다 (원가 정산은 재고 원장 + LOT 단가로 서버가 따로 계산) — 생산 실적에는 LOT·장수만 남긴다
  const lots = await cx.tx.query<{ id: string; lot_no: string; remaining: number }>(
    `select l.id, l.lot_no, (l.qty_received + coalesce((select sum(m.d_on_hand) from inventory_moves m where m.lot_id = l.id and m.kind in ('CONSUME','ADJUST')),0))::int as remaining
     from sheet_lots l where l.sku_id = $1 order by l.received_on, l.created_at`,
    [skuId],
  );
  let left = count;
  let res = fromReserved;
  const used: { lotId: string | null; lotNo: string; count: number }[] = [];
  for (const l of lots) {
    if (left <= 0) break;
    const take = Math.min(left, Number(l.remaining));
    if (take <= 0) continue;
    const r = Math.min(res, take);
    await addMove(cx, { skuId, kind: "CONSUME", dOnHand: -take, dReserved: -r, refType, refId, lotId: l.id });
    used.push({ lotId: l.id, lotNo: l.lot_no, count: take });
    left -= take;
    res -= r;
  }
  if (left > 0) {
    // LOT 없이 조정으로 들어온 재고 (기초 재고 등)
    const r = Math.min(res, left);
    await addMove(cx, { skuId, kind: "CONSUME", dOnHand: -left, dReserved: -r, refType, refId, note: "LOT 미지정 재고" });
    used.push({ lotId: null, lotNo: "-", count: left });
  }
  return used;
}

/**
 * 입고를 발주에 맞춘다: 들어온 만큼 더하고, 다 들어오면 끝낸다.
 * 발주보다 많이 들어올 수는 있지만(실물이 맞다), 오타이거나 두 사람이 같은 차를 적은 경우가 더 많다 → 확인을 받는다.
 */
async function applyReceipt(cx: Cx, purchaseId: string, skuId: string, qty: number, over: boolean): Promise<{ left: number }> {
  const p = await one<{ status: string; sku_id: string; qty: number; received_qty: number }>(cx.tx, `select status, sku_id, qty, received_qty from sheet_orders where id = $1 for update`, [purchaseId], "원판 발주");
  if (p.status !== "ORDERED")
    throw stateError(p.status === "RECEIVED" ? `이미 끝난 발주입니다 — ${p.received_qty}장이 모두 들어온 것으로 적혀 있습니다. 다른 사람이 같은 입고를 먼저 적었는지 확인해주세요. 따로 들어온 원판이면 '발주와 무관한 입고'로 기록합니다.` : "이미 끝난 발주입니다 — 취소로 기록되어 있습니다.");
  if (p.sku_id !== skuId) throw new AppError("VALIDATION", "발주한 원판 규격과 입고 규격이 다릅니다.");
  const left = Math.max(0, p.qty - p.received_qty);
  if (qty > left && !over) throw new AppError("VALIDATION", `발주에서 남은 것은 ${left}장인데 ${qty}장을 적었습니다. 수량을 확인해주세요 — 정말 더 많이 들어왔으면 '발주보다 많이 들어왔습니다'를 켜고 다시 저장합니다.`, { left, qty });
  const received = p.received_qty + qty;
  await cx.tx.query(`update sheet_orders set received_qty = $2, status = $3, version = version + 1, updated_at = $4 where id = $1`, [purchaseId, received, received >= p.qty ? "RECEIVED" : "ORDERED", cx.now]);
  return { left: Math.max(0, p.qty - received) };
}

export const receiveLot = command({
  name: "inventory.receive",
  planning: "RESCHEDULE",
  roles: ["production", "office", "ceo"],
  args: v.obj({ skuId: v.id(), lotNo: v.str({ min: 1, max: 60, label: "LOT 번호" }), supplier: v.dflt(v.str({ max: 80 }), ""), receivedOn: v.date("입고일"), qty: v.int({ min: 1, max: 5000, label: "수량" }), unitCost: v.opt(v.int({ min: 0, max: 10_000_000, label: "장당 단가" })), purchaseId: v.opt(v.id("sho_")), noPurchase: v.dflt(v.bool(), false), over: v.dflt(v.bool(), false) }),
}).run(async (cx, a) => {
    // 매입 단가: 대표만 직접 입력 · 비우면 원판 규격의 기준 단가(서버가 읽음) — 영업·생산은 단가를 보지도 넣지도 않는다
    if (a.unitCost !== undefined && cx.actor.role !== "ceo") throw new AppError("FORBIDDEN", "매입 단가 입력은 대표만 할 수 있습니다. 단가를 비우면 기준 단가로 기록됩니다.");
    if (a.receivedOn > cx.today) throw new AppError("VALIDATION", "입고일은 오늘까지만 적을 수 있습니다. 들어올 원판은 '발주 기록'으로 적어주세요.");
    await one(cx.tx, `select id from sheet_skus where id = $1`, [a.skuId], "원판 규격");
    // 기다리는 발주가 있는데 잇지 않고 적으면 같은 원판이 재고와 '들어올 원판'에 두 번 잡힌다
    if (!a.purchaseId && !a.noPurchase) {
      const wait = (await cx.tx.query<{ n: number; left: number }>(`select count(*)::int as n, coalesce(sum(qty - received_qty),0)::int as left from sheet_orders where sku_id = $1 and status = 'ORDERED' and qty > received_qty`, [a.skuId]))[0];
      if (wait.n) throw new AppError("VALIDATION", `이 규격은 들어올 발주가 ${wait.n}건(${wait.left}장) 있습니다. 어느 발주의 원판인지 고르거나 '발주와 무관한 입고'를 선택해주세요.`, { waiting: wait.n });
    }
    const unitCost = a.unitCost ?? (await elevated(cx.tx, () => cx.tx.query<{ unit_cost: number }>(`select unit_cost from sheet_skus where id = $1`, [a.skuId])))[0].unit_cost;
    const dup = await cx.tx.query(`select id from sheet_lots where lot_no = $1 and cancelled_at is null`, [a.lotNo]);
    if (dup.length) throw new AppError("DUPLICATE", "같은 LOT 번호가 이미 입고되었습니다.");
    const id = newId("lot");
    // 발주에 적은 공급사를 다시 묻지 않는다
    const supplier = a.supplier || (a.purchaseId ? ((await cx.tx.query<{ supplier: string }>(`select supplier from sheet_orders where id = $1`, [a.purchaseId]))[0]?.supplier ?? "") : "");
    // 단가 출처: 대표가 넣은 실제 단가(ENTERED) / 원판 규격의 기준 단가(SKU_DEFAULT — 규격 단가가 확인 전이면 실적 원가로 쓰지 않음)
    await insertRow(cx.tx, "sheet_lots", { id, company_id: cx.actor.companyId, sku_id: a.skuId, lot_no: a.lotNo, supplier, received_on: a.receivedOn, qty_received: a.qty, unit_cost: unitCost, price_source: a.unitCost === undefined ? "SKU_DEFAULT" : "ENTERED", data_class: cx.dataClass, sheet_order_id: a.purchaseId ?? null, created_by: cx.actor.memberId, created_at: cx.now });
    const purchase = a.purchaseId ? await applyReceipt(cx, a.purchaseId, a.skuId, a.qty, a.over) : null;
    await addMove(cx, { skuId: a.skuId, kind: "RECEIPT", dOnHand: a.qty, dReserved: 0, refType: "lot", refId: id, lotId: id });
    await cx.audit("sheet_lot", id, null, { ...a, unitCost: a.unitCost === undefined ? "기준 단가" : a.unitCost });
    await cx.emit({ type: "SHEET_RECEIVED", entityType: "sheet_lot", entityId: id, payload: { skuId: a.skuId, qty: a.qty } });
    // 원판이 들어오면 기다리던 주문의 출하 예정일이 당겨진다
    const s = await rescheduleAll(cx, "원판 입고");
    return { lotId: id, purchaseLeft: purchase?.left ?? null, moved: s.impacts.length, late: s.late };
});

/** 잘못 적은 입고 취소 — 기록은 남기고 재고는 반대 이동으로 되돌린다. 발주와 이었으면 그 발주도 다시 기다리는 상태로 */
export const cancelReceipt = command({
  name: "inventory.cancelReceipt",
  planning: "RESCHEDULE",
  roles: ["production", "office", "ceo"],
  args: v.obj({ lotId: v.id("lot_"), reason: v.str({ min: 2, max: 300, label: "취소 사유" }) }),
}).run(async (cx, a) => {
  const l = await one<{ sku_id: string; lot_no: string; qty_received: number; sheet_order_id: string | null; cancelled_at: Date | string | null }>(cx.tx, `select sku_id, lot_no, qty_received, sheet_order_id, cancelled_at from sheet_lots where id = $1 for update`, [a.lotId], "입고 LOT");
  if (l.cancelled_at) throw stateError("이미 취소한 입고입니다.");
  const moved = Number((await cx.tx.query<{ n: number }>(`select coalesce(sum(d_on_hand),0)::int as n from inventory_moves where lot_id = $1 and kind <> 'RECEIPT'`, [a.lotId]))[0].n);
  if (moved !== 0) throw stateError("이미 재단에 쓰거나 되돌린 LOT라 취소할 수 없습니다. 남은 수량 차이는 '재고 조정'으로 맞춰주세요.");
  const bal = await skuBalance(cx.tx, l.sku_id);
  if (bal.available < l.qty_received) throw stateError(`이 원판은 ${shortReason(bal, l.qty_received)}`);
  await addMove(cx, { skuId: l.sku_id, kind: "ADJUST", dOnHand: -l.qty_received, dReserved: 0, refType: "receipt_cancel", refId: a.lotId, lotId: a.lotId, note: `입고 취소: ${a.reason}` });
  await cx.tx.query(`update sheet_lots set cancelled_at = $2, cancel_reason = $3 where id = $1`, [a.lotId, cx.now, a.reason]);
  if (l.sheet_order_id)
    await cx.tx.query(`update sheet_orders set received_qty = greatest(0, received_qty - $2), status = case when status = 'RECEIVED' and received_qty - $2 < qty then 'ORDERED' else status end, version = version + 1, updated_at = $3 where id = $1`, [l.sheet_order_id, l.qty_received, cx.now]);
  await cx.audit("sheet_lot", a.lotId, { lotNo: l.lot_no, qty: l.qty_received }, { cancelled: true, reason: a.reason });
  await cx.emit({ type: "SHEET_RECEIPT_CANCELLED", entityType: "sheet_lot", entityId: a.lotId, payload: { skuId: l.sku_id, qty: l.qty_received, reason: a.reason } });
  const s = await rescheduleAll(cx, "원판 입고 취소");
  return { qty: l.qty_received, purchaseReopened: !!l.sheet_order_id, moved: s.impacts.length, late: s.late };
});

export const adjustStock = command({
  name: "inventory.adjust",
  planning: "RESCHEDULE",
  roles: ["production", "ceo"],
  args: v.obj({ skuId: v.id(), delta: v.int({ min: -5000, max: 5000, label: "조정 수량" }), reason: v.str({ min: 2, max: 300, label: "조정 사유" }) }),
}).run(async (cx, a) => {
    if (a.delta === 0) throw new AppError("VALIDATION", "조정 수량을 입력해주세요.");
    const before = await skuBalance(cx.tx, a.skuId);
    await addMove(cx, { skuId: a.skuId, kind: "ADJUST", dOnHand: a.delta, dReserved: 0, refType: "adjust", note: a.reason });
    const after = await skuBalance(cx.tx, a.skuId);
    await cx.audit("sheet_sku", a.skuId, before, { ...after, reason: a.reason });
    await cx.emit({ type: "STOCK_ADJUSTED", entityType: "sheet_sku", entityId: a.skuId, payload: { delta: a.delta, reason: a.reason } });
    const s = await rescheduleAll(cx, "원판 재고 조정");
    return { ...after, moved: s.impacts.length, late: s.late };
});

export const addRemnant = command({
  name: "remnant.add",
  planning: "RESCHEDULE",
  roles: ["production", "ceo"],
  args: v.obj({ materialId: v.id(), widthMm: v.int({ min: 50, max: 4000, label: "가로" }), heightMm: v.int({ min: 50, max: 4000, label: "세로" }), location: v.dflt(v.str({ max: 60 }), "") }),
}).run(async (cx, a) => {
    await one(cx.tx, `select id from materials where id = $1`, [a.materialId], "재질");
    const id = newId("rem");
    await insertRow(cx.tx, "remnants", { id, company_id: cx.actor.companyId, material_id: a.materialId, width_mm: a.widthMm, height_mm: a.heightMm, status: "AVAILABLE", location: a.location, data_class: cx.dataClass, created_at: cx.now, updated_at: cx.now });
    await cx.audit("remnant", id, null, a);
    await cx.emit({ type: "REMNANT_ADDED", entityType: "remnant", entityId: id, payload: a });
    const s = await rescheduleAll(cx, "잔재 등록");
    return { remnantId: id, moved: s.impacts.length, late: s.late };
});

export const scrapRemnant = command({
  name: "remnant.scrap",
  planning: "RESCHEDULE",
  roles: ["production", "ceo"],
  args: v.obj({ remnantId: v.id("rem_"), expectedVersion: v.int({ min: 1 }), reason: v.str({ min: 2, max: 300, label: "폐기 사유" }) }),
}).run(async (cx, a) => {
    const r = await one<{ status: string }>(cx.tx, `select status from remnants where id = $1 for update`, [a.remnantId], "잔재");
    if (r.status !== "AVAILABLE") throw stateError("사용 가능한 잔재만 폐기할 수 있습니다 (예약·사용된 잔재는 계획을 먼저 정리하세요).");
    await updateVersioned(cx.tx, "remnants", a.remnantId, a.expectedVersion, { status: "SCRAPPED", location: `폐기: ${a.reason}` });
    await cx.audit("remnant", a.remnantId, { status: r.status }, { status: "SCRAPPED", reason: a.reason });
    await cx.emit({ type: "REMNANT_SCRAPPED", entityType: "remnant", entityId: a.remnantId, payload: { reason: a.reason } });
    const s = await rescheduleAll(cx, "잔재 폐기");
    return { ok: true, moved: s.impacts.length, late: s.late };
});
