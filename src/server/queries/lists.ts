/**
 * 긴 목록 공통 — 합계·건수는 전체 기록으로 서버가 계산하고, 목록은 나눠서(더 보기) 보낸다.
 * (최근 300건만으로 합계를 내면 거래가 쌓였을 때 오래된 미수·미청구가 빠진다)
 */
import { v } from "@/lib/shared/v";
import { AppError } from "@/lib/shared/errors";
import { choseong, isChoseong, likeOf, searchTokens } from "@/lib/shared/searchText";
import { daysBetween, shipDatePassed } from "@/lib/shared/quoteDates";
import { sameSpec } from "@/lib/engine/specFix";
import { query, type Qx } from "../kernel";
import { lineSpecOf, type RfqLineRow } from "../domain/common";
import type { OfferedFix } from "../domain/sales";
import { billedShipment, outstandingOf } from "../domain/billing";
import { costOk, marginGradeSql } from "./redact";

export interface Page {
  q?: string | null;
  limit: number;
  offset?: number;
}
export const PAGE_ARGS = { q: v.opt(v.str({ max: 60, label: "검색어" })), limit: v.dflt(v.int({ min: 1, max: 1000 }), 100) };
export const REPLY_WAIT = ["SUBMITTED", "IN_REVIEW", "CHANGE_REQUESTED"];

/** 검색어 → SQL 조건 (모든 단어 포함 · 거래처는 초성도). 첫 매개변수 번호부터 차례로 쓴다 */
async function textWhere(qx: Qx, q: string | null | undefined, cols: string[], customerCol: string, from: number): Promise<{ sql: string; params: unknown[] }> {
  if (!q?.trim()) return { sql: "true", params: [] };
  if (isChoseong(q)) {
    const key = q.replace(/\s+/g, "");
    const cs = await qx.tx.query<{ id: string; name: string }>(`select id, name from customers limit 5000`);
    return { sql: `${customerCol} = any($${from})`, params: [cs.filter((c) => choseong(c.name.replace(/\s+/g, "")).includes(key)).map((c) => c.id)] };
  }
  const hay = cols.map((c) => `coalesce(${c},'')`).join(" || ' ' || ");
  return { sql: `not exists (select 1 from unnest($${from}::text[]) t(p) where (${hay}) not ilike t.p)`, params: [searchTokens(q).map(likeOf)] };
}

const countOf = async (qx: Qx, sql: string, p: unknown[]) => Number((await qx.tx.query<{ n: number }>(sql, p))[0]?.n ?? 0);

// ── 견적·수주 ──────────────────────────────────────────────
/**
 * 대안을 받고 다시 보낸 요청으로 치는 것 (목록·건수·포털이 같은 규칙을 쓴다).
 * 잘못 보내 취소한 요청은 답이 아니지만, 견적까지 받고 거절한 것은 답이다 (거절도 요청 상태는 WITHDRAWN)
 */
const FOLLOWED = `(f.status <> 'WITHDRAWN' or exists (select 1 from quotes fq where fq.rfq_id = f.id and fq.status = 'REJECTED'))`;
export const followedSql = (sourceId: string) => `exists (select 1 from rfqs f where f.source_rfq_id = ${sourceId} and ${FOLLOWED})`;
/** 대안을 보낸 요청이 지금 어디까지 왔나 */
const OFFER_STATE = `case when r.status <> 'DECLINED' or r.offered_fix is null then null
  when exists (select 1 from rfqs f join orders fo on fo.rfq_id = f.id and fo.status <> 'CANCELLED' where f.source_rfq_id = r.id) then 'ORDERED'
  when ${followedSql("r.id")} then 'REREQUESTED'
  else 'WAITING' end`;
export const OFFER_DAYS = 90;

export async function rfqRows(qx: Qx, a: Page & { statuses?: string[] | null }) {
  const priceOk = qx.actor.role !== "production";
  const w = await textWhere(qx, a.q, ["r.case_no", "c.name", "r.site_name"], "r.customer_id", 4);
  const rows = await qx.tx.query<Record<string, unknown>>(
    `select r.id, r.case_no, r.status, r.channel, r.site_name, r.requested_date, r.created_at, r.updated_at, r.version, c.name as customer_name, c.id as customer_id,
       (select count(*)::int from rfq_lines l where l.rfq_id = r.id and l.line_no < 1000) as lines,
       (select coalesce(sum(l.qty),0)::int from rfq_lines l where l.rfq_id = r.id and l.line_no < 1000) as pieces,
       lq.id as quote_id, lq.status as quote_status, lq.revision, lq.supply_amount, lq.ship_date, lq.valid_until, lq.sent_at, qc.verdict, ${marginGradeSql("lq.supply_amount", "qc")} as margin_grade,
       o.id as order_id, o.status as order_status, ${OFFER_STATE} as offer_state
     from (select r.id, r.case_no, r.status, r.channel, r.site_name, r.requested_date, r.created_at, r.updated_at, r.version, r.customer_id, r.offered_fix from rfqs r join customers c on c.id = r.customer_id where ($1::text[] is null or r.status = any($1)) and ${w.sql} order by r.created_at desc, r.id desc limit $2 offset $3) r
     join customers c on c.id = r.customer_id
     left join lateral (select * from quotes q where q.rfq_id = r.id order by q.revision desc limit 1) lq on true
     left join quote_costings qc on qc.quote_id = lq.id
     left join orders o on o.rfq_id = r.id and o.status <> 'CANCELLED'
     order by r.created_at desc, r.id desc`,
    [a.statuses?.length ? a.statuses : null, a.limit, a.offset ?? 0, ...w.params],
  );
  // 발송했지만 출하 가능일이 이미 지난 견적 — 그대로는 발주할 수 없음 (새 출하일로 다시 보내야 함)
  for (const r of rows) {
    // 작성 중·승인된 견적도 포함 — 계산 후 오래 두어 출하일이 지난 초안은 승인·발송이 막힌다 (다시 계산 필요)
    r.ship_passed = !r.order_id && ["DRAFT", "APPROVED", "SENT", "ACCEPTED"].includes(r.quote_status as string) && shipDatePassed(r.ship_date as string | null, qx.today);
    // 발송한 견적의 유효기간 남은 날 (회신 확인 연락 우선순위) — 서버의 한국 날짜 기준
    r.valid_left = r.quote_status === "SENT" && r.valid_until ? daysBetween(qx.today, r.valid_until as string) : null;
  }
  // 마진율(원가 필요)은 대표만 — 서버 계산으로 덧붙인다. 영업은 판매가 기준 '마진 등급'만
  if (costOk(qx.actor.role)) {
    const ids = rows.map((r) => r.quote_id).filter(Boolean) as string[];
    const m = new Map((await qx.tx.query<{ quote_id: string; est_margin_rate: number }>(`select quote_id, est_margin_rate from quote_costings where quote_id = any($1)`, [ids])).map((x) => [x.quote_id, x.est_margin_rate]));
    return rows.map((r) => ({ ...r, est_margin_rate: m.get(r.quote_id as string) ?? null }));
  }
  return rows.map((r) => (priceOk ? r : { ...r, supply_amount: null, margin_grade: null }));
}

/** 제작 불가 → 대안 → 다시 요청 → 발주 (요청 하나를 한 번만 센다 · 최근 90일 접수분). 대안 덕분에 팔렸다는 뜻이 아니라 이어진 건수다 */
async function offerFlow(qx: Qx) {
  const rows = await qx.tx.query<{ state: "WAITING" | "REREQUESTED" | "ORDERED" | null; n: number }>(
    `select ${OFFER_STATE} as state, count(*)::int as n from rfqs r
      where r.status = 'DECLINED' and r.created_at > $1::timestamptz - interval '${OFFER_DAYS} days'
        and (r.offered_fix is not null or (select qc.verdict from quotes q join quote_costings qc on qc.quote_id = q.id where q.rfq_id = r.id order by q.revision desc limit 1) = 'BLOCKED')
      group by 1`,
    [qx.now.toISOString()],
  );
  const n = (...s: (string | null)[]) => rows.filter((x) => s.includes(x.state)).reduce((t, x) => t + x.n, 0);
  return { days: OFFER_DAYS, blocked: n(null, "WAITING", "REREQUESTED", "ORDERED"), offered: n("WAITING", "REREQUESTED", "ORDERED"), rerequested: n("REREQUESTED", "ORDERED"), ordered: n("ORDERED"), waiting: n("WAITING") };
}

export const RFQ_TABS = { open: REPLY_WAIT, QUOTED: ["QUOTED"], CONVERTED: ["CONVERTED"], closed: ["DECLINED", "WITHDRAWN", "EXPIRED"], all: null } as const;

/** 견적·수주 목록 한 쪽: 탭별 건수는 전체(검색어 반영) 기준 */
export const rfqPage = query({ name: "rfq.page", roles: ["ceo", "office", "production"], args: v.obj({ tab: v.dflt(v.oneOf(["open", "QUOTED", "CONVERTED", "closed", "all"] as const), "open"), ...PAGE_ARGS }) }).run(async (qx, a) => {
  const w = await textWhere(qx, a.q, ["r.case_no", "c.name", "r.site_name"], "r.customer_id", 1);
  const by = await qx.tx.query<{ status: string; n: number }>(`select r.status, count(*)::int as n from rfqs r join customers c on c.id = r.customer_id where ${w.sql} group by r.status`, w.params);
  const counts = Object.fromEntries(Object.entries(RFQ_TABS).map(([k, m]) => [k, by.filter((x) => !m || (m as readonly string[]).includes(x.status)).reduce((s, x) => s + x.n, 0)])) as Record<keyof typeof RFQ_TABS, number>;
  return { rows: await rfqRows(qx, { statuses: RFQ_TABS[a.tab] as unknown as string[] | null, q: a.q, limit: a.limit }), counts, total: counts[a.tab], limit: a.limit, offers: a.tab === "closed" && !a.q?.trim() ? await offerFlow(qx) : null };
});

// ── 출하 · 청구 · 입금 ─────────────────────────────────────
type Part<T> = { rows: T[]; total: number };

/** 출하: 아직 할 일이 남은 것(예정·운송 중)부터, 그다음 최근 순 */
export async function shipmentRows(qx: Qx, a: Page, only?: "UNBILLED"): Promise<Part<Record<string, unknown>>> {
  const priceOk = qx.actor.role !== "production";
  const w = await textWhere(qx, a.q, ["s.shipment_no", "o.case_no", "c.name", "s.vehicle"], "s.customer_id", 1);
  const base = `from shipments s join orders o on o.id = s.order_id join customers c on c.id = s.customer_id where ${w.sql}${only ? ` and s.status in ('DISPATCHED','DELIVERED') and not ${billedShipment()}` : ""}`;
  const order = only ? "s.dispatched_at, s.id" : "(case when s.status in ('PLANNED','DISPATCHED') then 0 else 1 end), s.created_at desc, s.id desc";
  const n = w.params.length;
  const rows = await qx.tx.query<Record<string, unknown>>(
    `select s.id, s.shipment_no, s.status, s.planned_date, s.dispatched_at, s.delivered_at, s.lines, s.vehicle, s.driver, ${priceOk ? "s.delivery_cost," : ""} s.version, o.case_no, o.id as order_id, c.name as customer_name, ${only ? "false" : billedShipment()} as invoiced ${base} order by ${order} limit $${n + 1} offset $${n + 2}`,
    [...w.params, a.limit, a.offset ?? 0],
  );
  return { rows, total: await countOf(qx, `select count(*)::int as n ${base}`, w.params) };
}

/** 청구서: 미수(기한이 빠른 것)부터, 그다음 최근 발행 순 */
export async function invoiceRows(qx: Qx, a: Page): Promise<Part<Record<string, unknown>>> {
  const w = await textWhere(qx, a.q, ["i.invoice_no", "o.case_no", "c.name"], "i.customer_id", 1);
  const base = `from invoices i join orders o on o.id = i.order_id join customers c on c.id = i.customer_id where ${w.sql}`;
  const n = w.params.length;
  const rows = await qx.tx.query<Record<string, unknown>>(
    `select i.*, o.case_no, c.name as customer_name, ${outstandingOf()} as outstanding ${base}
      order by (case when i.status in ('ISSUED','PARTIALLY_PAID') then 0 else 1 end), (case when i.status in ('ISSUED','PARTIALLY_PAID') then i.due_on end), i.issued_on desc, i.id desc limit $${n + 1} offset $${n + 2}`,
    [...w.params, a.limit, a.offset ?? 0],
  );
  return { rows, total: await countOf(qx, `select count(*)::int as n ${base}`, w.params) };
}

export async function paymentRows(qx: Qx, a: Page): Promise<Part<Record<string, unknown>>> {
  const w = await textWhere(qx, a.q, ["i.invoice_no", "o.case_no", "c.name", "p.note"], "p.customer_id", 1);
  const base = `from payments p join invoices i on i.id = p.invoice_id join orders o on o.id = i.order_id join customers c on c.id = p.customer_id where ${w.sql}`;
  const n = w.params.length;
  const rows = await qx.tx.query<Record<string, unknown>>(`select p.*, i.invoice_no, c.name as customer_name ${base} order by p.paid_on desc, p.id desc limit $${n + 1} offset $${n + 2}`, [...w.params, a.limit, a.offset ?? 0]);
  return { rows, total: await countOf(qx, `select count(*)::int as n ${base}`, w.params) };
}

// ── 원가 정산 (대표 전용) ──────────────────────────────────
export async function closeoutRows(qx: Qx, a: Page): Promise<Part<Record<string, unknown>>> {
  const w = await textWhere(qx, a.q, ["o.case_no", "c.name"], "o.customer_id", 1);
  const base = `from orders o join customers c on c.id = o.customer_id join quotes q on q.id = o.quote_id join quote_costings qc on qc.quote_id = o.quote_id left join order_closeouts oc on oc.order_id = o.id where o.status <> 'CANCELLED' and ${w.sql}`;
  const n = w.params.length;
  const rows = await qx.tx.query<Record<string, unknown>>(
    `select o.id, o.case_no, o.status, o.supply_amount, o.confirmed_at, o.data_class, c.name as customer_name, c.segment, qc.est_cost, qc.est_margin_rate, qc.verdict, q.basis, oc.actual_cost, jsonb_array_length(coalesce(oc.actual->'missing','[]'::jsonb)) as missing ${base} order by o.confirmed_at desc, o.id desc limit $${n + 1} offset $${n + 2}`,
    [...w.params, a.limit, a.offset ?? 0],
  );
  return { rows, total: await countOf(qx, `select count(*)::int as n ${base}`, w.params) };
}

// ── 내보내기 (CSV) — 화면에 보이는 만큼이 아니라 전부 ─────────
const EXPORT_PAGE = 1000;
const EXPORTS = {
  quotes: { roles: ["ceo", "office", "production"], rows: async (qx: Qx, p: Page): Promise<Part<Record<string, unknown>>> => ({ rows: await rfqRows(qx, p), total: await countOf(qx, `select count(*)::int as n from rfqs`, []) }) },
  invoices: { roles: ["ceo", "office"], rows: invoiceRows },
  payments: { roles: ["ceo", "office"], rows: paymentRows },
  closeouts: { roles: ["ceo"], rows: closeoutRows },
} as const;

/** 목록 전체를 나눠 받는다 (한 번에 1,000건). 권한·숨김은 화면 목록과 같은 함수가 처리한다 */
export const exportRows = query({ name: "export.rows", roles: ["ceo", "office", "production"], args: v.obj({ kind: v.oneOf(["quotes", "invoices", "payments", "closeouts"] as const), offset: v.dflt(v.int({ min: 0, max: 1_000_000 }), 0) }) }).run(async (qx, a) => {
  const def = EXPORTS[a.kind];
  if (!(def.roles as readonly string[]).includes(qx.actor.role)) throw new AppError("FORBIDDEN", "이 자료를 내보낼 권한이 없습니다.");
  const r = await def.rows(qx, { limit: EXPORT_PAGE, offset: a.offset });
  const next = a.offset + r.rows.length;
  return { rows: r.rows, total: r.total, next: r.rows.length && next < r.total ? next : null };
});

/** 제작 불가 회신 → 대안 사양으로 다시 온 요청의 앞뒤 연결 (거래처 역할이면 행 보안으로 자기 요청만) */
export async function rfqLinks(tx: Qx["tx"], rfqId: string, sourceId: string | null, lines: RfqLineRow[]) {
  type Link = { id: string; case_no: string; status: string };
  const followUp = (await tx.query<Link>(`select f.id, f.case_no, f.status from rfqs f where f.source_rfq_id = $1 and ${FOLLOWED} order by f.created_at desc, f.id desc limit 1`, [rfqId]))[0] ?? null;
  const src = sourceId ? ((await tx.query<Link & { offered_fix: OfferedFix | null }>(`select id, case_no, status, offered_fix from rfqs where id = $1`, [sourceId]))[0] ?? null) : null;
  // 받은 대안을 고쳐서 다시 보냈으면 '대안 사양 그대로'라고 하지 않는다
  const source = src ? { id: src.id, case_no: src.case_no, status: src.status, changed: !src.offered_fix || !sameSpec(lines.map((l) => lineSpecOf(l)), src.offered_fix.lines) } : null;
  return { followUp, source };
}

/** 이 요청의 첨부 + 앞선 요청(대안 사양의 출처)들의 첨부 — 몇 번을 다시 요청해도 처음 도면이 따라온다 */
export function rfqFiles(tx: Qx["tx"], rfqId: string) {
  return tx.query<{ id: string; name: string; mime: string; size: number; created_at: Date | string; from_source: boolean }>(
    `with recursive chain(id, source_rfq_id) as (select id, source_rfq_id from rfqs where id = $1 union select r.id, r.source_rfq_id from rfqs r join chain c on r.id = c.source_rfq_id)
     select f.id, f.name, f.mime, f.size, f.created_at, f.owner_id <> $1 as from_source from files f join chain c on c.id = f.owner_id where f.owner_type = 'RFQ' and f.deleted_at is null order by f.created_at`,
    [rfqId],
  );
}
