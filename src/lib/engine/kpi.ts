/**
 * Money KPI 계약 (대시보드·리포트·AX Coach가 같은 정의를 쓴다)
 * 표본은 같은 데이터 분류만: 운영 배포는 LIVE, 데모 배포는 DEMO(데모 표시). 다른 분류는 제외하고 제외 건수를 함께 보여준다.
 * Baseline이 없으면 개선율을 계산하지 않는다 (null).
 */
export type KpiKey = "KPI1_SHEET_COST_PER_M2" | "KPI2_QUOTE_CONVERSION" | "KPI3_QUOTE_LEAD_HOURS" | "KPI3B_ON_TIME";

export interface KpiContract {
  key: KpiKey;
  area: "생산 경제성" | "매출 성장성" | "운영 효율성";
  name: string;
  unit: string;
  formula: string;
  numerator: string;
  denominator: string;
  source: string;
  period: string;
  comparison: string;
  minSample: number;
  owner: string;
  missing: string;
  better: "lower" | "higher";
}

export const KPI_CONTRACTS: KpiContract[] = [
  {
    key: "KPI1_SHEET_COST_PER_M2",
    area: "생산 경제성",
    name: "원판 사용원가 (양품 ㎡당)",
    unit: "원/㎡",
    formula: "Σ 재단 완료 계획의 실제 소비 원판 원가 ÷ Σ 그 계획 조각 중 검사 합격 제품 면적",
    numerator: "재단 완료(CUT) 계획의 원판 소비 이동(CONSUME) × LOT 단가 (재사용 잔재 0원)",
    denominator: "같은 계획에 포함된 주문 줄의 검사 합격 수량 × 제품 면적",
    source: "cut_plans · inventory_moves · sheet_lots · order_lines(passed)",
    period: "월 (재단 완료일 기준)",
    comparison: "같은 재질·두께 그룹끼리만",
    minSample: 10,
    owner: "생산 담당",
    missing: "검사 기록 없는 계획은 분모·분자 모두 제외하고 건수 표시",
    better: "lower",
  },
  {
    key: "KPI2_QUOTE_CONVERSION",
    area: "매출 성장성",
    name: "견적 수주 전환율",
    unit: "%",
    formula: "발주 확정 견적 수 ÷ 결정된 발송 견적 수",
    numerator: "기간 내 발송된 견적 중 발주 확정(ORDERED)",
    denominator: "기간 내 발송된 견적 중 결정됨(ORDERED·REJECTED·EXPIRED) — 같은 요청은 마지막 견적 1건",
    source: "quotes · orders",
    period: "월 (발송일 기준)",
    comparison: "같은 거래처 업종",
    minSample: 20,
    owner: "대표",
    missing: "아직 결정 안 된 발송 견적은 '판단 보류'로 분리",
    better: "higher",
  },
  {
    key: "KPI3_QUOTE_LEAD_HOURS",
    area: "운영 효율성",
    name: "견적 처리시간 (중앙값)",
    unit: "시간",
    formula: "중앙값(견적 발송 시각 − 견적 요청 접수 시각)",
    numerator: "—",
    denominator: "기간 내 발송된 견적 (같은 요청은 첫 발송 1건)",
    source: "rfqs · quotes",
    period: "주·월 (발송일 기준)",
    comparison: "같은 접수 경로(포털/전화)",
    minSample: 20,
    owner: "사무실 견적 담당",
    missing: "발송 시각 없는 견적 제외",
    better: "lower",
  },
  {
    key: "KPI3B_ON_TIME",
    area: "운영 효율성",
    name: "납기 준수율 (보조)",
    unit: "%",
    formula: "약속 출하일 이내 전량 출하된 주문 ÷ 전량 출하된 주문",
    numerator: "마지막 출하일 ≤ 약속 출하일",
    denominator: "기간 내 전량 출하(SHIPPED·CLOSED) 주문",
    source: "orders · shipments",
    period: "월 (마지막 출하일 기준)",
    comparison: "전체",
    minSample: 10,
    owner: "생산 담당",
    missing: "약속 출하일 없는 주문 제외",
    better: "higher",
  },
];

export interface KpiValue {
  key: KpiKey;
  value: number | null;
  sample: number;
  excluded: Record<string, number>;
  pending?: number;
  sufficient: boolean;
  baseline: { value: number; sampleN: number; period: string; method: string; dataClass: string } | null;
  /** Baseline 대비 변화 (Baseline 있고 표본 충분할 때만) */
  delta: number | null;
  breakdown?: { label: string; value: number; sample: number }[];
  dataClass: string;
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function deltaOf(c: KpiContract, value: number | null, baseline: number | null, sufficient: boolean): number | null {
  if (value === null || baseline === null || !sufficient || baseline === 0) return null;
  return (value - baseline) / baseline;
}
