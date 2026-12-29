/** 화면 표시용 상태 이름 · 색 (서버 상태값과 1:1 — 상태값을 바꾸면 여기도 바꾼다) */
import { VERDICT_NAME } from "@/lib/shared/verdict";
import type { Tone } from "@/components/ui/ui";
export { ORDER_STATUS_LABEL, CUSTOMER_STAGE_LABEL } from "@/lib/engine/progress";
export { PRODUCT_LABEL, PROCESS_LABEL, EDGE_LABEL, INTERLAYER_LABEL } from "@/lib/engine/config";

type L = Record<string, [string, Tone]>;

export const RFQ_STATUS: L = {
  SUBMITTED: ["접수", "info"],
  IN_REVIEW: ["검토 중", "warn"],
  QUOTED: ["견적 발송", "theme"],
  CHANGE_REQUESTED: ["변경 요청", "warn"],
  CONVERTED: ["발주 전환", "ok"],
  DECLINED: ["회신 불가", "bad"],
  WITHDRAWN: ["철회", "neutral"],
  EXPIRED: ["만료", "neutral"],
};

export const QUOTE_STATUS: L = {
  DRAFT: ["작성 중", "warn"],
  APPROVED: ["승인됨", "info"],
  SENT: ["발송됨", "theme"],
  ACCEPTED: ["수락", "ok"],
  ORDERED: ["발주 확정", "ok"],
  CHANGE_REQUESTED: ["변경 요청", "warn"],
  REJECTED: ["거절", "bad"],
  EXPIRED: ["만료", "neutral"],
  SUPERSEDED: ["새 견적으로 대체", "neutral"],
  VOID: ["무효", "neutral"],
};

export const ORDER_TONE: Record<string, Tone> = {
  CONFIRMED: "info",
  SCHEDULED: "theme",
  IN_PRODUCTION: "warn",
  READY_TO_SHIP: "ok",
  PARTIALLY_SHIPPED: "ok",
  SHIPPED: "ok",
  CLOSED: "neutral",
  ON_HOLD: "bad",
  CANCELLED: "neutral",
};

export const PLAN_STATUS: L = { PLANNED: ["계획", "info"], RELEASED: ["작업 지시", "warn"], CUT: ["재단 완료", "ok"], CANCELLED: ["취소", "neutral"] };
export const LOAD_STATUS: L = { PLANNED: ["대기", "info"], DONE: ["완료", "ok"], CANCELLED: ["취소", "neutral"] };
export const SHIP_STATUS: L = { PLANNED: ["출하 예정", "info"], DISPATCHED: ["출하(운송 중)", "warn"], DELIVERED: ["인수 완료", "ok"], CANCELLED: ["취소", "neutral"] };
export const INVOICE_STATUS: L = { ISSUED: ["청구", "info"], PARTIALLY_PAID: ["부분 입금", "warn"], PAID: ["입금 완료", "ok"], VOID: ["취소", "neutral"] };
export const REWORK_STATUS: L = { OPEN: ["대기", "bad"], IN_PROGRESS: ["진행 중", "warn"], DONE: ["완료", "ok"], CANCELLED: ["취소", "neutral"] };
export const VERDICT: L = { RECOMMEND: ["수주 권장", "ok"], CONDITIONAL: ["조건부", "warn"], REVIEW: ["검토 필요", "warn"], BLOCKED: ["제조 불가", "bad"] };
export const MISSION_STATUS: L = { SHOWN: ["제안", "info"], ADOPTED: ["진행 중", "theme"], VERIFIED: ["검증 완료", "ok"], EXPIRED: ["만료", "neutral"], DISMISSED: ["보류", "neutral"] };
export const PROOF_STATUS: L = { OPEN: ["결과 대기", "warn"], RESULT: ["결과 기록", "ok"], CANCELLED: ["취소", "neutral"] };

export const STAGE_LABEL: Record<string, string> = { CUT: "재단", DRILL: "타공", EDGE: "연마", TEMPER: "강화로", LAMINATE: "접합", INSPECT: "검사" };
export const CHANNEL_LABEL: Record<string, string> = { PORTAL: "포털", PHONE: "전화", EMAIL: "이메일", KAKAO: "카카오톡", VISIT: "방문", FAX: "팩스", PUBLIC: "홈페이지" };
export const DEFECT_TYPE: Record<string, string> = { BREAKAGE: "파손", SCRATCH: "스크래치", DISTORTION: "왜곡(평활도)", DIMENSION: "치수", EDGE: "가장자리", HOLE: "타공", BUBBLE: "기포", DELAMINATION: "접합 박리", COATING: "코팅", OTHER: "기타" };
export const DEFECT_CAUSE: Record<string, string> = { MATERIAL: "원판", CUTTING: "재단", PROCESSING: "가공", TEMPERING: "강화", LAMINATING: "접합", HANDLING: "취급·운반", ORDER_INFO: "주문 정보", UNKNOWN: "미확인" };
export const REWORK_DECISION: Record<string, string> = { REMAKE: "재제작", REPAIR: "수리", SCRAP: "폐기" };
export const CRM_KIND: Record<string, string> = { CALL: "전화", VISIT: "방문", EMAIL: "이메일", MEETING: "미팅", NOTE: "메모", FOLLOWUP: "후속 연락" };
export const PAY_METHOD: Record<string, string> = { TRANSFER: "계좌이체", BILL: "어음", CARD: "카드", CASH: "현금", OFFSET: "상계" };
export const EVENT_LABEL: Record<string, string> = {
  RFQ_SUBMITTED: "견적 요청 접수",
  RFQ_UPDATED: "견적 요청 수정",
  RFQ_WITHDRAWN: "견적 요청 철회",
  RFQ_DECLINED: "제작 불가 회신",
  QUOTE_COMPUTED: "견적 계산",
  QUOTE_ADJUSTED: "견적 수정",
  QUOTE_APPROVED: "견적 승인",
  QUOTE_SENT: "견적 발송",
  QUOTE_ACCEPTED: "견적 수락",
  QUOTE_CHANGE_REQUESTED: "견적 변경 요청",
  QUOTE_REJECTED: "견적 거절",
  QUOTE_EXPIRED: "견적 만료",
  ORDER_CONFIRMED: "발주 확정",
  ORDER_AMENDED: "발주 변경",
  PLAN_BUILT: "생산계획 수립",
  PLAN_RELEASED: "작업 지시",
  PLAN_CANCELLED: "생산계획 취소",
  CUT_DONE: "재단 완료",
  LOAD_DONE: "강화로 완료",
  RESULT_RECORDED: "공정 실적",
  RESULT_CORRECTED: "공정 실적 정정",
  INSPECTION_RECORDED: "품질 검사",
  INSPECTION_CORRECTED: "검사 정정",
  DEFECT_FOUND: "불량 발견",
  REWORK_UPDATED: "재작업 갱신",
  REWORK_CLOSED: "재작업 완료",
  PRIORITY_CHANGED: "우선순위 변경",
  DUE_CHANGED: "약속 출하일 변경",
  ORDER_LATE_RISK: "약속일 넘길 위험",
  SCHEDULE_RECOMPUTED: "일정 재계산",
  SHIPMENT_PLANNED: "출하 예정",
  SHIPMENT_DISPATCHED: "출하",
  SHIPMENT_DELIVERED: "인수 완료",
  SHIPMENT_CANCELLED: "출하 취소",
  INVOICE_ISSUED: "청구서 발행",
  INVOICE_VOIDED: "청구 취소",
  PAYMENT_RECORDED: "입금",
  PAYMENT_VOIDED: "입금 정정",
  ORDER_CLOSED: "원가 정산·종료",
  CLOSEOUT_RECOMPUTED: "원가 정산 재계산",
  ORDER_HELD: "주문 보류",
  ORDER_RESUMED: "보류 해제",
  ORDER_CANCELLED: "주문 취소",
  ORDER_RESTORED: "주문 복구",
  ORDER_CANCEL_REQUESTED: "거래처 취소 요청",
  INQUIRY_CREATED: "문의 등록",
  INQUIRY_ANSWERED: "문의 답변",
  CRM_ACTIVITY_LOGGED: "영업 활동",
  SHEET_RECEIVED: "원판 입고",
  SHEET_RECEIPT_CANCELLED: "원판 입고 취소",
  SHEET_ORDERED: "원판 발주",
  SHEET_ORDER_MOVED: "원판 입고 예정일 변경",
  SHEET_ORDER_CANCELLED: "원판 발주 취소",
  STOCK_ADJUSTED: "재고 조정",
  REMNANT_ADDED: "잔재 등록",
  REMNANT_SCRAPPED: "잔재 폐기",
  CUSTOMER_CREATED: "거래처 등록",
  CUSTOMER_UPDATED: "거래처 수정",
  CALIBRATION_PROPOSED: "원가 보정 제안",
  CALIBRATION_DECIDED: "원가 보정 결정",
  COST_PARAMS_CHANGED: "원가 설정 변경",
  FACTORY_CONFIG_CHANGED: "제조조건 변경",
  SETTINGS_UPDATED: "설정 변경",
  PILOT_UPDATED: "파일럿 조건 저장",
  MEMBER_CREATED: "사용자 추가",
  MEMBER_UPDATED: "사용자 수정",
  PASSWORD_RESET: "비밀번호 초기화",
  BASELINE_RECORDED: "도입 전 기준값 기록",
  SKU_UPDATED: "원판 규격 변경",
  REQUEST_ROUTED: "담당자 자동 배정",
  REQUEST_REASSIGNED: "담당자 변경",
  FILE_DELETED: "첨부 삭제",
  FILE_VISIBILITY_CHANGED: "첨부 공개 범위 변경",
  IMPROVEMENT_ADDED: "개선 조치 등록",
  IMPROVEMENT_DECIDED: "개선 조치 결정",
  IMPORT_COMMITTED: "자료 이관",
  IMPORT_REVERTED: "자료 이관 되돌리기",
};
/** 이벤트에 남은 배정 사유 코드 → 화면 문구 */
export const ROUTE_REASON: Record<string, string> = { NEW: "새 요청", CUSTOMER_FOLLOWUP: "거래처가 추가로 남김" };

/** 기록에 코드로 남은 판정 이름을 화면 문구로 (예전 기록 예: "판정 RECOMMEND" → "판정 수주 권장") */
export const plainVerdict = (t: string) => t.replace(/\b(RECOMMEND|CONDITIONAL|REVIEW|BLOCKED)\b/g, (k) => VERDICT_NAME[k] ?? k);

export function lab(map: L, k: string | null | undefined): [string, Tone] {
  return (k && map[k]) || [k ?? "—", "neutral"];
}

export const SEGMENT_LABEL: Record<string, string> = { WINDOW: "창호업체", CONSTRUCTION: "건설사", INTERIOR: "인테리어", INSTALLER: "유리 시공", DISTRIBUTOR: "유통", ETC: "기타" };
export const CUSTOMER_STATUS: Record<string, [string, Tone]> = { ACTIVE: ["거래 중", "ok"], PROSPECT: ["잠재", "info"], INACTIVE: ["중단", "neutral"] };
