/**
 * 제조조건·원가가 아직 가설일 때 거래처에게 보내는 일에 대표 확인이 필요한가 — 서버(assertSendable · offeredFix)와 같은 규칙을 화면에 쓴다.
 * 운영(LIVE) 기록에만 해당한다. 데모 배포와 연습 모드는 서버가 막지 않으므로 화면도 '대표만 가능'이라고 하지 않는다.
 */
export interface ShellGate {
  mode: string;
  company: { practiceMode: boolean };
  config: { status: string };
  /** 대표에게만 온다 */
  cost?: { confirmed: boolean } | null;
}

export const needsCeoCheck = (s: ShellGate | null | undefined, what: "price" | "spec"): boolean =>
  !!s && s.mode === "live" && !s.company.practiceMode && (s.config.status !== "CONFIRMED" || (what === "price" && s.cost?.confirmed === false));
