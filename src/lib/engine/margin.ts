/**
 * 거래처별 실제 마진 — 예상(견적) ↔ 실제(정산) (통계 집계 · 학습형 아님 · 대표 전용)
 *
 * 견적 가격을 자동으로 바꾸지 않는다. 지난 정산이 말해 주는 것만 보여주고, 말할 수 없으면 이유를 말한다.
 */
import { COST_PARTS } from "./calibration";

/** 거래처 하나의 흐름이라고 말하려면 필요한 정산 수 (원가 보정과 같은 기준) */
export const MARGIN_MIN_N = 5;

export interface MarginTotals {
  /** 비교할 수 있는 정산 수 */
  n: number;
  /** 원판·잔재 원가가 빠져 비교에서 뺀 정산 수 */
  excluded: number;
  revenue: number;
  est: number;
  actual: number;
}

export interface CustomerMargin extends MarginTotals {
  customerId: string;
  name: string;
  segment: string;
  /** 아직 정산 전인 주문 수 */
  open: number;
  /** 차이를 가장 크게 만든 항목 (주문 전체 합계 · 원) — 차이가 없으면 null */
  top: { label: string; diff: number } | null;
}

export const rateOf = (revenue: number, cost: number) => (revenue > 0 ? (revenue - cost) / revenue : null);

/** 전체 차이와 같은 방향으로 가장 크게 벌어진 항목 하나 (반대 방향 항목을 원인이라고 하지 않는다) */
export function topPart(diffs: Record<string, number>, total: number): { label: string; diff: number } | null {
  const sign = Math.sign(total);
  if (!sign) return null;
  let best: { label: string; diff: number } | null = null;
  for (const p of COST_PARTS) {
    const d = Math.round(diffs[p.key] ?? 0);
    if (Math.sign(d) === sign && Math.abs(d) > Math.abs(best?.diff ?? 0)) best = { label: p.label, diff: d };
  }
  return best;
}

export type QuoteOutlook =
  /** 이 거래처의 정산이 없다 */
  | { state: "NONE" }
  /** 정산이 적어 흐름이라고 할 수 없다 */
  | { state: "SHORT"; minN: number }
  /** 이 견적의 주문이 이미 정산됐다 — 짐작하지 않고 실제 마진을 말한다 (원가 기록이 빠졌으면 null) */
  | { state: "SETTLED"; margin: number | null }
  /** 원가 설정·원판 단가가 이번 견적과 달라, 지난 차이를 그대로 대 볼 수 없다 */
  | { state: "COST_CHANGED"; same: number; minN: number }
  /** 지난 정산과 같은 만큼 벌어질 때의 마진 (참고값) */
  | { state: "OK"; same: number; ratio: number; margin: number; floorMargin: number | null; below: boolean };

/**
 * 이번 견적이 지난 정산과 같은 만큼 벌어진다면 마진이 얼마인가.
 * 지금 견적과 같은 원가 설정·원판 단가로 계산했던 정산만 쓴다 — 설정이나 단가를 고친 뒤에도 옛 오차를 또 더하면 두 번 반영된다.
 */
export function quoteOutlook(past: MarginTotals | null, same: MarginTotals, quote: { price: number; estCost: number; floorPrice: number | null }): QuoteOutlook {
  if (!past?.n) return { state: "NONE" };
  if (past.n < MARGIN_MIN_N) return { state: "SHORT", minN: MARGIN_MIN_N };
  if (same.n < MARGIN_MIN_N || same.est <= 0) return { state: "COST_CHANGED", same: same.n, minN: MARGIN_MIN_N };
  const ratio = same.actual / same.est;
  const margin = rateOf(quote.price, quote.estCost * ratio) ?? 0;
  const floorMargin = quote.floorPrice ? rateOf(quote.floorPrice, quote.estCost) : null;
  return { state: "OK", same: same.n, ratio, margin, floorMargin, below: floorMargin !== null && margin < floorMargin };
}
