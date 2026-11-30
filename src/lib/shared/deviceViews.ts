/**
 * 화면 보기(PC · Mobile · PC+Mobile) 허용 범위 — v5.0: Live에서 시연 기능은 권한으로 제한
 * - 데모: 누구나 3가지 (시연용)
 * - 운영: 내부 직원은 PC·Mobile, PC+Mobile(나란히 미리보기)은 대표·사무실만 (거래처 화면·모바일 화면 확인 용도)
 * - 운영 거래처: 바꾸기 없음 (자기 기기 화면 그대로)
 * 설명(프레젠테이션)·시연 코스·데모 바는 데모 배포에서만 (운영에서는 열 수 없음).
 */
export type View = "pc" | "mobile" | "dual";

export function allowedViews(appMode: string, role: string | null | undefined): View[] {
  if (appMode === "demo") return ["pc", "mobile", "dual"];
  if (!role || role === "customer") return [];
  return role === "ceo" || role === "office" ? ["pc", "mobile", "dual"] : ["pc", "mobile"];
}

/** 저장된 보기 설정이 지금 허용되지 않으면 PC로 */
export function effectiveView(pref: View, allowed: View[]): View {
  return allowed.includes(pref) ? pref : "pc";
}

export function presentationAllowed(appMode: string): boolean {
  return appMode === "demo";
}
