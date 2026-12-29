/** 거래처별 실제 마진 (대표 전용) — 원가·수익성, 거래처 상세, 견적 상세가 같은 계산을 쓴다 */
import { COST_POLICY_KEYS } from "@/lib/engine/config";
import { COST_PARTS, UNUSABLE_CLOSEOUT } from "@/lib/engine/calibration";
import { quoteOutlook, topPart, type CustomerMargin, type MarginTotals, type QuoteOutlook } from "@/lib/engine/margin";
import type { Tx } from "../sql";
import { sampleClass } from "./evidence";

/** 정산 항목의 합계식 — 원판은 잔재 공제를 합쳐서 본다 */
export const partSum = (col: "est" | "actual", key: string) => (key === "material" ? `(oc.${col}->>'material')::float + (oc.${col}->>'remnantCredit')::float` : `(oc.${col}->>'${key}')::float`);

/** 원판·잔재 원가가 빠진 정산은 '실제 원가'가 아니다. $n 자리에 UNUSABLE_LIKE를 넣는다 */
export const UNUSABLE_LIKE = UNUSABLE_CLOSEOUT.map((u) => `%${u}%`);
export const unusableSql = (n: number) => `exists (select 1 from jsonb_array_elements_text(coalesce(oc.actual->'missing','[]'::jsonb)) m where m like any($${n}::text[]))`;

const OK = `(oc.order_id is not null and not ${unusableSql(1)})`;
const TOTALS = `count(*) filter (where ${OK})::int as n, count(*) filter (where oc.order_id is not null and not ${OK})::int as excluded,
  coalesce(sum(o.supply_amount) filter (where ${OK}),0)::float as revenue, coalesce(sum(qc.est_cost) filter (where ${OK}),0)::float as est, coalesce(sum(oc.actual_cost) filter (where ${OK}),0)::float as actual`;
const FROM = `from orders o join quote_costings qc on qc.quote_id = o.quote_id left join order_closeouts oc on oc.order_id = o.id`;

/** 거래처별 합계 (매출 큰 순). 모두 더하면 원가·수익성 상단 요약과 같다 */
export async function customerMargins(tx: Tx, cls: "DEMO" | "LIVE", customerId?: string): Promise<CustomerMargin[]> {
  const parts = COST_PARTS.map((p) => `coalesce(sum(${partSum("actual", p.key)} - (${partSum("est", p.key)})) filter (where ${OK}),0)::float as d_${p.key}`).join(", ");
  const rows = await tx.query<MarginTotals & { customerId: string; name: string; segment: string; open: number } & Record<string, unknown>>(
    `select c.id as "customerId", c.name, c.segment, count(*) filter (where oc.order_id is null)::int as open, ${TOTALS}, ${parts}
     ${FROM} join customers c on c.id = o.customer_id where o.status <> 'CANCELLED' and o.data_class = $2${customerId ? " and o.customer_id = $3" : ""} group by c.id, c.name, c.segment order by revenue desc, c.name`,
    customerId ? [UNUSABLE_LIKE, cls, customerId] : [UNUSABLE_LIKE, cls],
  );
  return rows.map((r) => ({
    customerId: r.customerId,
    name: r.name,
    segment: r.segment,
    open: r.open,
    n: r.n,
    excluded: r.excluded,
    revenue: r.revenue,
    est: r.est,
    actual: r.actual,
    top: topPart(Object.fromEntries(COST_PARTS.map((p) => [p.key, Number(r[`d_${p.key}`])])), r.actual - r.est),
  }));
}

export interface CustomerHistory {
  dataClass: "DEMO" | "LIVE";
  past: CustomerMargin | null;
  outlook: QuoteOutlook;
}

/** 견적 판단용: 이 거래처의 지난 정산 + 같은 만큼 벌어질 때의 마진 (이 견적 자신의 정산은 뺀다) */
export async function customerHistory(tx: Tx, customerId: string, quote: { rfqId: string; price: number; estCost: number; floorPrice: number | null; costVersion: number }): Promise<CustomerHistory> {
  const cls = await sampleClass(tx);
  const past = (await customerMargins(tx, cls, customerId))[0] ?? null;
  // 정책값(목표 마진·반올림)만 바뀐 설정은 같은 원가로 본다
  const same = (
    await tx.query<MarginTotals>(
      `with k as (select version_no, md5((params - $3::text[])::text) as key from cost_params)
       select ${TOTALS} ${FROM} where o.customer_id = $4 and o.rfq_id <> $5 and o.status <> 'CANCELLED' and o.data_class = $2
         and (select key from k where version_no = qc.cost_params_version) = (select key from k where version_no = $6)`,
      [UNUSABLE_LIKE, cls, [...COST_POLICY_KEYS], customerId, quote.rfqId, quote.costVersion],
    )
  )[0];
  return { dataClass: cls, past, outlook: quoteOutlook(past, same, quote) };
}
