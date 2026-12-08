/**
 * 12주 실증 계획 · 파일럿 조건 · 성과 요약(핵심 변화 3 / 다음 행동 3) — 순수 계산
 *
 * v5.0 §7: W1~2 Baseline·교육 → W3~4 소규모 실제 사용 → W5~8 반복·수정·표본 확보 → W9~12 비교·채택·경제 효과 평가.
 * 파일럿 담당자·업무·대상 수·제외 조건·중단 기준·측정 주기를 명시한다. 실제 실증은 구현으로 대체할 수 없다.
 * 기본값은 "수정 가능한 가설"이다 — 대표가 현장과 합의해 바꾸기 전에는 확정 계획이 아니다.
 */
import { KPI_CONTRACTS, type KpiValue } from "./kpi";
import { calendarDaysBetween } from "./calendar";

export interface PilotSettings {
  startDate: string | null;
  owner: string;
  scope: string;
  targetCount: number;
  exclusions: string;
  stopCriteria: string;
  cadence: string;
  /** 대표가 현장과 합의해 저장했는가 (false = 데모 기본값 · 가설) */
  agreed: boolean;
}

export const PILOT_DEFAULTS: PilotSettings = {
  startDate: null,
  owner: "",
  scope: "거래처 포털·전화로 들어온 강화·접합 견적 요청 → 견적 발송 → 수주분 생산계획·재단·검사·출하 기록",
  targetCount: 20,
  exclusions: "샘플·무상 제작 · 시공 포함 공사 건 · 이관 전 진행 중이던 주문 · 연습 모드 기록",
  stopCriteria: "출하·청구 오류 1건 발생 시 원인 확인 전까지 해당 업무 중단 · 2주 연속 기록 누락 50% 이상이면 범위 축소 후 재시작",
  cadence: "주 1회 (금요일) AX 담당자 점검 · 2주마다 대표 검토",
  agreed: false,
};

export function pilotOf(raw: unknown): PilotSettings {
  const r = raw && typeof raw === "object" ? (raw as Partial<PilotSettings>) : {};
  return {
    startDate: typeof r.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.startDate) ? r.startDate : null,
    owner: typeof r.owner === "string" ? r.owner : PILOT_DEFAULTS.owner,
    scope: typeof r.scope === "string" && r.scope ? r.scope : PILOT_DEFAULTS.scope,
    targetCount: typeof r.targetCount === "number" && r.targetCount > 0 ? r.targetCount : PILOT_DEFAULTS.targetCount,
    exclusions: typeof r.exclusions === "string" && r.exclusions ? r.exclusions : PILOT_DEFAULTS.exclusions,
    stopCriteria: typeof r.stopCriteria === "string" && r.stopCriteria ? r.stopCriteria : PILOT_DEFAULTS.stopCriteria,
    cadence: typeof r.cadence === "string" && r.cadence ? r.cadence : PILOT_DEFAULTS.cadence,
    agreed: r.agreed === true,
  };
}

/** 시작일 기준 몇 주째인가 (시작 전 0 · 시작일 없으면 null) */
export function pilotWeek(startDate: string | null, today: string): number | null {
  if (!startDate) return null;
  const d = calendarDaysBetween(startDate, today);
  if (d < 0) return 0;
  return Math.floor(d / 7) + 1;
}

export type PhaseKey = "W1_2" | "W3_4" | "W5_8" | "W9_12";
export interface PhaseDef {
  key: PhaseKey;
  label: string;
  weeks: [number, number];
  title: string;
  tasks: string[];
  /** 이 단계를 마쳤다고 볼 조건 (실증 준비 상태 항목) */
  exit: { key: string; label: string }[];
}

export const PHASES: PhaseDef[] = [
  {
    key: "W1_2",
    label: "W1~2",
    weeks: [1, 2],
    title: "Baseline 측정 · 교육",
    tasks: ["도입 전 견적 처리시간·수주 전환율을 장부·메일 기록으로 측정해 Baseline으로 남김", "최근 3개월 원판 매입·사용량 집계 (원판 사용원가 Baseline)", "제조조건·원가표 공장 확인 → 설정 새 버전 승인", "직원·거래처 담당자 사용 교육 (연습 모드에서 1~2회)"],
    exit: [
      { key: "BASELINE", label: "KPI Baseline 기록" },
      { key: "CONFIG", label: "제조조건 공장 확인" },
      { key: "COST", label: "원가 설정 실제 원가표 반영" },
      { key: "SKU_PRICE", label: "원판 매입 단가 확인" },
      { key: "OWNER", label: "AX 담당자 지정" },
    ],
  },
  {
    key: "W3_4",
    label: "W3~4",
    weeks: [3, 4],
    title: "소규모 실제 사용",
    tasks: ["파일럿 대상 업무만 시스템으로 처리 (견적 계산·발송, 생산계획, 재단·검사·출하 기록)", "연습 모드 끄고 운영(LIVE) 기록 시작", "막힌 곳·누락 기록을 주간 점검에서 확인"],
    exit: [
      { key: "LIVE_DATA", label: "운영(LIVE) 데이터로 기록 중" },
      { key: "INSPECTION", label: "출하 주문 검사 기록" },
      { key: "DELIVERY_COST", label: "실제 운송비 기록" },
    ],
  },
  {
    key: "W5_8",
    label: "W5~8",
    weeks: [5, 8],
    title: "반복 · 수정 · 표본 확보",
    tasks: ["KPI 최소 표본 확보 (결정 견적·재단 계획·출하 주문)", "현장 의견으로 화면·규칙 수정 (변경 기록 남김)", "AX 코치 추천의 채택·실행·결과 추적"],
    exit: [{ key: "SAMPLE", label: "KPI 최소 표본 확보" }],
  },
  {
    key: "W9_12",
    label: "W9~12",
    weeks: [9, 12],
    title: "비교 · 채택 · 경제 효과 평가",
    tasks: ["Baseline과 같은 정의·범위로 비교 (다른 범위끼리 비교 금지)", "예상-실제 원가 정산 표본으로 원가 보정 1회 검토", "계속 사용·범위 확대·중단 결정 · 외부 변화(설비·인력·가격) 기록"],
    exit: [{ key: "CLOSEOUT", label: "원가 정산 표본 확보" }],
  },
];

export interface PlanPhase extends PhaseDef {
  state: "DONE" | "CURRENT" | "UPCOMING" | "BEHIND";
  exitMet: boolean;
  exitStatus: { key: string; label: string; ok: boolean }[];
}

/**
 * 단계 상태: 이 단계와 앞 단계의 종료 조건이 모두 충족 = DONE · 지금 주차의 단계 = CURRENT ·
 * 지난 단계인데 조건 미충족 = BEHIND · 나머지 UPCOMING
 * 앞 단계가 끝나지 않았으면 뒤 단계 조건이 우연히 충족되어도(예: 데모 정산 표본) 완료로 보지 않는다 — 종료 조건 표시만 충족.
 * 시작일이 없으면 주차를 알 수 없으므로 조건 충족 여부만 본다.
 */
export function planOf(readiness: { key: string; ok: boolean }[], pilot: PilotSettings, today: string): { week: number | null; phases: PlanPhase[] } {
  const ok = (k: string) => readiness.find((r) => r.key === k)?.ok ?? false;
  const week = pilotWeek(pilot.startDate, today);
  let prevDone = true;
  const phases = PHASES.map((p) => {
    const exitStatus = p.exit.map((x) => ({ ...x, ok: ok(x.key) }));
    const exitMet = exitStatus.every((x) => x.ok);
    let state: PlanPhase["state"];
    const done = exitMet && prevDone;
    prevDone = done;
    if (done) state = "DONE";
    else if (week !== null && week >= p.weeks[0] && week <= p.weeks[1]) state = "CURRENT";
    else if (week !== null && week > p.weeks[1]) state = "BEHIND";
    else state = "UPCOMING";
    return { ...p, state, exitMet, exitStatus };
  });
  return { week, phases };
}

/** 숫자의 성격 — 실적 / 초기 측정 / 데모(가상) — 서로 다른 성격의 숫자를 섞지 않는다 */
export type ValueNature = "ACTUAL" | "EARLY" | "DEMO" | "NONE";
export const NATURE_LABEL: Record<ValueNature, string> = { ACTUAL: "실적 (운영 기록 · 표본 충족)", EARLY: "초기 측정 (표본 부족)", DEMO: "데모 (가상 데이터 · 성과 아님)", NONE: "값 없음" };

export function natureOf(k: Pick<KpiValue, "value" | "dataClass" | "sufficient">): ValueNature {
  if (k.value === null) return "NONE";
  if (k.dataClass !== "LIVE") return "DEMO";
  return k.sufficient ? "ACTUAL" : "EARLY";
}

export interface SummaryChange {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  delta: number | null;
  nature: ValueNature;
  /** 왜 개선율을 말할 수 없는가 (말할 수 있으면 빈 문자열) */
  why: string;
}

/**
 * 핵심 변화 최대 3개: Baseline·표본·운영 데이터가 모두 있는 KPI만 개선율을 갖는다.
 * 어느 것도 없으면 값만 (성격 표시와 함께) 보여주고, 개선율 자리는 이유로 채운다.
 */
export function summaryChanges(kpis: KpiValue[]): SummaryChange[] {
  const rows = kpis
    .filter((k) => !(k as KpiValue & { restricted?: boolean }).restricted)
    .map((k) => {
      const c = KPI_CONTRACTS.find((x) => x.key === k.key)!;
      const nature = natureOf(k);
      const why = k.value === null ? "측정된 값이 없습니다" : k.dataClass !== "LIVE" ? "데모 데이터 — 개선 효과로 쓸 수 없음" : !k.baseline ? "Baseline 미기록 → 개선율 표시 안 함" : !k.sufficient ? `표본 부족 (${k.sample}/${c.minSample})` : "";
      return { key: k.key, label: c.name, value: k.value, unit: c.unit, delta: why ? null : k.delta, nature, why };
    });
  // 개선율이 있는 것 먼저, 그다음 값이 있는 것
  return rows.sort((a, b) => Number(b.delta !== null) - Number(a.delta !== null) || Number(b.value !== null) - Number(a.value !== null)).slice(0, 3);
}

/** 준비 상태 항목 → 바로 할 일 (최대 3개, 계획 순서대로) */
const ACTION_OF: Record<string, { title: string; route: string }> = {
  OWNER: { title: "AX 담당자 지정", route: "/ax/settings" },
  CONFIG: { title: "제조조건을 공장과 확인하고 새 버전 승인", route: "/ax/settings" },
  COST: { title: "실제 원가표로 원가 설정 갱신", route: "/ax/settings" },
  SKU_PRICE: { title: "원판 규격별 매입 단가 확인 (설정 → 원판 규격)", route: "/ax/settings" },
  BASELINE: { title: "도입 전 Baseline 측정값 기록", route: "/ax/evidence?tab=setup" },
  LIVE_DATA: { title: "운영 배포는 별도 DB로 설치 (GO_LIVE.md · SETUP.md 3장)", route: "/ax/admin?tab=ops" },
  INSPECTION: { title: "출하 단계 주문의 검사 기록 채우기", route: "/ax/quality" },
  DELIVERY_COST: { title: "출하 건 실제 운송비 기록", route: "/ax/finance?tab=ship" },
  SAMPLE: { title: "KPI 표본이 모일 때까지 파일럿 업무를 계속 기록", route: "/ax/evidence?tab=basis" },
  CLOSEOUT: { title: "종료 주문 원가 정산 표본 모으기", route: "/ax/profit" },
};

export function nextActions(readiness: { key: string; ok: boolean; note: string }[]): { key: string; title: string; route: string; note: string }[] {
  const order = PHASES.flatMap((p) => p.exit.map((x) => x.key));
  return readiness
    .filter((r) => !r.ok && ACTION_OF[r.key])
    .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
    .slice(0, 3)
    .map((r) => ({ key: r.key, ...ACTION_OF[r.key], note: r.note }));
}

/** AX 코치 추천의 결과 판정 규칙 — 실행(검증) 뒤 어떤 업무 이벤트를 결과로 보는가 */
export type ResultStatus = "PENDING" | "SUCCESS" | "FAILURE" | "NO_RESULT" | "NOT_APPLICABLE";
export const RESULT_WINDOW_DAYS = 14;
export interface ResultRule {
  /** 결과 이벤트를 찾는 방법: 같은 사건번호(case) 또는 같은 대상 ID(target) */
  match: "case" | "target";
  success: string[];
  failure: string[];
  /** 납기 준수 판정이 필요한 결과 (전량 출하 이벤트) */
  onTime?: boolean;
  label: string;
  /** 결과 판정 기간 (일) — 없으면 RESULT_WINDOW_DAYS. 입금·출하처럼 시간이 걸리는 결과는 더 길게 */
  windowDays?: number;
}
export const RESULT_RULES: Record<string, ResultRule> = {
  QUOTE_PENDING: { match: "case", success: ["ORDER_CONFIRMED"], failure: ["QUOTE_REJECTED", "QUOTE_EXPIRED"], label: "수주 여부" },
  APPROVE_BELOW_FLOOR: { match: "case", success: ["ORDER_CONFIRMED"], failure: ["QUOTE_REJECTED", "QUOTE_EXPIRED"], label: "수주 여부" },
  QUOTE_FOLLOWUP: { match: "case", success: ["ORDER_CONFIRMED"], failure: ["QUOTE_REJECTED", "QUOTE_EXPIRED"], label: "수주 여부" },
  QUOTE_SHIP_PASSED: { match: "case", success: ["ORDER_CONFIRMED"], failure: ["QUOTE_REJECTED", "QUOTE_EXPIRED"], label: "수주 여부" },
  REORDER_DUE: { match: "target", success: ["RFQ_SUBMITTED"], failure: [], label: "재요청 접수" },
  // 미수 확인: 그 청구가 속한 사건의 입금만 (같은 거래처의 다른 사건 입금으로 성공 처리하지 않는다)
  OVERDUE: { match: "case", success: ["PAYMENT_RECORDED"], failure: [], label: "입금", windowDays: 30 },
  INVOICE_MISSING: { match: "case", success: ["PAYMENT_RECORDED"], failure: ["INVOICE_VOIDED"], label: "입금", windowDays: 60 },
  PLAN_NEEDED: { match: "case", success: [], failure: [], onTime: true, label: "약속일 안 전량 출하", windowDays: 45 },
  LATE_RISK: { match: "case", success: [], failure: [], onTime: true, label: "약속일 안 전량 출하", windowDays: 45 },
};

export function resultWindowOf(kind: string): number {
  return RESULT_RULES[kind]?.windowDays ?? RESULT_WINDOW_DAYS;
}
