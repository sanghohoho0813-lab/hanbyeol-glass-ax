export type Role = "ceo" | "office" | "production" | "customer";
export const INTERNAL_ROLES: Role[] = ["ceo", "office", "production"];
export const ROLE_LABEL: Record<Role, string> = { ceo: "대표자", office: "사무실 직원", production: "생산 담당자", customer: "외부 거래처" };
export type DataClass = "DEMO" | "TEST" | "PRACTICE" | "MIGRATED" | "LIVE";
export type EvidenceClass = "LIVE_VERIFIED" | "LIVE" | "DEMO" | "TEST" | "PRACTICE" | "MIGRATED" | "SIMULATION" | "REPLAY_TEST" | "CANCELLED" | "UNKNOWN";
export const EVIDENCE_LABEL: Record<EvidenceClass, string> = {
  LIVE_VERIFIED: "실측 검증",
  LIVE: "실측(결과 대기)",
  DEMO: "데모",
  TEST: "테스트",
  PRACTICE: "연습",
  MIGRATED: "이관 데이터",
  SIMULATION: "시뮬레이션",
  REPLAY_TEST: "업무 재현시험",
  CANCELLED: "취소",
  UNKNOWN: "미확인",
};
