/**
 * 거래처 포털 조회 — 거래처 역할 전용 DTO
 * 열을 명시해서 고른다(select *) 금지: 내부 원가·마진·우선순위·내부 메모·다른 거래처 정보는 응답에 없다.
 * 그 위에 DB 행 보안(RLS)이 다른 거래처·내부 전용 표를 0행으로 막는다 (이중 차단).
 */
import { plainGlass, pliesName } from "@/lib/shared/glassName";
import { glassNames, type RfqLineRow } from "../domain/common";
import { v } from "@/lib/shared/v";
import { shipDatePassed, shipOutlook } from "@/lib/shared/quoteDates";
import { AppError } from "@/lib/shared/errors";
import { CUSTOMER_STEPS, stepIndex, type CustomerStage } from "@/lib/engine/progress";
import type { OfferedFix } from "../domain/sales";
import { query } from "../kernel";
import { followedSql, rfqFiles, rfqLinks } from "./lists";
import { awaitingReply, type RfqStatus } from "@/lib/engine/intake";

/** 거래처에 보여줄 회신 예정 시각: 회신을 기다리는 상태일 때만 */
const replyBy = (status: string, at: Date | string | null) => (awaitingReply(status as RfqStatus) && at ? new Date(at).toISOString() : null);

const RFQ_STAGE: Record<string, string> = { SUBMITTED: "접수됨", IN_REVIEW: "견적 검토 중", QUOTED: "견적 도착", CHANGE_REQUESTED: "변경 요청 검토 중", CONVERTED: "발주 확정", DECLINED: "회신: 제작 불가", WITHDRAWN: "종료", EXPIRED: "견적 만료" };

/**
 * 거래처에게는 날짜 판정(shipOutlook)의 결과만 보낸다. 저장된 계획 출하일·'계산할 수 없음' 표시는 내부 값이라
 * 화면에서 안 쓰더라도 응답에 넣지 않는다 (약속일로 안내하는 주문에 더 이른 내부 계획일이 함께 나가던 문제).
 */
const withWhen = <T extends Parameters<typeof shipOutlook>[0]>(o: T, today: string) => {
  const { planned_ship_date: _p, ship_unknown: _u, ...rest } = o;
  return { ...rest, when: shipOutlook(o, today) };
};

/** 제작 불가 회신: 만들 수 있는 대안 사양이 함께 왔고 아직 다시 요청하지 않았으면 그 사실을 먼저 알린다 */
const rfqLabel = (r: { status: string; offered?: boolean }) => (r.status === "DECLINED" && r.offered ? "대안 사양 도착" : (RFQ_STAGE[r.status] ?? r.status));
const OFFERED_SQL = (t: string) => `(${t}.offered_fix is not null and not ${followedSql(`${t}.id`)})`;

export const portalHome = query({ name: "portal.home", roles: ["customer"], args: v.obj({}) }).run(async (qx) => {
  const tx = qx.tx;
  const customer = (await tx.query(`select id, name, segment, payment_terms_days from customers where id = $1`, [qx.actor.customerId]))[0];
  const rfqs = await tx.query<{ id: string; case_no: string; status: string; site_name: string; created_at: Date | string; requested_date: string | null; decline_reason: string; version: number; reply_due_at: Date | string | null; offered: boolean }>(
    `select id, case_no, status, site_name, created_at, requested_date, decline_reason, version, reply_due_at, ${OFFERED_SQL("rfqs")} as offered from rfqs where status in ('SUBMITTED','IN_REVIEW','QUOTED','CHANGE_REQUESTED','DECLINED','EXPIRED') and created_at > now() - interval '60 days' order by created_at desc`,
  );
  const quotes = await tx.query<{ id: string; rfq_id: string; case_no: string; status: string; supply_amount: number; vat: number; total: number; valid_until: string; ship_date: string; sent_at: Date | string; version: number; revision: number }>(
    `select id, rfq_id, case_no, status, supply_amount, vat, total, valid_until, ship_date, sent_at, version, revision from quotes where status in ('SENT','ACCEPTED','CHANGE_REQUESTED','EXPIRED') order by sent_at desc`,
  );
  const orders = await tx.query<{ id: string; case_no: string; status: string; customer_stage: CustomerStage; promised_date: string | null; planned_ship_date: string | null; ship_unknown: boolean; due_changed_at: Date | string | null; site_name: string; total: number; confirmed_at: Date | string; version: number }>(
    `select id, case_no, status, customer_stage, promised_date, planned_ship_date, ship_unknown, due_changed_at, site_name, total, confirmed_at, version from orders where status not in ('CLOSED','CANCELLED') or confirmed_at > now() - interval '30 days' order by confirmed_at desc`,
  );
  const shipments = await tx.query(`select s.id, s.shipment_no, s.status, s.planned_date, s.dispatched_at, s.delivered_at, s.vehicle, s.version, o.case_no from shipments s join orders o on o.id = s.order_id where s.status in ('PLANNED','DISPATCHED') order by s.planned_date`);
  const inquiries = Number((await tx.query<{ n: number }>(`select count(*)::int as n from inquiries where status <> 'CLOSED'`))[0].n);
  const today = qx.today;
  return {
    customer,
    rfqs: rfqs.map(({ reply_due_at, ...r }) => ({ ...r, label: rfqLabel(r), replyBy: replyBy(r.status, reply_due_at) })),
    quotes: quotes.map((q) => ({ ...q, expired: q.status === "EXPIRED" || (q.valid_until < today && q.status === "SENT"), shipPassed: (q.status === "SENT" || q.status === "ACCEPTED") && shipDatePassed(q.ship_date, today) })),
    orders: orders.map((o) => ({ ...withWhen(o, today), step: stepIndex(o.customer_stage), steps: CUSTOMER_STEPS.map((s) => s.label) })),
    shipments,
    openInquiries: inquiries,
    today,
  };
});

export const portalRfq = query({ name: "portal.rfq", roles: ["customer"], args: v.obj({ rfqId: v.id("rfq_") }) }).run(async (qx, a) => {
  const tx = qx.tx;
  const r = (await tx.query<{ id: string; case_no: string; status: string; site_name: string; ship_to: string; requested_date: string | null; note: string; decline_reason: string; created_at: Date | string; version: number; target_price: number | null; include_delivery: boolean; reply_due_at: Date | string | null; offered_fix: OfferedFix | null; source_rfq_id: string | null }>(
    `select id, case_no, status, site_name, ship_to, requested_date, note, decline_reason, created_at, version, target_price, include_delivery, reply_due_at, offered_fix, source_rfq_id from rfqs where id = $1`,
    [a.rfqId],
  ))[0];
  if (!r) throw new AppError("NOT_FOUND", "견적 요청을 찾을 수 없습니다.");
  const names = await glassNames(tx);
  const lines = await tx.query<RfqLineRow>(`select line_no, label, kind, plies, interlayer, width_mm, height_mm, qty, edge, holes, notches, cutouts, rotation_allowed, note from rfq_lines where rfq_id = $1 and line_no < 1000 order by line_no`, [a.rfqId]);
  const files = await rfqFiles(tx, a.rfqId);
  const quotes = await tx.query<{ id: string; status: string; revision: number; supply_amount: number; vat: number; total: number; valid_until: string; ship_date: string; terms: string; customer_note: string; sent_at: Date | string; decided_at: Date | string | null; decision_note: string; version: number }>(
    `select id, status, revision, supply_amount, vat, total, valid_until, ship_date, terms, customer_note, sent_at, decided_at, decision_note, version from quotes where rfq_id = $1 order by revision desc`,
    [a.rfqId],
  );
  const qlines = quotes[0] ? await tx.query<{ description: string }>(`select line_no, description, qty, area_m2, unit_price, amount from quote_lines where quote_id = $1 order by line_no`, [quotes[0].id]) : [];
  const order = (await tx.query(`select id, case_no, customer_stage, status from orders where rfq_id = $1`, [a.rfqId]))[0] ?? null;
  const { reply_due_at, offered_fix, source_rfq_id, ...rest } = r;
  const links = await rfqLinks(tx, a.rfqId, source_rfq_id, lines);
  return { offer: r.status === "DECLINED" ? offered_fix : null, ...links, rfq: { ...rest, label: rfqLabel({ status: r.status, offered: !!offered_fix && !links.followUp }), replyBy: replyBy(r.status, reply_due_at) }, lines: lines.map((l) => ({ ...l, glass: pliesName(l.plies, names) })), files, quotes: quotes.map((q) => ({ ...q, expired: q.status === "EXPIRED" || (q.status === "SENT" && q.valid_until < qx.today), shipPassed: (q.status === "SENT" || q.status === "ACCEPTED") && shipDatePassed(q.ship_date, qx.today) })), quoteLines: qlines.map((l) => ({ ...l, description: plainGlass(l.description, names) })), order, today: qx.today };
});

export const portalOrder = query({ name: "portal.order", roles: ["customer"], args: v.obj({ orderId: v.id("ord_") }) }).run(async (qx, a) => {
  const tx = qx.tx;
  const o = (await tx.query<{ id: string; case_no: string; status: string; customer_stage: CustomerStage; promised_date: string | null; planned_ship_date: string | null; ship_unknown: boolean; site_name: string; ship_to: string; po_no: string; supply_amount: number; vat: number; total: number; confirmed_at: Date | string; cancel_requested: boolean; version: number; rfq_id: string; due_prev: string | null; due_note: string; due_changed_at: Date | string | null }>(
    `select id, case_no, status, customer_stage, promised_date, planned_ship_date, ship_unknown, site_name, ship_to, po_no, supply_amount, vat, total, confirmed_at, cancel_requested, version, rfq_id, due_prev, due_note, due_changed_at from orders where id = $1`,
    [a.orderId],
  ))[0];
  if (!o) throw new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");
  const names = await glassNames(tx);
  const lines = await tx.query(`select id, line_no, description, qty, unit_price, amount, cut_qty, passed_qty, shipped_qty, spec from order_lines where order_id = $1 order by line_no`, [a.orderId]);
  const shipments = await tx.query(`select id, shipment_no, status, planned_date, dispatched_at, delivered_at, vehicle, received_by, lines, version from shipments where order_id = $1 and status <> 'CANCELLED' order by planned_date`, [a.orderId]);
  const invoices = await tx.query(`select id, invoice_no, issued_on, due_on, supply_amount, vat, total, status from invoices where order_id = $1 and status <> 'VOID' order by issued_on`, [a.orderId]);
  const paid = await tx.query(`select p.invoice_id, sum(p.amount)::int as paid from payments p join invoices i on i.id = p.invoice_id where i.order_id = $1 and p.status = 'ACTIVE' group by 1`, [a.orderId]);
  // 거래처용 진행 이력: 업무 이벤트는 내부 전용이므로 주문·출하 시각으로 만든다
  const history = [
    { label: "발주 확정", at: o.confirmed_at },
    ...(o.due_changed_at ? [{ label: "약속 출하일 변경", at: o.due_changed_at }] : []),
    ...(shipments as { shipment_no: string; dispatched_at: Date | string | null; delivered_at: Date | string | null }[]).flatMap((s) => [s.dispatched_at ? { label: `출하 ${s.shipment_no}`, at: s.dispatched_at } : null, s.delivered_at ? { label: `인수 완료 ${s.shipment_no}`, at: s.delivered_at } : null].filter(Boolean)),
  ];
  return {
    order: { ...withWhen(o, qx.today), step: stepIndex(o.customer_stage), steps: CUSTOMER_STEPS.map((s) => s.label) },
    lines: (lines as { description: string; spec: Record<string, unknown> }[]).map((l) => ({ ...l, description: plainGlass(l.description, names), spec: { kind: l.spec.kind, plies: l.spec.plies, interlayer: l.spec.interlayer, widthMm: l.spec.widthMm, heightMm: l.spec.heightMm, edge: l.spec.edge, holes: l.spec.holes, notches: l.spec.notches, cutouts: l.spec.cutouts } })),
    today: qx.today,
    shipments,
    invoices: (invoices as { id: string; total: number }[]).map((i) => ({ ...i, paid: (paid as { invoice_id: string; paid: number }[]).find((p) => p.invoice_id === i.id)?.paid ?? 0 })),
    history,
  };
});

/** 진행 중인 거래는 전부, 끝난 거래는 최근 것부터 나눠서 — 건수는 항상 전체 기준 */
export const portalHistory = query({ name: "portal.history", roles: ["customer"], args: v.obj({ limit: v.dflt(v.int({ min: 1, max: 1000 }), 50) }) }).run(async (qx, a) => {
  const names = await glassNames(qx.tx);
  const orders = await qx.tx.query<Parameters<typeof shipOutlook>[0] & { lines: { description: string }[] | null }>(`select o.id, o.case_no, o.status, o.customer_stage, o.site_name, o.supply_amount, o.confirmed_at, o.promised_date, o.planned_ship_date, o.ship_unknown, o.due_changed_at, (select json_agg(json_build_object('lineNo', ol.line_no, 'description', ol.description, 'qty', ol.qty, 'unitPrice', ol.unit_price) order by ol.line_no) from order_lines ol where ol.order_id = o.id) as lines from orders o where o.status <> 'CANCELLED' and (o.status not in ('CLOSED','SHIPPED') or o.id in (select id from orders where status in ('CLOSED','SHIPPED') order by confirmed_at desc, id desc limit $1)) order by o.confirmed_at desc limit 1200`, [a.limit]);
  // 견적 요청 (발주로 이어진 요청은 주문으로 보이므로 제외) — 거래처 DB 역할·행 보안으로 자기 요청만
  const rfqs = await qx.tx.query<{ id: string; case_no: string; status: string; site_name: string; created_at: Date | string; offered: boolean; lines: number; pieces: number; q_status: string | null; q_total: number | null; q_ship: string | null; q_valid: string | null }>(
    `select r.id, r.case_no, r.status, r.site_name, r.created_at, ${OFFERED_SQL("r")} as offered,
       (select count(*)::int from rfq_lines l where l.rfq_id = r.id and l.line_no < 1000) as lines,
       (select coalesce(sum(l.qty),0)::int from rfq_lines l where l.rfq_id = r.id and l.line_no < 1000) as pieces,
       q.status as q_status, q.total as q_total, q.ship_date as q_ship, q.valid_until as q_valid
     from rfqs r
     left join lateral (select status, total, ship_date, valid_until from quotes where rfq_id = r.id and status in ('SENT','ACCEPTED','CHANGE_REQUESTED','EXPIRED','REJECTED') order by revision desc limit 1) q on true
     where r.status <> 'CONVERTED' and (r.status in ('SUBMITTED','IN_REVIEW','QUOTED','CHANGE_REQUESTED') or r.id in (select id from rfqs where status in ('DECLINED','WITHDRAWN','EXPIRED') order by created_at desc, id desc limit $1)) order by r.created_at desc limit 1200`,
    [a.limit],
  );
  const counts = (
    await qx.tx.query<{ open: number; done: number }>(
      `select ((select count(*) from orders where status not in ('CANCELLED','CLOSED','SHIPPED')) + (select count(*) from rfqs where status in ('SUBMITTED','IN_REVIEW','QUOTED','CHANGE_REQUESTED')))::int as open,
         ((select count(*) from orders where status in ('CLOSED','SHIPPED')) + (select count(*) from rfqs where status in ('DECLINED','WITHDRAWN','EXPIRED')))::int as done`,
    )
  )[0];
  return {
    counts,
    orders: orders.map((o) => ({ ...withWhen(o, qx.today), lines: o.lines?.map((l) => ({ ...l, description: plainGlass(l.description, names) })) ?? null })),
    rfqs: rfqs.map((r) => ({
      ...r,
      label: rfqLabel(r),
      open: ["SUBMITTED", "IN_REVIEW", "QUOTED", "CHANGE_REQUESTED"].includes(r.status),
      toDecide: r.status === "QUOTED" && (r.q_status === "SENT" || r.q_status === "ACCEPTED") && !!r.q_valid && r.q_valid >= qx.today,
      shipPassed: (r.q_status === "SENT" || r.q_status === "ACCEPTED") && shipDatePassed(r.q_ship, qx.today),
      // 유효기간이 지났지만 아직 만료 처리 전인 견적도 '만료'로 (홈·상세와 같은 판단)
      expired: r.q_status === "EXPIRED" || (r.q_status === "SENT" && !!r.q_valid && r.q_valid < qx.today),
    })),
    today: qx.today,
  };
});

export const portalInquiries = query({ name: "portal.inquiries", roles: ["customer"], args: v.obj({}) }).run(async (qx) => {
  const rows = await qx.tx.query<{ id: string; status: string; reply_due_at: Date | string | null }>(`select id, subject, status, case_no, created_at, updated_at, reply_due_at from inquiries order by updated_at desc limit 100`);
  return rows.map(({ reply_due_at, ...r }) => ({ ...r, replyBy: r.status === "OPEN" && reply_due_at ? new Date(reply_due_at).toISOString() : null }));
});

export const portalAccount = query({ name: "portal.account", roles: ["customer"], args: v.obj({}) }).run(async (qx) => {
  const customer = (await qx.tx.query(`select name, segment, biz_no, phone, email, address, region, payment_terms_days from customers where id = $1`, [qx.actor.customerId]))[0];
  const members = await qx.tx.query(`select name, email, title, active, last_login_at from members where customer_id = $1 order by created_at`, [qx.actor.customerId]);
  return { customer, members, me: { name: qx.actor.name, email: qx.actor.email } };
});
