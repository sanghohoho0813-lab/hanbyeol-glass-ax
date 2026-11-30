/**
 * 기기 보기(실제 기기에 맞게 · PC · 모바일 · PC+모바일) 허용 범위와 실제 표시 방식 — v5.2
 * - 데모: 누구나 4가지 (시연용)
 * - 운영: 내부 직원은 기기 맞춤·PC·모바일, PC+모바일(나란히 미리보기)은 대표·사무실만 (거래처 화면·모바일 화면 확인 용도)
 * - 운영 거래처: 바꾸기 없음 (자기 기기 화면 그대로) — PC와 휴대폰에서 똑같이 없음 (기기 간 동등)
 * 설명(프레젠테이션)·시연 코스·데모 바는 데모 배포에서만 (운영에서는 열 수 없음).
 *
 * 같은 선택이라도 지금 기기 폭에 따라 표시 방식이 다르다 (resolveRender):
 * | 선택         | 넓은 화면(1024px 이상)          | 좁은 화면(휴대폰·좁은 창)                     |
 * | 기기에 맞게  | 그대로 (PC 화면)                 | 그대로 (모바일 화면)                          |
 * | PC           | 그대로                           | PC 화면(1280px)을 화면에 맞춰 축소한 미리보기 |
 * | 모바일       | 390px 휴대폰 미리보기            | 그대로 (모바일 화면)                          |
 * | PC+모바일    | 나란히 (PC + 390px)              | PC / 모바일 탭으로 번갈아 비교                |
 */
export type View = "auto" | "pc" | "mobile" | "dual";
export type Render = "native" | "phone" | "dual" | "pcPreview" | "dualTabs";

export const VIEW_LABEL: Record<View, string> = { auto: "실제 기기에 맞게", pc: "PC", mobile: "모바일", dual: "PC+모바일" };

export function allowedViews(appMode: string, role: string | null | undefined): View[] {
  if (appMode === "demo") return ["auto", "pc", "mobile", "dual"];
  if (!role || role === "customer") return [];
  return role === "ceo" || role === "office" ? ["auto", "pc", "mobile", "dual"] : ["auto", "pc", "mobile"];
}

/** 저장된 보기 설정이 지금 허용되지 않으면 '실제 기기에 맞게' */
export function effectiveView(pref: View, allowed: View[]): View {
  return allowed.includes(pref) ? pref : "auto";
}

export function resolveRender(view: View, narrow: boolean): Render {
  if (view === "pc") return narrow ? "pcPreview" : "native";
  if (view === "mobile") return narrow ? "native" : "phone";
  if (view === "dual") return narrow ? "dualTabs" : "dual";
  return "native";
}

export function presentationAllowed(appMode: string): boolean {
  return appMode === "demo";
}

/** 화면 설정에서 여는 도움말·시연 도구 신호 — 미리보기 iframe 안에서 누르면 바깥 화면에 요청한다 (이 목록만 허용) */
export const TOOL_EVENTS = ["hb:tour", "hb:present", "hb:course"] as const;
export type ToolEvent = (typeof TOOL_EVENTS)[number];
export function isToolEvent(x: unknown): x is ToolEvent {
  return typeof x === "string" && (TOOL_EVENTS as readonly string[]).includes(x);
}

/** 같은 사이트 안 주소만 (//다른사이트 · /\\다른사이트 · 제어 문자 거부 — 브라우저가 \\를 /로 바꿔 외부 주소가 되는 것 방지) */
export function safePath(p: unknown): p is string {
  return typeof p === "string" && p.length < 2048 && /^\/(?![\/\\])[^\\\u0000-\u001f]*$/.test(p);
}
