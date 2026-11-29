/** 내부: 견적·수주 · 거래처 · 수익성 조회 (생산 담당에게는 판매가·마진 제외) */
import { v } from "@/lib/shared/v";
import { AppError } from "@/lib/shared/errors";
import { query } from "../kernel";
import { redactEvents } from "./redact";
import { reorderSignals } from "../domain/evidence";
import { activeConfig, activeCost, materials } from "../domain/common";
import { awaitingReply, dueState, rfqNextAction, type QuoteStatus, type RfqStatus } from "@/lib/engine/intake";

const INTERNAL = ["ceo", "office", "production"] as const;

export const rfqList = query({ name: "rfq.list", roles: [...INTERNAL], args: v.obj({ status: v.opt(v.str({ max: 30 })), q: v.opt(v.str({ max: 60 })) }) }).run(async (qx, a) => {
  const priceOk = qx.actor.role !== "production";
  const rows = await qx.tx.query<Record<string, unknown>>(
    `select r.id, r.case_no, r.status, r.channel, r.site_name, r.requested_date, r.created_at, r.updated_at, r.version, c.name as customer_name, c.id as customer_id,
       (select count(*)::int from rfq_lines l where l.rfq_id = r.id and l.line_no < 1000) as lines,
       (select coalesce(sum(l.qty),0)::int from rfq_lines l where l.rfq_id = r.id and l.line_no < 1000) as pieces,
       lq.id as quote_id, lq.status as quote_status, lq.revision, lq.supply_amount, lq.ship_date, lq.valid_until, lq.sent_at, qc.verdict, qc.est_margin_rate,
       o.id as order_id, o.status as order_status
     from rfqs r join customers c on c.id = r.customer_id
     left join lateral (select * from quotes q where q.rfq_id = r.id order by q.revision desc limit 1) lq on true
     left join quote_costings qc on qc.quote_id = lq.id
     left join orders o on o.rfq_id = r.id and o.status <> 'CANCELLED'
     where ($1::text is null or r.status = $1) and ($2::text is null or r.case_no ilike '%' || $2 || '%' or c.name ilike '%' || $2 || '%' or r.site_name ilike '%' || $2 || '%')
     order by r.created_at desc limit 300`,
    [a.status ?? null, a.q ?? null],
  );
  return rows.map((r) => (priceOk ? r : { ...r, supply_amount: null, est_margin_rate: null }));
});

export const rfqDetail = query({ name: "rfq.detail", roles: [...INTERNAL], args: v.obj({ rfqId: v.id("rfq_") }) }).run(async (qx, a) => {
  const priceOk = qx.actor.role !== "production";
  const rfq = (await qx.tx.query<Record<string, unknown>>(`select r.*, c.name as customer_name, c.segment, c.grade, m.name as submitted_by_name, ma.name as assignee_name from rfqs r join customers c on c.id = r.customer_id left join members m on m.id = r.submitted_by left join members ma on ma.id = r.assignee_member_id where r.id = $1`, [a.rfqId]))[0];
  if (!rfq) throw new AppError("NOT_FOUND", "견적 요청을 찾을 수 없습니다.");
  const lines = await qx.tx.query(`select * from rfq_lines where rfq_id = $1 and line_no < 1000 order by line_no`, [a.rfqId]);
  const files = await qx.tx.query(`select id, name, mime, size, created_at from files where owner_type = 'RFQ' and owner_id = $1 and deleted_at is null order by created_at`, [a.rfqId]);
  const quotes = await qx.tx.query<Record<string, unknown>>(`select q.*, m1.name as created_by_name, m2.name as approved_by_name from quotes q left join members m1 on m1.id = q.created_by left join members m2 on m2.id = q.approved_by where q.rfq_id = $1 order by q.revision desc`, [a.rfqId]);
  const latest = quotes[0];
  const qlines = latest ? await qx.tx.query(`select * from quote_lines where quote_id = $1 order by line_no`, [latest.id]) : [];
  const costing = latest && priceOk ? (await qx.tx.query(`select engine_version, input_digest, factory_config_version, cost_params_version, input, result, verdict, est_cost, est_margin_rate, recommended_price, floor_price, override, created_at from quote_costings where quote_id = $1`, [latest.id]))[0] : null;
  const order = (await qx.tx.query(`select id, status, customer_stage, case_no, promised_date, planned_ship_date from orders where rfq_id = $1 and status <> 'CANCELLED'`, [a.rfqId]))[0] ?? null;
  const events = await qx.tx.query(`select de.seq, de.type, de.entity_type, de.actor_role, de.payload, de.created_at, m.name as actor_name from domain_events de left join members m on m.id = de.actor_member_id where de.case_no = $1 order by de.seq`, [rfq.case_no]);
  const status = rfq.status as RfqStatus;
  const routing = {
    assigneeId: (rfq.assignee_member_id as string | null) ?? null,
    assigneeName: (rfq.assignee_name as string | null) ?? null,
    replyDueAt: rfq.reply_due_at ? new Date(rfq.reply_due_at as string).toISOString() : null,
    dueState: dueState((rfq.reply_due_at as string | null) ?? null, qx.now, awaitingReply(status)),
    next: rfqNextAction(status, (latest?.status as QuoteStatus | undefined) ?? null, (costing as { verdict?: string } | null)?.verdict ?? null),
  };
  const staff = priceOk ? await qx.tx.query(`select id, name, role from members where role in ('ceo','office') and active order by role desc, name`) : [];
  return { routing, staff, rfq: priceOk ? rfq : { ...rfq, target_price: null, raw_price: null }, lines, files, quotes: priceOk ? quotes : quotes.map((q) => ({ ...q, supply_amount: null, vat: null, total: null })), quoteLines: priceOk ? qlines : [], costing, order, events: redactEvents(qx.actor.role, events as { payload?: unknown }[]), canPrice: priceOk };
});

export const formOptions = query({ name: "form.options", roles: ["ceo", "office", "production", "customer"], args: v.obj({}) }).run(async (qx) => {
  const mats = await materials(qx.tx);
  const customers = qx.actor.role === "customer" ? [] : await qx.tx.query(`select id, code, name, segment, status from customers where status <> 'INACTIVE' order by name`);
  const cfg = qx.actor.role === "customer" ? null : await activeConfig(qx.tx);
  return {
    materials: mats,
    customers,
    limits: cfg ? { thickness: cfg.thickness, sizeLimits: cfg.sizeLimits, holes: cfg.holes, status: cfg.status, version: cfg.version } : null,
  };
});

export const customerList = query({ name: "customer.list", roles: ["ceo", "office"], args: v.obj({ q: v.opt(v.str({ max: 60 })) }) }).run(async (qx, a) => {
  const rows = await qx.tx.query<Record<string, unknown> & { id: string }>(
    `select c.id, c.code, c.name, c.segment, c.grade, c.status, c.region, c.phone, c.payment_terms_days, c.version,
       (select count(*)::int from rfqs r where r.customer_id = c.id) as rfqs,
       (select count(*)::int from quotes q where q.customer_id = c.id and q.sent_at is not null) as quotes_sent,
       (select count(*)::int from quotes q where q.customer_id = c.id and q.status = 'ORDERED') as quotes_won,
       (select count(*)::int from orders o where o.customer_id = c.id and o.status <> 'CANCELLED') as orders,
       (select coalesce(sum(o.supply_amount),0)::float from orders o where o.customer_id = c.id and o.status <> 'CANCELLED') as revenue,
       (select coalesce(sum(qc.est_cost),0)::float from orders o join quote_costings qc on qc.quote_id = o.quote_id where o.customer_id = c.id and o.status <> 'CANCELLED') as est_cost,
       (select coalesce(sum(oc.actual_cost),0)::float from order_closeouts oc join orders o on o.id = oc.order_id where o.customer_id = c.id) as actual_cost,
       (select coalesce(sum(o.supply_amount),0)::float from order_closeouts oc join orders o on o.id = oc.order_id where o.customer_id = c.id) as closed_revenue,
       (select count(*)::int from quotes q where q.customer_id = c.id and q.status = 'SENT') as quotes_open,
       (select max(o.confirmed_at) from orders o where o.customer_id = c.id) as last_order_at,
       (select coalesce(sum(i.total - coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id and p.status = 'ACTIVE'),0)),0)::float from invoices i where i.customer_id = c.id and i.status in ('ISSUED','PARTIALLY_PAID')) as receivable
     from customers c where ($1::text is null or c.name ilike '%' || $1 || '%' or c.code ilike '%' || $1 || '%') order by c.name`,
    [a.q ?? null],
  );
  const signals = await reorderSignals(qx.tx, qx.today);
  return rows.map((r) => ({ ...r, reorder: signals.find((s) => s.customerId === r.id) ?? null }));
});

export const customerDetail = query({ name: "customer.detail", roles: ["ceo", "office"], args: v.obj({ customerId: v.id("cus_") }) }).run(async (qx, a) => {
  const c = (await qx.tx.query(`select * from customers where id = $1`, [a.customerId]))[0];
  if (!c) throw new AppError("NOT_FOUND", "거래처를 찾을 수 없습니다.");
  const [rfqs, orders, activities, inquiries, accounts, invoices] = await Promise.all([
    qx.tx.query(`select r.id, r.case_no, r.status, r.site_name, r.created_at, lq.status as quote_status, lq.supply_amount, qc.verdict, qc.est_margin_rate from rfqs r left join lateral (select * from quotes q where q.rfq_id = r.id order by revision desc limit 1) lq on true left join quote_costings qc on qc.quote_id = lq.id where r.customer_id = $1 order by r.created_at desc limit 100`, [a.customerId]),
    qx.tx.query(`select o.id, o.case_no, o.status, o.customer_stage, o.supply_amount, o.promised_date, o.planned_ship_date, o.confirmed_at, qc.est_cost, qc.est_margin_rate, oc.actual_cost from orders o join quote_costings qc on qc.quote_id = o.quote_id left join order_closeouts oc on oc.order_id = o.id where o.customer_id = $1 order by o.confirmed_at desc limit 100`, [a.customerId]),
    qx.tx.query(`select a.id, a.kind, a.summary, a.due_on, a.done_at, a.case_no, a.created_at, a.version, m.name as owner_name from crm_activities a left join members m on m.id = a.owner_member_id where a.customer_id = $1 order by a.created_at desc limit 100`, [a.customerId]),
    qx.tx.query(`select id, subject, status, case_no, created_at, updated_at from inquiries where customer_id = $1 order by updated_at desc limit 50`, [a.customerId]),
    qx.tx.query(`select id, email, name, title, active, last_login_at, version, must_change_password from members where customer_id = $1 order by created_at`, [a.customerId]),
    qx.tx.query(`select i.id, i.invoice_no, i.issued_on, i.due_on, i.total, i.status, (i.total - coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id and p.status = 'ACTIVE'),0))::int as outstanding from invoices i where i.customer_id = $1 order by i.issued_on desc limit 50`, [a.customerId]),
  ]);
  const reorder = (await reorderSignals(qx.tx, qx.today)).find((s) => s.customerId === a.customerId) ?? null;
  return { customer: c, rfqs, orders, activities, inquiries, accounts, invoices, reorder };
});

export const profitOverview = query({ name: "profit.overview", roles: ["ceo", "office"], args: v.obj({}) }).run(async (qx) => {
  const orders = await qx.tx.query(
    `select o.id, o.case_no, o.status, o.supply_amount, o.confirmed_at, o.data_class, c.name as customer_name, c.segment, qc.est_cost, qc.est_margin_rate, qc.verdict, q.basis, oc.actual_cost, oc.est as est_detail, oc.actual as actual_detail, oc.variance
     from orders o join customers c on c.id = o.customer_id join quotes q on q.id = o.quote_id join quote_costings qc on qc.quote_id = o.quote_id left join order_closeouts oc on oc.order_id = o.id where o.status <> 'CANCELLED' order by o.confirmed_at desc limit 300`,
  );
  const proposals = await qx.tx.query(`select * from calibration_proposals order by created_at desc limit 20`);
  const costVersions = await qx.tx.query(`select version_no, source, active, note, created_at from cost_params order by version_no desc`);
  const configVersions = await qx.tx.query(`select version_no, status, active, note, created_at from factory_configs order by version_no desc`);
  return { orders, proposals, costVersions, configVersions, cost: await activeCost(qx.tx), config: await activeConfig(qx.tx) };
});
