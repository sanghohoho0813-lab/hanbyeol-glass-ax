/**
 * 통합 검색 — 사건번호·거래처·현장·발주번호·계획·강화로 적재·출하·청구 번호로 바로 찾기
 *
 * - 역할별로 서버가 결과 종류를 정한다: 생산 담당에게는 거래처 카드·청구서·문의를 돌려주지 않고, 금액은 어느 결과에도 넣지 않는다.
 * - 거래처(portal.search)는 거래처 DB 역할로 실행된다 → 자기 거래처의 기록만 (행 보안) · 열도 명시해서 고른다.
 * - 여러 단어는 모두 들어 있어야 한다. 띄어쓰기 차이("온새 인테리어"/"온새인테리어")는 무시한다.
 */
import { v } from "@/lib/shared/v";
import { choseong, isChoseong, likeOf, searchTokens } from "@/lib/shared/searchText";
import { CUSTOMER_STAGE_LABEL, INVOICE_STATUS, ORDER_STATUS_LABEL, PLAN_STATUS, RFQ_STATUS, SHIP_STATUS } from "@/lib/client/labels";
import { glassNames } from "../domain/common";
import { query, type Qx } from "../kernel";

export type HitKind = "case" | "order" | "customer" | "plan" | "load" | "shipment" | "invoice" | "inquiry";
export interface SearchHit {
  kind: HitKind;
  id: string;
  title: string;
  sub: string;
  status: string | null;
  href: string;
}

const LIMIT = 6;
/** 검색 대상 문자열: 값들을 이어 붙이고, 띄어쓰기를 뺀 것도 함께 */
const hay = (...cols: string[]) => {
  const s = `concat_ws(' ', ${cols.join(", ")})`;
  return `(${s} || ' ' || replace(${s}, ' ', ''))`;
};
/** 모든 단어가 들어 있는 행 ($1 = like 문자열 배열) */
const all = (h: string) => `not exists (select 1 from unnest($1::text[]) t(p) where ${h} not ilike t.p)`;
const lab = (m: Record<string, unknown>, k: string) => {
  const x = m[k] as string | [string, string] | undefined;
  return Array.isArray(x) ? x[0] : (x ?? k);
};
const join = (...p: (string | null | undefined | false)[]) => p.filter(Boolean).join(" · ");

/** 정확히 그 번호로 시작하거나 끝나는 결과를 먼저 ("0015" → …-0015) */
function rank(hits: SearchHit[], q: string): SearchHit[] {
  const t = q.trim().toLowerCase();
  const score = (h: SearchHit) => {
    const s = h.title.toLowerCase();
    return s === t ? 0 : s.split(" ")[0].endsWith(t) ? 1 : s.startsWith(t) ? 2 : 3;
  };
  return hits.map((h, i) => ({ h, i })).sort((a, b) => score(a.h) - score(b.h) || a.i - b.i).map((x) => x.h);
}

async function customerHits(qx: Qx, q: string, pats: string[]): Promise<SearchHit[]> {
  type C = { id: string; code: string; name: string; region: string; status: string };
  const row = (c: C): SearchHit => ({ kind: "customer", id: c.id, title: c.name, sub: join(c.code, c.region), status: c.status === "INACTIVE" ? "거래 중지" : null, href: `/ax/customers/${c.id}` });
  if (isChoseong(q)) {
    const key = q.replace(/\s+/g, "");
    const cs = await qx.tx.query<C>(`select id, code, name, region, status from customers order by name limit 5000`);
    return cs.filter((c) => choseong(c.name.replace(/\s+/g, "")).includes(key)).slice(0, LIMIT).map(row);
  }
  return (await qx.tx.query<C>(`select id, code, name, region, status from customers c where ${all(hay("c.name", "c.code", "c.region", "c.phone"))} order by (status = 'INACTIVE'), name limit ${LIMIT}`, [pats])).map(row);
}

export const axSearch = query({ name: "ax.search", roles: ["ceo", "office", "production"], args: v.obj({ q: v.str({ min: 2, max: 60, label: "검색어" }) }) }).run(async (qx, a) => {
  const biz = qx.actor.role !== "production";
  const pats = searchTokens(a.q).map(likeOf);
  const tx = qx.tx;
  if (isChoseong(a.q)) return { hits: biz ? await customerHits(qx, a.q, pats) : [], choseong: true };
  const customers = biz ? await customerHits(qx, a.q, pats) : [];
  const cases = await tx.query<{ id: string; case_no: string; site_name: string; status: string; customer: string }>(
    `select r.id, r.case_no, r.site_name, r.status, c.name as customer from rfqs r join customers c on c.id = r.customer_id
      where ${all(hay("r.case_no", "c.name", "r.site_name"))} order by r.created_at desc limit ${LIMIT}`,
    [pats],
  );
  const orders = await tx.query<{ id: string; case_no: string; po_no: string; site_name: string; status: string; customer: string }>(
    `select o.id, o.case_no, o.po_no, o.site_name, o.status, c.name as customer from orders o join customers c on c.id = o.customer_id
      where ${all(hay("o.case_no", "o.po_no", "c.name", "o.site_name"))} order by o.confirmed_at desc limit ${LIMIT}`,
    [pats],
  );
  const glass = await glassNames(tx);
  const plans = await tx.query<{ id: string; plan_no: string; material_id: string; status: string }>(`select p.id, p.plan_no, p.material_id, p.status from cut_plans p where ${all(hay("p.plan_no", "p.material_id"))} order by p.created_at desc limit ${LIMIT}`, [pats]);
  const loads = await tx.query<{ id: string; load_no: string; cut_plan_id: string | null; status: string; thickness_mm: number }>(`select f.id, f.load_no, f.cut_plan_id, f.status, f.thickness_mm from furnace_loads f where f.cut_plan_id is not null and ${all(hay("f.load_no"))} order by f.created_at desc limit ${LIMIT}`, [pats]);
  const ships = await tx.query<{ id: string; shipment_no: string; status: string; case_no: string; order_id: string; customer: string }>(
    `select s.id, s.shipment_no, s.status, o.case_no, o.id as order_id, c.name as customer from shipments s join orders o on o.id = s.order_id join customers c on c.id = o.customer_id
      where ${all(hay("s.shipment_no", "s.vehicle"))} order by s.created_at desc limit ${LIMIT}`,
    [pats],
  );
  const invoices = biz
    ? await tx.query<{ id: string; invoice_no: string; status: string; case_no: string; order_id: string; customer: string }>(
        `select i.id, i.invoice_no, i.status, o.case_no, o.id as order_id, c.name as customer from invoices i join orders o on o.id = i.order_id join customers c on c.id = o.customer_id where ${all(hay("i.invoice_no"))} order by i.issued_on desc limit ${LIMIT}`,
        [pats],
      )
    : [];
  const inquiries = biz
    ? await tx.query<{ id: string; subject: string; status: string; customer: string; customer_id: string }>(`select i.id, i.subject, i.status, c.name as customer, c.id as customer_id from inquiries i join customers c on c.id = i.customer_id where ${all(hay("i.subject", "c.name"))} order by i.updated_at desc limit ${LIMIT}`, [pats])
    : [];
  const hits: SearchHit[] = [
    ...customers,
    ...rank(orders.map((o): SearchHit => ({ kind: "order", id: o.id, title: o.case_no, sub: join(o.customer, o.site_name, o.po_no && `발주 ${o.po_no}`), status: lab(ORDER_STATUS_LABEL, o.status), href: `/ax/orders/${o.id}` })), a.q),
    ...rank(cases.map((r): SearchHit => ({ kind: "case", id: r.id, title: r.case_no, sub: join(r.customer, r.site_name), status: lab(RFQ_STATUS, r.status), href: `/ax/quotes/${r.id}` })), a.q),
    ...rank(plans.map((p): SearchHit => ({ kind: "plan", id: p.id, title: p.plan_no, sub: glass.get(p.material_id) ?? p.material_id, status: lab(PLAN_STATUS, p.status), href: `/ax/production/plans/${p.id}` })), a.q),
    ...rank(loads.map((l): SearchHit => ({ kind: "load", id: l.id, title: l.load_no, sub: `${l.thickness_mm}mm`, status: l.status === "DONE" ? "완료" : l.status === "CANCELLED" ? "취소" : "예정", href: `/ax/production/plans/${l.cut_plan_id}` })), a.q),
    ...rank(ships.map((s): SearchHit => ({ kind: "shipment", id: s.id, title: s.shipment_no, sub: join(s.customer, s.case_no), status: lab(SHIP_STATUS, s.status), href: `/ax/orders/${s.order_id}` })), a.q),
    ...rank(invoices.map((i): SearchHit => ({ kind: "invoice", id: i.id, title: i.invoice_no, sub: join(i.customer, i.case_no), status: lab(INVOICE_STATUS, i.status), href: `/ax/orders/${i.order_id}` })), a.q),
    ...inquiries.map((i): SearchHit => ({ kind: "inquiry", id: i.id, title: i.subject, sub: i.customer, status: i.status === "CLOSED" ? "완료" : "진행 중", href: `/ax/customers?tab=inquiries&i=${i.id}` })),
  ];
  return { hits, choseong: false };
});

export const portalSearch = query({ name: "portal.search", roles: ["customer"], args: v.obj({ q: v.str({ min: 2, max: 60, label: "검색어" }) }) }).run(async (qx, a) => {
  const pats = searchTokens(a.q).map(likeOf);
  const tx = qx.tx;
  const orders = await tx.query<{ id: string; case_no: string; po_no: string; site_name: string; customer_stage: string }>(`select o.id, o.case_no, o.po_no, o.site_name, o.customer_stage from orders o where ${all(hay("o.case_no", "o.po_no", "o.site_name"))} order by o.confirmed_at desc limit ${LIMIT}`, [pats]);
  const cases = await tx.query<{ id: string; case_no: string; site_name: string }>(`select r.id, r.case_no, r.site_name from rfqs r where ${all(hay("r.case_no", "r.site_name"))} and not exists (select 1 from orders o where o.rfq_id = r.id) order by r.created_at desc limit ${LIMIT}`, [pats]);
  const items = await tx.query<{ id: string; case_no: string; site_name: string; description: string }>(`select o.id, o.case_no, o.site_name, x.description from orders o join lateral (select l.description from order_lines l where l.order_id = o.id and ${all(hay("l.description"))} order by l.line_no limit 1) x on true order by o.confirmed_at desc limit ${LIMIT}`, [pats]);
  const ships = await tx.query<{ id: string; shipment_no: string; status: string; case_no: string; order_id: string }>(`select s.id, s.shipment_no, s.status, o.case_no, o.id as order_id from shipments s join orders o on o.id = s.order_id where s.status <> 'CANCELLED' and ${all(hay("s.shipment_no"))} order by s.planned_date desc limit ${LIMIT}`, [pats]);
  const invoices = await tx.query<{ id: string; invoice_no: string; status: string; case_no: string; order_id: string }>(`select i.id, i.invoice_no, i.status, o.case_no, o.id as order_id from invoices i join orders o on o.id = i.order_id where i.status <> 'VOID' and ${all(hay("i.invoice_no"))} order by i.issued_on desc limit ${LIMIT}`, [pats]);
  const seen = new Set(orders.map((o) => o.id));
  const hits: SearchHit[] = [
    ...rank(orders.map((o): SearchHit => ({ kind: "order", id: o.id, title: o.case_no, sub: join(o.site_name, o.po_no && `발주 ${o.po_no}`), status: lab(CUSTOMER_STAGE_LABEL, o.customer_stage), href: `/portal/orders/${o.id}` })), a.q),
    ...items.filter((x) => !seen.has(x.id)).map((o): SearchHit => ({ kind: "order", id: o.id, title: o.case_no, sub: join(o.site_name, o.description), status: null, href: `/portal/orders/${o.id}` })),
    ...rank(cases.map((r): SearchHit => ({ kind: "case", id: r.id, title: r.case_no, sub: r.site_name, status: null, href: `/portal/rfq/${r.id}` })), a.q),
    ...ships.map((s): SearchHit => ({ kind: "shipment", id: s.id, title: s.shipment_no, sub: s.case_no, status: lab(SHIP_STATUS, s.status), href: `/portal/orders/${s.order_id}` })),
    ...invoices.map((i): SearchHit => ({ kind: "invoice", id: i.id, title: i.invoice_no, sub: i.case_no, status: lab(INVOICE_STATUS, i.status), href: `/portal/orders/${i.order_id}` })),
  ];
  return { hits, choseong: false };
});
