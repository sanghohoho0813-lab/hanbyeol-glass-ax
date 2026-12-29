/**
 * 월 마감 점검 — 한 달의 매출·청구·입금·미수·재고·주문 수량이 서로 맞는지 기록에서 다시 계산해 대조한다
 *
 * 대사(맞아야 하는 식)
 * - 미수 기말 = 미수 기초 + 그달 청구(부가세 포함) − 그달 입금(취소 제외)
 * - 출하 매출(공급가) = 청구 공급가 (출하 단위 청구 기준) · 미청구 출하는 목록으로
 * - 주문 줄 수량: 재단 ≥ 강화 ≥ 검사, 출하 ≤ 합격 ≤ 주문 (lineQty 불변식)
 * - 재고: 보유 = 입고 − 소비 ± 조정, 가용 ≥ 0, 취소된 계획의 예약 0
 * 원가 항목(종료 주문 원가 정산 누락)은 대표에게만 보인다.
 */
import { v } from "@/lib/shared/v";
import { addDays } from "@/lib/engine/calendar";
import { lineViolations } from "@/lib/engine/lineQty";
import { query } from "../kernel";
import { elevated } from "../context";
import { lineQtyOf, type OrderLineRow } from "../domain/common";
import { billedShipment } from "../domain/billing";
import { costOk } from "./redact";

export interface CloseCheck {
  key: string;
  label: string;
  ok: boolean;
  count: number;
  detail: string;
  route?: string;
  /** 실패여도 마감을 막지 않는 안내 항목 */
  advisory?: boolean;
}

const monthRange = (m: string) => {
  const from = `${m}-01`;
  const d = new Date(`${from}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return { from, to: addDays(d.toISOString().slice(0, 10), -1), next: d.toISOString().slice(0, 10) };
};

export const closeCheck = query({ name: "close.check", roles: ["ceo", "office"], args: v.obj({ month: v.str({ min: 7, max: 7, label: "마감 월", pattern: /^\d{4}-(0[1-9]|1[0-2])$/ }) }) }).run(async (qx, a) => {
  const tx = qx.tx;
  const { from, next } = monthRange(a.month);
  const at = (d: string) => `${d}T00:00:00+09:00`;
  const n = async (sql: string, p: unknown[] = []) => Number((await tx.query<{ n: number }>(sql, p))[0]?.n ?? 0);
  const sum = async (sql: string, p: unknown[] = []) => Number((await tx.query<{ s: number }>(sql, p))[0]?.s ?? 0);
  const checks: CloseCheck[] = [];

  // ── 매출·청구·입금·미수 ──
  const shippedValue = await sum(
    `select coalesce(sum((x->>'qty')::int * ol.unit_price),0)::float as s from shipments s, jsonb_array_elements(s.lines) x join order_lines ol on ol.id = x->>'orderLineId' where s.status in ('DISPATCHED','DELIVERED') and s.dispatched_at >= $1 and s.dispatched_at < $2`,
    [at(from), at(next)],
  );
  const invoicedSupply = await sum(`select coalesce(sum(supply_amount),0)::float as s from invoices where status <> 'VOID' and issued_on >= $1 and issued_on < $2`, [from, next]);
  const invoicedTotal = await sum(`select coalesce(sum(total),0)::float as s from invoices where status <> 'VOID' and issued_on >= $1 and issued_on < $2`, [from, next]);
  const collected = await sum(`select coalesce(sum(amount),0)::float as s from payments where status = 'ACTIVE' and paid_on >= $1 and paid_on < $2`, [from, next]);
  // 미수 = (그 시점까지 청구 − 그 시점까지 입금) — 기록에서 직접
  const arAt = async (d: string) => (await sum(`select coalesce(sum(total),0)::float as s from invoices where status <> 'VOID' and issued_on < $1`, [d])) - (await sum(`select coalesce(sum(amount),0)::float as s from payments where status = 'ACTIVE' and paid_on < $1`, [d]));
  const arStart = await arAt(from);
  const arEnd = await arAt(next);
  // 기초·기말 모두 '지금 기록'으로 계산하므로 이 식 자체는 항상 맞는다 (흐름 표시용 · 참고).
  // 이미 마감한 달이 나중에 바뀌었는지는 아래 '소급 기록'이 잡는다.
  checks.push({ key: "AR_ROLL", label: "미수 흐름 (기초 + 청구 − 입금 = 기말 · 현재 기록 기준)", ok: Math.abs(arStart + invoicedTotal - collected - arEnd) < 1, count: 0, detail: `기초 ${arStart.toLocaleString()} + 청구 ${invoicedTotal.toLocaleString()} − 입금 ${collected.toLocaleString()} = 기말 ${arEnd.toLocaleString()}원`, advisory: true });
  // 소급 기록: 이 달 날짜로 넣었지만 실제 입력은 달이 끝나고 3일 뒤 이후 — 이미 마감·보고한 숫자가 바뀌었을 수 있다
  const backdated = await n(
    `select ((select count(*) from payments where paid_on >= $1 and paid_on < $2 and created_at >= $3::timestamptz + interval '3 days') + (select count(*) from invoices where issued_on >= $1 and issued_on < $2 and created_at >= $3::timestamptz + interval '3 days'))::int as n`,
    [from, next, at(next)],
  );
  checks.push({ key: "BACKDATED", label: "마감 뒤 소급 입력 없음 (청구·입금)", ok: backdated === 0, count: backdated, detail: backdated ? `${backdated}건 — 이미 보고한 월 숫자가 바뀌었는지 확인` : "없음", route: "/ax/finance", advisory: true });
  // 미수 잔액(청구서별)과 기록 합계가 같은가 — 청구서 상태·입금 연결이 맞는지
  const arByInvoice = await sum(`select coalesce(sum(i.total - coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id and p.status = 'ACTIVE' and p.paid_on < $1),0)),0)::float as s from invoices i where i.status <> 'VOID' and i.issued_on < $1`, [next]);
  checks.push({ key: "AR_DETAIL", label: "청구서별 미수 합계 = 미수 기말", ok: Math.abs(arByInvoice - arEnd) < 1, count: 0, detail: `청구서별 ${arByInvoice.toLocaleString()}원` });
  const overpaid = await n(`select count(*)::int as n from invoices i where i.status <> 'VOID' and (select coalesce(sum(p.amount),0) from payments p where p.invoice_id = i.id and p.status = 'ACTIVE') > i.total`);
  checks.push({ key: "OVERPAID", label: "청구액보다 많이 입금된 청구서 없음", ok: overpaid === 0, count: overpaid, detail: overpaid ? `${overpaid}건 — 입금 정정 필요` : "없음", route: "/ax/finance" });
  const unbilled = await tx.query<{ shipment_no: string; case_no: string }>(
    // 주문 단위 청구(출하 지정 없는 청구서)도 금액이 출하분을 덮으면 청구된 것으로 본다 (domain/billing)
    `select s.shipment_no, o.case_no from shipments s join orders o on o.id = s.order_id where s.status in ('DISPATCHED','DELIVERED') and s.dispatched_at < $1 and not ${billedShipment()} order by s.dispatched_at`,
    [at(next)],
  );
  checks.push({ key: "UNBILLED", label: "출하했는데 청구하지 않은 건 없음", ok: unbilled.length === 0, count: unbilled.length, detail: unbilled.length ? unbilled.slice(0, 6).map((u) => `${u.shipment_no}(${u.case_no})`).join(", ") : "없음", route: "/ax/finance" });
  const mismatch = await tx.query<{ invoice_no: string; supply: number; shipped: number }>(
    `select i.invoice_no, i.supply_amount as supply, (select coalesce(sum((x->>'qty')::int * ol.unit_price),0)::int from jsonb_array_elements(s.lines) x join order_lines ol on ol.id = x->>'orderLineId') as shipped
       from invoices i join shipments s on s.id = i.shipment_id where i.status <> 'VOID' and i.issued_on >= $1 and i.issued_on < $2`,
    [from, next],
  );
  const diff = mismatch.filter((m) => m.supply !== m.shipped);
  checks.push({ key: "INVOICE_MATCH", label: "청구 공급가 = 출하 금액 (출하 단위 청구)", ok: diff.length === 0, count: diff.length, detail: diff.length ? diff.slice(0, 5).map((d) => `${d.invoice_no}: 청구 ${d.supply.toLocaleString()} ≠ 출하 ${d.shipped.toLocaleString()}`).join(" · ") : `${mismatch.length}건 모두 일치`, advisory: true });
  const noDelivery = await n(`select count(*)::int as n from shipments where status in ('DISPATCHED','DELIVERED') and delivery_cost is null and dispatched_at >= $1 and dispatched_at < $2`, [at(from), at(next)]);
  checks.push({ key: "DELIVERY_COST", label: "출하 운송비 기록", ok: noDelivery === 0, count: noDelivery, detail: noDelivery ? `미기록 ${noDelivery}건 — 실제 원가 정산이 불완전` : "모두 기록", route: "/ax/finance", advisory: true });

  // ── 주문 수량 정합성 (그달 움직인 주문) ──
  const orders = await tx.query<{ id: string; case_no: string }>(`select distinct o.id, o.case_no from orders o where o.status <> 'CANCELLED' and (o.updated_at >= $1 or o.confirmed_at >= $1) and o.confirmed_at < $2`, [at(from), at(next)]);
  const bad: string[] = [];
  if (orders.length) {
    const ids = orders.map((o) => o.id);
    const lines = await tx.query<OrderLineRow>(`select * from order_lines where order_id = any($1)`, [ids]);
    const results = await tx.query<{ order_id: string; stage: string; lines: { orderLineId: string; good: number; defect: number; materialId?: string | null; plies?: boolean }[] }>(`select order_id, stage, lines from production_results where order_id = any($1) and status = 'ACTIVE'`, [ids]);
    // 검사 기록은 영업 역할 DB 권한 밖 → 수량 대조만 서버가
    const insps = await elevated(tx, () => tx.query<{ order_id: string; lines: { orderLineId: string; passed: number; failed: number }[] }>(`select order_id, lines from inspections where order_id = any($1) and status = 'ACTIVE'`, [ids]));
    const group = <T extends { order_id: string }>(rows: T[]) => {
      const m = new Map<string, T[]>();
      for (const r of rows) m.set(r.order_id, [...(m.get(r.order_id) ?? []), r]);
      return m;
    };
    const byRes = group(results);
    const byInsp = group(insps);
    const caseOf = new Map(orders.map((o) => [o.id, o.case_no]));
    for (const l of lines) {
      const q = lineQtyOf(l, byRes.get(l.order_id) ?? [], byInsp.get(l.order_id) ?? [], l.shipped_qty);
      const v = lineViolations(q);
      const stored = l.cut_qty === q.cutUnits && l.passed_qty === q.passed;
      if (v.length || !stored) bad.push(`${caseOf.get(l.order_id)} ${l.line_no}번: ${v[0] ?? "저장 수량과 기록 불일치"}`);
    }
  }
  checks.push({ key: "LINE_QTY", label: "주문 수량 정합성 (재단·강화·접합·검사·출하)", ok: bad.length === 0, count: bad.length, detail: bad.length ? bad.slice(0, 5).join(" · ") : `${orders.length}건 확인`, route: "/ax/production" });
  const notClosed = await n(`select count(*)::int as n from orders o where o.status = 'SHIPPED' and not exists (select 1 from shipments s where s.order_id = o.id and s.status = 'DISPATCHED')`);
  checks.push({ key: "AUTO_CLOSE", label: "전량 인수된 주문은 종료 처리됨", ok: notClosed === 0, count: notClosed, detail: notClosed ? `${notClosed}건 — 인수 확인 누락 여부 확인` : "없음", route: "/ax/finance", advisory: true });

  // ── 재고 ──
  const negative = await n(`select count(*)::int as n from (select sku_id, sum(d_on_hand) as h, sum(d_reserved) as r from inventory_moves group by sku_id having sum(d_on_hand) < 0 or sum(d_reserved) < 0 or sum(d_on_hand) - sum(d_reserved) < 0) x`);
  checks.push({ key: "STOCK", label: "원판 재고 음수 없음 (보유·예약·가용)", ok: negative === 0, count: negative, detail: negative ? `${negative}개 규격 — 재고 조정 필요` : "정상", route: "/ax/optimize" });
  const strayRes = await n(`select count(*)::int as n from (select m.ref_id from inventory_moves m join cut_plans p on p.id = m.ref_id where p.status in ('CANCELLED','CUT') group by m.ref_id, m.sku_id having sum(m.d_reserved) <> 0) x`);
  checks.push({ key: "RESERVATION", label: "끝난·취소된 계획에 남은 예약 없음", ok: strayRes === 0, count: strayRes, detail: strayRes ? `${strayRes}건` : "없음", route: "/ax/production" });

  // ── 고객 응대 ──
  const overdueReplies = await n(`select count(*)::int as n from rfqs where status in ('SUBMITTED','IN_REVIEW','CHANGE_REQUESTED') and reply_due_at < $1`, [qx.now.toISOString()]);
  checks.push({ key: "REPLY", label: "회신 기한 지난 거래처 요청 없음", ok: overdueReplies === 0, count: overdueReplies, detail: overdueReplies ? `${overdueReplies}건` : "없음", route: "/ax", advisory: true });

  // ── 원가 정산 (대표만) ──
  if (costOk(qx.actor.role)) {
    const noCloseout = await n(`select count(*)::int as n from orders o where o.status = 'CLOSED' and not exists (select 1 from order_closeouts c where c.order_id = o.id)`);
    checks.push({ key: "CLOSEOUT", label: "종료 주문 원가 정산 완료", ok: noCloseout === 0, count: noCloseout, detail: noCloseout ? `${noCloseout}건 누락` : "모두 정산", route: "/ax/profit" });
  }

  const blocking = checks.filter((c) => !c.ok && !c.advisory);
  return {
    month: a.month,
    totals: { shippedValue, invoicedSupply, invoicedTotal, collected, arStart, arEnd },
    checks,
    ready: blocking.length === 0,
    summary: blocking.length ? `확인 필요 ${blocking.length}건` : "마감 가능 — 대사 항목 모두 일치",
  };
});
