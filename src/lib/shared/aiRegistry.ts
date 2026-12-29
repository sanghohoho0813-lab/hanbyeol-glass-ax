/**
 * AI 버튼 등록부 (v5.1 §4 · Q16) — 버튼·서버 처리·문서·시험이 같은 id로 연결된다
 *
 * 지금은 외부 AI(LLM) 호출이 없다: 이 시스템에 기록된 데이터를 규칙·집계·최적화 결과로 분석한다.
 * 화면에는 항상 실제 작동 방식("규칙 기반 분석 · AI 연동 예정")을 표시한다. 학습된 AI라고 말하지 않는다.
 * 나중에 LLM을 붙일 때도 같은 입력(권한으로 걸러진 데이터)·같은 출력 형식을 쓰고, 사용 승인·비용 한도를 먼저 정한다.
 */
import type { Role } from "./roles";

export type AiActionId = "AX_TODAY_BRIEFING" | "QUOTE_DECISION_ANALYSIS" | "PRODUCTION_MERGE_ANALYSIS" | "QUALITY_CAUSE_ANALYSIS" | "INQUIRY_REPLY_DRAFT" | "PORTAL_PRODUCT_FINDER";
export type AiMethod = "RULE" | "STATISTICAL" | "OPTIMIZATION" | "TEMPLATE";

export const AI_MODE_LABEL = "규칙 기반 분석 · AI 연동 예정";
export const AI_ENGINE_VERSION = "ai-rule-1";

export interface AiActionDef {
  id: AiActionId;
  surface: "AX" | "PORTAL";
  route: string;
  /** 버튼에 보이는 이름 */
  label: string;
  roles: Role[];
  /** 어떤 판단을 돕는가 */
  purpose: string;
  /** 무엇을 읽는가 (권한으로 걸러진 화면 데이터와 같은 범위) */
  input: string;
  method: AiMethod[];
  /** 결과에 들어가는 항목 */
  output: string[];
  /** 결과에서 바로 할 수 있는 일 */
  next: string;
  /** 이 역할에게 절대 보내지 않는 값 */
  never: string;
  /** 나중에 LLM을 붙일 지점과 조건 */
  future: string;
  /** 이 기능을 검증하는 시험 */
  tests: string[];
}

const INTERNAL: Role[] = ["ceo", "office", "production"];

export const AI_ACTIONS: Record<AiActionId, AiActionDef> = {
  AX_TODAY_BRIEFING: {
    id: "AX_TODAY_BRIEFING",
    surface: "AX",
    route: "/ax",
    label: "AI 오늘 업무 정리",
    roles: INTERNAL,
    purpose: "오늘 가장 먼저 처리할 일 1가지와 이유, 놓치면 안 되는 위험을 한 번에 본다",
    input: "오늘의 업무 화면과 같은 데이터 (처리 대기 수·접수함·납기 위험·확인 신호·코치 추천) — 생산 담당은 금액 제외",
    method: ["RULE", "STATISTICAL"],
    output: ["TOP1 할 일과 이유", "근거(숫자·출처)", "위험", "다음 행동(화면 이동)", "한계"],
    next: "추천 업무 화면으로 바로 이동",
    never: "생산 담당에게 판매가·원가·마진·미수금",
    future: "같은 근거로 문장 요약을 LLM에 맡길 수 있음 (근거 숫자는 서버 계산값 그대로)",
    tests: ["tests/integration/ai.test.ts"],
  },
  QUOTE_DECISION_ANALYSIS: {
    id: "QUOTE_DECISION_ANALYSIS",
    surface: "AX",
    route: "/ax/quotes/[rfqId]",
    label: "AI 견적 분석",
    roles: ["ceo", "office"],
    purpose: "이 견적을 받을지·어떤 가격과 출하일로 보낼지 판단을 돕는다",
    input: "견적 엔진 계산 결과(제조가능성·판정 사유·대안·통합 생산·출하 가능일) — 영업은 원가·마진율 없는 영업용 결과",
    method: ["RULE", "OPTIMIZATION"],
    output: ["권장 결정", "근거", "위험(하한가·희망일 초과·가설 조건)", "대안", "거래처 안내 문구 초안", "한계"],
    next: "승인·조정·제작 불가 회신 화면으로 · 안내 문구 복사",
    never: "영업(사무실)에게 원가·마진율·원판 단가",
    future: "거래처 안내 문구를 LLM이 다듬을 수 있음 (금액·날짜는 서버 값 고정)",
    tests: ["tests/integration/ai.test.ts"],
  },
  PRODUCTION_MERGE_ANALYSIS: {
    id: "PRODUCTION_MERGE_ANALYSIS",
    surface: "AX",
    route: "/ax/production",
    label: "AI 생산계획 분석",
    roles: ["ceo", "production"],
    purpose: "계획 전 주문을 어떤 순서·어떤 묶음으로 계획할지 정한다",
    input: "생산계획 화면 데이터 (계획 전 주문·재질·납기·지연 위험·강화로 대기)",
    method: ["RULE", "OPTIMIZATION"],
    output: ["먼저 계획할 묶음", "근거(재질·조각 수·납기)", "지연 위험", "다음 행동", "한계"],
    next: "생산계획 화면에서 해당 주문 선택 → 계획 수립",
    never: "판매가·마진",
    future: "실측 사이클 데이터가 쌓이면 통계 예측으로 확장",
    tests: ["tests/integration/ai.test.ts"],
  },
  QUALITY_CAUSE_ANALYSIS: {
    id: "QUALITY_CAUSE_ANALYSIS",
    surface: "AX",
    route: "/ax/quality",
    label: "AI 불량 원인 분석",
    roles: INTERNAL,
    purpose: "최근 불량이 어디서 많이 나는지와 먼저 볼 원인을 찾는다",
    input: "최근 90일 검사 기록(유형·원인·수량)·공정 중 불량·열린 재작업",
    method: ["STATISTICAL"],
    output: ["가장 많은 원인과 비중", "근거(건수·기간)", "열린 재작업", "다음 행동", "한계(표본 수)"],
    next: "품질 화면의 재작업·검사 대기로",
    never: "생산 담당에게 재작업 비용",
    future: "원인별 개선 조치 기록이 쌓이면 효과 비교",
    tests: ["tests/integration/ai.test.ts"],
  },
  INQUIRY_REPLY_DRAFT: {
    id: "INQUIRY_REPLY_DRAFT",
    surface: "AX",
    route: "/ax/customers?tab=inquiries",
    label: "AI 회신 초안",
    roles: ["ceo", "office"],
    purpose: "거래처 문의에 빠르게 답할 초안을 만든다 (보내기 전 사람이 확인)",
    input: "그 문의 내용·관련 주문의 거래처용 진행 단계·출하 예정일",
    method: ["TEMPLATE", "RULE"],
    output: ["회신 초안", "사용한 사실(주문 단계·날짜)", "확인할 점", "한계"],
    next: "회신 입력칸에 초안 넣기 (자동 전송 없음)",
    never: "원가·마진·내부 생산 전략·다른 거래처 정보",
    future: "문장 다듬기를 LLM에 맡길 수 있음 (사실 값은 서버 고정 · 전송은 사람)",
    tests: ["tests/integration/ai.test.ts"],
  },
  PORTAL_PRODUCT_FINDER: {
    id: "PORTAL_PRODUCT_FINDER",
    surface: "PORTAL",
    route: "/portal",
    label: "AI 품목 찾기",
    roles: ["customer"],
    purpose: "용도와 크기로 맞는 유리 품목과 가공 가능 여부를 먼저 확인한다",
    input: "거래처가 입력한 용도·크기 + 공개 가공 범위(두께·최대 크기)",
    method: ["RULE"],
    output: ["추천 품목", "이유", "크기 확인 결과", "다음 행동(그 품목으로 견적 요청)", "한계"],
    next: "추천 품목으로 견적 요청서 열기",
    never: "원가·단가·내부 생산 정보·다른 거래처 정보",
    future: "도면 첨부 해석은 별도 검증 후",
    tests: ["tests/integration/ai.test.ts"],
  },
};

/** 결과 형식 — 모든 AI 버튼이 같은 형식으로 돌려준다 */
/** 결과를 본 사람이 고른 것 (사용 지표) — 눌렀다는 사실만 기록하고, 업무가 끝났다는 뜻이 아니다 */
export type AiChoice = "NEXT" | "DRAFT_COPY" | "DRAFT_APPLY";

export interface AiResult {
  /** 이번 실행 번호 (사용 지표 연결용 · 고객 화면 미리보기에서는 없음) */
  runId?: string;
  actionId: AiActionId;
  modeLabel: string;
  method: AiMethod[];
  version: string;
  generatedAt: string;
  status: "OK" | "NO_DATA";
  dataClass: string;
  top: { title: string; reason: string } | null;
  reasons: { text: string; basis: string }[];
  risks: string[];
  missing: string[];
  actions: { label: string; route: string }[];
  draft?: { label: string; text: string };
  sources: string[];
  limits: string[];
}

/** 품목 찾기 용도 (거래처 입력) */
export const PRODUCT_USES = [
  { id: "RAILING", label: "난간" },
  { id: "SHOWER", label: "샤워부스·욕실" },
  { id: "DOOR", label: "출입문" },
  { id: "WINDOW", label: "창호" },
  { id: "FACADE", label: "커튼월·외장" },
  { id: "ROOF", label: "천장·지붕" },
  { id: "FURNITURE", label: "가구·인테리어" },
  { id: "SECURITY", label: "방범·방음" },
] as const;
export type ProductUse = (typeof PRODUCT_USES)[number]["id"];
