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
  /** 비교 범위가 나뉘는 KPI: 같은 범위(재질·접수 경로)의 Baseline과만 비교한다 (섞인 전체 값으로 개선율을 내지 않음) */
  groupBy?: "material" | "channel";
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
    formula: "Σ 재단 완료 계획의 실제 소비 원판 원가 ÷ Σ 그 계획에서 자른 판유리 중 검사 합격 제품에 들어간 면적",
    numerator: "재단 완료(CUT) 계획의 원판 소비 이동(CONSUME) × LOT 단가 (재사용 잔재 0원)",
    denominator: "같은 계획에 포함된 주문 줄의 검사 합격 수량 × 제품 면적 × 그 재질의 판 수 (접합은 한 장에 여러 판)",
    source: "cut_plans · inventory_moves · sheet_lots · order_lines(passed)",
    period: "월 (재단 완료일 기준)",
    comparison: "같은 재질·두께 그룹끼리만",
    groupBy: "material",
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
    comparison: "전체 (거래처 업종별 비교는 업종을 기록한 뒤 — 지금은 업종 구분 없음)",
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
    groupBy: "channel",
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
    numerator: "마지막 출하일 ≤ 약속 출하일 (우리 사정으로 미룬 약속은 처음 약속일로, 거래처 요청으로 바꾼 약속은 새 날짜로 판정)",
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
  /** Baseline 대비 변화 (운영 데이터 · 같은 범위의 운영 Baseline · 표본 충분할 때만) */
  delta: number | null;
  /** 개선율을 말할 수 없는 이유 (delta가 null일 때) */
  deltaNote?: string;
  /** 숫자를 읽을 때 꼭 알아야 할 것 (예: 약속일을 바꾼 주문 수) */
  note?: string;
  breakdown?: { label: string; value: number; sample: number; baseline?: number | null; delta?: number | null }[];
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

/**
 * 개선율을 낼 수 있는가 — 하나라도 아니면 null과 이유
 * 운영(LIVE) 표본 · 운영 Baseline(데모 기준값은 비교 기준이 아님) · 같은 비교 범위 · 최소 표본
 */
export function deltaGate(o: { sampleClass: string; baselineClass: string | null; hasBaseline: boolean; sufficient: boolean; sample: number; minSample: number; grouped: boolean; scope?: string }): string | null {
  if (o.sampleClass !== "LIVE") return "데모 데이터 — 개선율 표시 안 함";
  if (!o.hasBaseline) return "Baseline 미기록 → 개선율 표시 안 함";
  if (o.baselineClass !== "LIVE") return "운영 Baseline이 아님 → 개선율 표시 안 함";
  if (o.grouped && (!o.scope || o.scope === "ALL")) return "같은 범위(재질·접수 경로)별 Baseline이 필요 → 전체 값으로는 비교하지 않음";
  if (!o.sufficient) return `표본 부족 (${o.sample}/${o.minSample})`;
  return null;
}

/**
 * KPI-1 분모: 이 계획에서 자른 판유리 중 검사 합격 제품에 들어간 면적(㎡)
 * - units: 이 계획에서 자른 완제품 장수 (cut_plan_items.pieces — 접합도 '장' 단위)
 * - totalUnits: 같은 줄·재질을 자른 모든 계획(원 계획 + 재제작)의 장수 → 합격분을 계획들에 한 번만 나눠 준다
 * - plies: 완제품 1장에 들어가는 이 재질의 판 수 (같은 재질 2장 접합 = 2)
 */
export function goodGlassM2(x: { units: number; totalUnits: number; passed: number; plies: number; unitM2: number }): number {
  if (x.units <= 0) return 0;
  return x.units * Math.min(1, Math.max(0, x.passed) / Math.max(1, x.totalUnits)) * Math.max(1, x.plies) * x.unitM2;
}
