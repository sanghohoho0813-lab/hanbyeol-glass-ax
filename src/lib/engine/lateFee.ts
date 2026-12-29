/**
 * 지체상금(납기 지연 배상금) 추정 — 거래처와의 계약 조건을 입력한 주문만 금액으로 바꾼다.
 *
 * - 식: 주문 공급가 × 하루 지체상금률(%) × 약속일을 넘긴 날수(달력일)
 * - 조건을 입력하지 않은 거래처는 0원이 아니라 "모름"이다. 합계에 넣지 않고 몇 건인지 따로 알린다.
 * - 0%는 "지체상금 없음을 확인함"이다.
 * - 계약별 상한·면책일·일부 출하 공제는 넣지 않은 최대 추정이다. 실제 청구액은 계약서로 확인해야 한다.
 */
import { calendarDaysBetween } from "./calendar";

export const LATE_FEE_NOTE = "공급가 × 하루 지체상금률 × 늦은 날수(달력일). 상한·면책일·일부 출하는 빼지 않은 추정이라 계약서로 확인해야 합니다.";

export interface FeeTerm {
  id: string;
  /** 주문 공급가 (원) */
  amount: number;
  /** 하루 지체상금률 (%). null = 조건 미입력 */
  pctPerDay: number | null;
}

export const lateDaysOf = (due: string | null | undefined, ship: string) => (due && ship > due ? calendarDaysBetween(due, ship) : 0);

/** null = 조건 미입력이라 계산할 수 없음 */
export function lateFee(t: Pick<FeeTerm, "amount" | "pctPerDay">, days: number): number | null {
  if (t.pctPerDay === null || t.pctPerDay === undefined) return null;
  return Math.round((t.amount * t.pctPerDay * Math.max(0, days)) / 100);
}

export interface FeeMove {
  id: string;
  due?: string | null;
  before: string;
  after: string;
}

export interface FeeChange {
  /** 늘어나는 금액 합계 (조건을 입력한 주문만) */
  added: number;
  /** 줄어드는 금액 합계 */
  saved: number;
  /** 늦은 날수가 늘어나는데 조건을 몰라 금액에 넣지 못한 주문 수 */
  unknown: number;
  /** 늦은 날수가 달라지는 주문 (조건 미입력이면 diff = null) */
  rows: { id: string; lateBefore: number; lateAfter: number; diff: number | null }[];
}

/** 일정이 바뀔 때 지체상금이 얼마나 달라지는지 */
export function feeChange(moves: FeeMove[], terms: FeeTerm[]): FeeChange {
  const by = new Map(terms.map((t) => [t.id, t]));
  const out: FeeChange = { added: 0, saved: 0, unknown: 0, rows: [] };
  for (const m of moves) {
    const lateBefore = lateDaysOf(m.due, m.before);
    const lateAfter = lateDaysOf(m.due, m.after);
    if (lateBefore === lateAfter) continue;
    const t = by.get(m.id);
    const a = t ? lateFee(t, lateAfter) : null;
    const b = t ? lateFee(t, lateBefore) : null;
    const diff = a === null || b === null ? null : a - b;
    if (diff === null) {
      if (lateAfter > lateBefore) out.unknown++;
    } else if (diff > 0) out.added += diff;
    else out.saved += -diff;
    out.rows.push({ id: m.id, lateBefore, lateAfter, diff });
  }
  return out;
}
