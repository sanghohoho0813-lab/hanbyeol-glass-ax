/** 내부: 견적·수주 · 거래처 · 수익성 조회 (생산 담당에게는 판매가·마진 제외) */
import { v } from "@/lib/shared/v";
import { AppError } from "@/lib/shared/errors";
import { query, type Qx } from "../kernel";
import { CALIBRATION_MIN_N } from "../domain/finance";
import { sampleClass } from "./evidence";
import { COST_POLICY_KEYS } from "@/lib/engine/config";
import { calibrationEffect, COST_PARTS, UNUSABLE_CLOSEOUT, type VersionAccuracy } from "@/lib/engine/calibration";
import { caseEvents, costOk, marginGradeSql } from "./redact";
import { closeoutRows, PAGE_ARGS, rfqLinks, rfqRows } from "./lists";
import { outstandingOf } from "../domain/billing";
import { feeChange } from "@/lib/engine/lateFee";
import { shipDatePassed } from "@/lib/shared/quoteDates";
import { elevated } from "../context";
import { MARGIN_GRADE_LABEL, toSalesView } from "@/lib/engine/salesView";
import type { QuoteResult } from "@/lib/engine/quoteEngine";
import { reorderSignals } from "../domain/evidence";
import { activeConfig, activeCost, feeTerms, glassNames, materials } from "../domain/common";
import { awaitingReply, dueState, rfqNextAction, type QuoteStatus, type RfqStatus } from "@/lib/engine/intake";

const INTERNAL = ["ceo", "office", "production"] as const;

export const rfqList = query({ name: "rfq.list", roles: [...INTERNAL], args: v.obj({ status: v.opt(v.str({ max: 30 })), q: v.opt(v.str({ max: 60 })) }) }).run(async (qx, a) => {
  // 최근 300건 배열 (외부 연동·시험용) — 화면은 건수·더 보기가 있는 rfq.page
  return rfqRows(qx, { statuses: a.status ? [a.status] : null, q: a.q, limit: 300 });
});

export const rfqDetail = query({ name: "rfq.detail", roles: [...INTERNAL], args: v.obj({ rfqId: v.id("rfq_") }) }).run(async (qx, a) => {
  const priceOk = qx.actor.role !== "production";
  // 원재료 입력가(raw_price)는 대표만 — 영업·생산 DB 역할은 이 열을 읽을 수 없다
  const rfqCols = costOk(qx.actor.role) ? "r.*" : "r.id, r.company_id, r.case_no, r.customer_id, r.channel, r.status, r.site_name, r.ship_to, r.requested_date, r.target_price, r.include_delivery, r.note, r.decline_reason, r.submitted_by, r.client_key, r.source_order_id, r.source_rfq_id, r.offered_fix, r.assignee_member_id, r.reply_due_at, r.data_class, r.version, r.created_at, r.updated_at";
  const rfq = (await qx.tx.query<Record<string, unknown>>(`select ${rfqCols}, c.name as customer_name, c.segment, c.grade, m.name as submitted_by_name, ma.name as assignee_name from rfqs r join customers c on c.id = r.customer_id left join members m on m.id = r.submitted_by left join members ma on ma.id = r.assignee_member_id where r.id = $1`, [a.rfqId]))[0];
  if (!rfq) throw new AppError("NOT_FOUND", "견적 요청을 찾을 수 없습니다.");
  const lines = await qx.tx.query(`select * from rfq_lines where rfq_id = $1 and line_no < 1000 order by line_no`, [a.rfqId]);
  // 대안 사양으로 다시 온 요청이면 원래 요청에 붙인 도면도 함께 (다시 첨부하게 하지 않는다)
  const files = await qx.tx.query(`select id, name, mime, size, created_at, owner_id <> $1 as from_source from files where owner_type = 'RFQ' and owner_id = any($2) and deleted_at is null order by created_at`, [a.rfqId, [a.rfqId, rfq.source_rfq_id].filter(Boolean)]);
  const quotes = await qx.tx.query<Record<string, unknown>>(`select q.*, m1.name as created_by_name, m2.name as approved_by_name from quotes q left join members m1 on m1.id = q.created_by left join members m2 on m2.id = q.approved_by where q.rfq_id = $1 order by q.revision desc`, [a.rfqId]);
  const latest = quotes[0];
  const qlines = latest ? await qx.tx.query(`select * from quote_lines where quote_id = $1 order by line_no`, [latest.id]) : [];
  // 견적 판단 근거: 대표 = 원가 포함 전체 · 영업 = 서버가 원가를 뺀 결과(추천가·하한가·판정·등급·배치·일정) · 생산 = 없음
  let costing: Record<string, unknown> | null = null;
  if (latest && costOk(qx.actor.role)) {
    costing = (await qx.tx.query(`select engine_version, input_digest, factory_config_version, cost_params_version, input, result, verdict, est_cost, est_margin_rate, recommended_price, floor_price, override, created_at from quote_costings where quote_id = $1`, [latest.id]))[0] ?? null;
    const o = costing?.override as { adjusted?: number } | null | undefined;
    if (costing && o?.adjusted) costing = { ...costing, override: { ...o, marginRate: o.adjusted > 0 ? Math.round(((o.adjusted - Number(costing.est_cost)) / o.adjusted) * 10000) / 10000 : null } };
  } else if (latest && priceOk) {
    const base = (await qx.tx.query<{ engine_version: string; input_digest: string; factory_config_version: number; cost_params_version: number; verdict: string; recommended_price: number; floor_price: number; override: unknown; created_at: string }>(`select engine_version, input_digest, factory_config_version, cost_params_version, verdict, recommended_price, floor_price, override, created_at from quote_costings where quote_id = $1`, [latest.id]))[0];
    if (base) {
      const result = (await elevated(qx.tx, () => qx.tx.query<{ result: QuoteResult }>(`select result from quote_costings where quote_id = $1`, [latest.id])))[0]?.result;
      costing = { ...base, scope: "SALES", result: result ? toSalesView(result) : null };
    }
  }
  // 생산 순서를 바꿔 희망일을 맞출 때 다른 주문에 생기는 지체상금 (거래처 조건을 입력한 주문만)
  const moves = priceOk ? ((costing?.result as QuoteResult | null | undefined)?.schedule?.impacts ?? []) : [];
  const lateFeeMove = moves.length ? feeChange(moves, await feeTerms(qx.tx, moves.map((m) => m.id))) : null;
  const order = (await qx.tx.query(`select id, status, customer_stage, case_no, promised_date, planned_ship_date from orders where rfq_id = $1 and status <> 'CANCELLED'`, [a.rfqId]))[0] ?? null;
  const links = await rfqLinks(qx.tx, a.rfqId, (rfq.source_rfq_id as string | null) ?? null);
  const events = await caseEvents(qx, rfq.case_no as string);
  const status = rfq.status as RfqStatus;
  const routing = {
    assigneeId: (rfq.assignee_member_id as string | null) ?? null,
    assigneeName: (rfq.assignee_name as string | null) ?? null,
    replyDueAt: rfq.reply_due_at ? new Date(rfq.reply_due_at as string).toISOString() : null,
    dueState: dueState((rfq.reply_due_at as string | null) ?? null, qx.now, awaitingReply(status)),
    next: rfqNextAction(status, (latest?.status as QuoteStatus | undefined) ?? null, (costing as { verdict?: string } | null)?.verdict ?? null),
  };
  const staff = priceOk ? await qx.tx.query(`select id, name, role from members where role in ('ceo','office') and active order by role desc, name`) : [];
  const shipPassed = !!latest && !order && ["DRAFT", "APPROVED", "SENT", "ACCEPTED"].includes(latest.status as string) && shipDatePassed(latest.ship_date as string | null, qx.today);
  return { ...links, routing, staff, rfq: priceOk ? rfq : { ...rfq, target_price: null, raw_price: null }, lines, files, quotes: priceOk ? quotes : quotes.map((q) => ({ ...q, supply_amount: null, vat: null, total: null })), quoteLines: priceOk ? qlines : [], costing, lateFee: lateFeeMove, order, events, canPrice: priceOk, canCost: costOk(qx.actor.role), shipPassed, today: qx.today };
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

/** 내부 화면 공통: 재질·원판 코드 → 이름 (단가 없음) */
export const glassNamesQuery = query({ name: "glass.names", roles: ["ceo", "office", "production"], args: v.obj({}) }).run(async (qx) => {
  const names = await glassNames(qx.tx);
  const skus = await qx.tx.query<{ id: string; material_id: string; width_mm: number; height_mm: number }>(`select id, material_id, width_mm, height_mm from sheet_skus`);
  return { materials: Object.fromEntries(names), skus: Object.fromEntries(skus.map((s) => [s.id, `${names.get(s.material_id) ?? s.material_id} ${s.width_mm}×${s.height_mm}`])) };
});

export const customerList = query({ name: "customer.list", roles: ["ceo", "office"], args: v.obj({ q: v.opt(v.str({ max: 60 })) }) }).run(async (qx, a) => {
  const rows = await qx.tx.query<Record<string, unknown> & { id: string }>(
    `select c.id, c.code, c.name, c.segment, c.grade, c.status, c.region, c.phone, c.payment_terms_days, c.version,
       (select count(*)::int from rfqs r where r.customer_id = c.id) as rfqs,
       (select count(*)::int from quotes q where q.customer_id = c.id and q.sent_at is not null) as quotes_sent,
       (select count(*)::int from quotes q where q.customer_id = c.id and q.status = 'ORDERED') as quotes_won,
       (select count(*)::int from orders o where o.customer_id = c.id and o.status <> 'CANCELLED') as orders,
       (select coalesce(sum(o.supply_amount),0)::float from orders o where o.customer_id = c.id and o.status <> 'CANCELLED') as revenue,

       (select count(*)::int from quotes q where q.customer_id = c.id and q.status = 'SENT') as quotes_open,
       (select max(o.confirmed_at) from orders o where o.customer_id = c.id) as last_order_at,
       (select coalesce(sum(i.total - coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id and p.status = 'ACTIVE'),0)),0)::float from invoices i where i.customer_id = c.id and i.status in ('ISSUED','PARTIALLY_PAID')) as receivable
     from customers c where ($1::text is null or c.name ilike '%' || $1 || '%' or c.code ilike '%' || $1 || '%') order by c.name`,
    [a.q ?? null],
  );
  const signals = await reorderSignals(qx.tx, qx.today);
  // 거래처별 실제 마진(원가 정산)은 대표만
  const cost = costOk(qx.actor.role)
    ? new Map(
        (await qx.tx.query<{ customer_id: string; actual_cost: number; closed_revenue: number }>(`select o.customer_id, coalesce(sum(oc.actual_cost),0)::float as actual_cost, coalesce(sum(o.supply_amount),0)::float as closed_revenue from order_closeouts oc join orders o on o.id = oc.order_id group by o.customer_id`)).map((x) => [x.customer_id, x]),
      )
    : null;
  return rows.map((r) => ({ ...r, actual_cost: cost ? (cost.get(r.id)?.actual_cost ?? 0) : null, closed_revenue: cost ? (cost.get(r.id)?.closed_revenue ?? 0) : null, reorder: signals.find((s) => s.customerId === r.id) ?? null }));
});

export const customerDetail = query({ name: "customer.detail", roles: ["ceo", "office"], args: v.obj({ customerId: v.id("cus_") }) }).run(async (qx, a) => {
  const c = (await qx.tx.query(`select * from customers where id = $1`, [a.customerId]))[0];
  if (!c) throw new AppError("NOT_FOUND", "거래처를 찾을 수 없습니다.");
  const [rfqs, orders, activities, inquiries, accounts, invoices] = await Promise.all([
    qx.tx.query(`select r.id, r.case_no, r.status, r.site_name, r.created_at, lq.status as quote_status, lq.supply_amount, qc.verdict, ${marginGradeSql("lq.supply_amount", "qc")} as margin_grade from rfqs r left join lateral (select * from quotes q where q.rfq_id = r.id order by revision desc limit 1) lq on true left join quote_costings qc on qc.quote_id = lq.id where r.customer_id = $1 order by r.created_at desc limit 100`, [a.customerId]),
    qx.tx.query(`select o.id, o.case_no, o.status, o.customer_stage, o.supply_amount, o.promised_date, o.planned_ship_date, o.confirmed_at, ${marginGradeSql("o.supply_amount", "qc")} as margin_grade from orders o join quote_costings qc on qc.quote_id = o.quote_id where o.customer_id = $1 order by o.confirmed_at desc limit 100`, [a.customerId]),
    qx.tx.query(`select a.id, a.kind, a.summary, a.due_on, a.done_at, a.case_no, a.created_at, a.version, m.name as owner_name from crm_activities a left join members m on m.id = a.owner_member_id where a.customer_id = $1 order by (a.done_at is null) desc, a.created_at desc limit 100`, [a.customerId]),
    qx.tx.query(`select id, subject, status, case_no, created_at, updated_at from inquiries where customer_id = $1 order by (status = 'OPEN') desc, updated_at desc limit 50`, [a.customerId]),
    qx.tx.query(`select id, email, name, title, active, last_login_at, version, must_change_password from members where customer_id = $1 order by created_at`, [a.customerId]),
    qx.tx.query(`select i.id, i.invoice_no, i.issued_on, i.due_on, i.total, i.status, ${outstandingOf()} as outstanding from invoices i where i.customer_id = $1 order by (case when i.status in ('ISSUED','PARTIALLY_PAID') then 0 else 1 end), i.issued_on desc limit 50`, [a.customerId]),
  ]);
  // 합계·건수는 목록(최근 50~100건)이 아니라 전체 기록으로
  const totals = (
    await qx.tx.query<Record<string, number>>(
      `select (select count(*)::int from rfqs where customer_id = $1) as rfqs,
         (select count(*)::int from rfqs r where r.customer_id = $1 and exists (select 1 from quotes q where q.rfq_id = r.id and q.sent_at is not null)) as sent,
         (select count(*)::int from rfqs where customer_id = $1 and status = 'CONVERTED') as won,
         (select count(*)::int from orders where customer_id = $1) as orders,
         (select count(*)::int from orders where customer_id = $1 and status <> 'CANCELLED') as "activeOrders",
         (select coalesce(sum(supply_amount),0)::float from orders where customer_id = $1 and status <> 'CANCELLED') as revenue,
         (select count(*)::int from crm_activities where customer_id = $1) as activities,
         (select count(*)::int from crm_activities where customer_id = $1 and done_at is null) as "openActivities",
         (select count(*)::int from inquiries where customer_id = $1) as inquiries,
         (select count(*)::int from inquiries where customer_id = $1 and status = 'OPEN') as "openInquiries",
         (select count(*)::int from invoices where customer_id = $1) as invoices,
         (select coalesce(sum(${outstandingOf()}),0)::float from invoices i where i.customer_id = $1 and i.status in ('ISSUED','PARTIALLY_PAID')) as receivable`,
      [a.customerId],
    )
  )[0];
  const settled = costOk(qx.actor.role) ? (await qx.tx.query<{ n: number; revenue: number; cost: number }>(`select count(*)::int as n, coalesce(sum(o.supply_amount),0)::float as revenue, coalesce(sum(oc.actual_cost),0)::float as cost from orders o join order_closeouts oc on oc.order_id = o.id where o.customer_id = $1`, [a.customerId]))[0] : null;
  const reorder = (await reorderSignals(qx.tx, qx.today)).find((s) => s.customerId === a.customerId) ?? null;
  // 주문별 예상·실제 원가(마진)는 대표만
  let ordersOut = orders as Record<string, unknown>[];
  if (costOk(qx.actor.role)) {
    const m = new Map((await qx.tx.query<{ id: string; est_cost: number; est_margin_rate: number; actual_cost: number | null }>(`select o.id, qc.est_cost, qc.est_margin_rate, oc.actual_cost from orders o join quote_costings qc on qc.quote_id = o.quote_id left join order_closeouts oc on oc.order_id = o.id where o.customer_id = $1`, [a.customerId])).map((x) => [x.id, x]));
    ordersOut = ordersOut.map((o) => ({ ...o, est_cost: m.get(o.id as string)?.est_cost ?? null, est_margin_rate: m.get(o.id as string)?.est_margin_rate ?? null, actual_cost: m.get(o.id as string)?.actual_cost ?? null }));
  }
  return { customer: c, rfqs, orders: ordersOut, activities, inquiries, accounts, invoices, totals, settled, reorder, canCost: costOk(qx.actor.role), gradeLabels: MARGIN_GRADE_LABEL };
});

// 원가·수익성은 대표 전용 (원가 정산·보정·원가 설정 버전)
export const ACCURACY_DAYS = 180;

/**
 * 견적이 얼마나 맞았나 — 원가 설정 버전별 오차 + 어느 항목에서 벌어졌나 (대표 전용)
 * 비교할 수 있는 정산만 쓰고(원판·잔재 원가가 빠진 정산 제외), 뺀 건수를 함께 돌려준다. 데모·운영 기록을 섞지 않는다.
 */
async function costAccuracy(qx: Qx) {
  const cls = await sampleClass(qx.tx);
  const like = UNUSABLE_CLOSEOUT.map((u) => `%${u}%`);
  const bad = `exists (select 1 from jsonb_array_elements_text(coalesce(oc.actual->'missing','[]'::jsonb)) m where m like any($2::text[]))`;
  const from = `from order_closeouts oc join orders o on o.id = oc.order_id join quote_costings qc on qc.quote_id = o.quote_id where oc.data_class = $1`;
  const byVersion = await qx.tx.query<{ version: number; n: number; bias: number; abs: number }>(
    `select qc.cost_params_version as version, count(*)::int as n, avg(oc.actual_cost::float / greatest(1, oc.est_cost) - 1) as bias, avg(abs(oc.actual_cost::float / greatest(1, oc.est_cost) - 1)) as abs ${from} and not ${bad} and oc.computed_at > $3::timestamptz - interval '${ACCURACY_DAYS} days' group by 1 order by 1`,
    [cls, like, qx.now.toISOString()],
  );
  const versions = await qx.tx.query<{ version: number; source: string; costKey: string }>(`select version_no as version, source, md5((params - $1::text[])::text) as "costKey" from cost_params`, [[...COST_POLICY_KEYS]]);
  const sums = COST_PARTS.map((p) => {
    const of = (col: string) => (p.key === "material" ? `(oc.${col}->>'material')::float + (oc.${col}->>'remnantCredit')::float` : `(oc.${col}->>'${p.key}')::float`);
    return `coalesce(sum(${of("est")}),0)::float as e_${p.key}, coalesce(sum(${of("actual")}),0)::float as a_${p.key}`;
  }).join(", ");
  const part = (
    await qx.tx.query<Record<string, number>>(
      `select count(*) filter (where not ${bad})::int as n, count(*) filter (where ${bad})::int as excluded from order_closeouts oc where oc.data_class = $1 and oc.computed_at > $3::timestamptz - interval '${ACCURACY_DAYS} days'`,
      [cls, like, qx.now.toISOString()],
    )
  )[0];
  const s = (await qx.tx.query<Record<string, number>>(`select coalesce(sum(oc.est_cost),0)::float as est, ${sums} from order_closeouts oc where oc.data_class = $1 and oc.computed_at > $3::timestamptz - interval '${ACCURACY_DAYS} days' and not ${bad}`, [cls, like, qx.now.toISOString()]))[0];
  const acc: VersionAccuracy[] = byVersion.map((r) => ({ version: r.version, source: versions.find((v) => v.version === r.version)?.source ?? "", n: r.n, bias: Number(r.bias), abs: Number(r.abs) }));
  return {
    dataClass: cls,
    days: ACCURACY_DAYS,
    n: part.n,
    excluded: part.excluded,
    /** 항목별 (실제 − 예상): 한 건 평균 금액 · 예상 총원가 대비 비중 */
    parts: COST_PARTS.map((p) => ({ key: p.key, label: p.label, perOrder: part.n ? Math.round((s[`a_${p.key}`] - s[`e_${p.key}`]) / part.n) : 0, share: s.est ? (s[`a_${p.key}`] - s[`e_${p.key}`]) / s.est : 0 })),
    versions: acc,
    effect: calibrationEffect(versions, acc, CALIBRATION_MIN_N, cls === "LIVE"),
  };
}

export const profitOverview = query({ name: "profit.overview", roles: ["ceo"], args: v.obj({ ...PAGE_ARGS }) }).run(async (qx, a) => {
  const list = await closeoutRows(qx, a);
  // 요약·업종별은 목록에 보이는 주문이 아니라 전체 주문으로. 원판·잔재 원가가 빠진 정산은 '실제 원가'가 아니므로 아래 정확도와 같은 기준으로 뺀다
  const cls = await sampleClass(qx.tx);
  const like = UNUSABLE_CLOSEOUT.map((u) => `%${u}%`);
  const ok = `(oc.order_id is not null and not exists (select 1 from jsonb_array_elements_text(coalesce(oc.actual->'missing','[]'::jsonb)) m where m like any($1::text[])))`;
  const summary = (
    await qx.tx.query<{ closed: number; open: number; usable: number; revenue: number; est: number; actual: number; ratio: number | null }>(
      `select count(oc.order_id)::int as closed, count(*) filter (where oc.order_id is null)::int as open, count(*) filter (where ${ok})::int as usable,
         coalesce(sum(o.supply_amount) filter (where ${ok}),0)::float as revenue, coalesce(sum(qc.est_cost) filter (where ${ok}),0)::float as est, coalesce(sum(oc.actual_cost) filter (where ${ok}),0)::float as actual,
         avg(oc.actual_cost::float / greatest(1, qc.est_cost)) filter (where ${ok}) as ratio
       from orders o join quote_costings qc on qc.quote_id = o.quote_id left join order_closeouts oc on oc.order_id = o.id where o.status <> 'CANCELLED' and o.data_class = $2`,
      [like, cls],
    )
  )[0];
  const segments = await qx.tx.query<{ segment: string; revenue: number; cost: number }>(
    `select c.segment, coalesce(sum(o.supply_amount),0)::float as revenue, coalesce(sum(case when ${ok} then oc.actual_cost else qc.est_cost end),0)::float as cost
     from orders o join customers c on c.id = o.customer_id join quote_costings qc on qc.quote_id = o.quote_id left join order_closeouts oc on oc.order_id = o.id where o.status <> 'CANCELLED' and o.data_class = $2 group by c.segment order by min(o.confirmed_at)`,
    [like, cls],
  );
  const accuracy = await costAccuracy(qx);
  const proposals = await qx.tx.query(`select * from calibration_proposals order by created_at desc limit 20`);
  const costVersions = await qx.tx.query(`select version_no, source, base_source, active, note, created_at from cost_params order by version_no desc`);
  const configVersions = await qx.tx.query(`select version_no, status, active, note, created_at from factory_configs order by version_no desc`);
  return { orders: list.rows, total: list.total, summary: { ...summary, ratio: summary.ratio == null ? null : Number(summary.ratio) }, segments, accuracy, proposals, costVersions, configVersions, cost: await activeCost(qx.tx), config: await activeConfig(qx.tx) };
});
