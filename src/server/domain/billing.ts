/**
 * 청구 여부 — 대시보드·출하·매출·월 마감·코치가 같은 기준을 쓴다 (화면마다 숫자가 다르지 않게)
 * 청구된 출하 = 그 출하로 발행한 청구서가 있거나, 주문 단위 청구 합계가 그 주문의 출하 금액을 모두 덮는 경우.
 * (선금만 청구한 주문의 출하는 '미청구'로 남는다)
 */
// 출하마다 따로 세지 않고 '청구된 출하 묶음'을 한 번만 계산한다 (3년 치 출하에서 5배 이상 차이)
export const billedShipment = (s = "s") => `(${s}.id in (select bi.shipment_id from invoices bi where bi.shipment_id is not null and bi.status <> 'VOID')
  or ${s}.order_id in (select bo.order_id from invoices bo where bo.status <> 'VOID' group by bo.order_id having bool_or(bo.shipment_id is null)
    and sum(bo.supply_amount) >= (select coalesce(sum((bx->>'qty')::int * bl.unit_price),0) from shipments bs, jsonb_array_elements(bs.lines) bx join order_lines bl on bl.id = bx->>'orderLineId' where bs.order_id = bo.order_id and bs.status in ('DISPATCHED','DELIVERED'))))`;

/** 청구서 한 장의 남은 미수 */
export const outstandingOf = (i = "i") => `(${i}.total - coalesce((select sum(op.amount) from payments op where op.invoice_id = ${i}.id and op.status = 'ACTIVE'),0))::int`;
