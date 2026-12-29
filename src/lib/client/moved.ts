/** 재고·발주를 바꾼 뒤 알림 문장 — 출하 예정일이 바뀐 건수와, 약속일을 넘기게 된 주문을 그 자리에서 알려준다 */
export interface Moved {
  moved?: number;
  late?: { caseNo: string; due: string; ship: string | null; caused?: boolean }[];
}

export function movedText(text: string, r: unknown): { tone: "ok" | "warn"; text: string } {
  const { moved = 0, late = [] } = (r ?? {}) as Moved;
  const list = (xs: typeof late) => `${xs.slice(0, 3).map((x) => x.caseNo).join(", ")}${xs.length > 3 ? " 외" : ""}`;
  // 이 일 때문에 늦어진 것과, 이 일을 하기 전에 이미 늦어져 있던 것을 섞어 말하지 않는다
  const mine = late.filter((x) => x.caused !== false);
  const drift = late.filter((x) => x.caused === false);
  if (late.length)
    return {
      tone: "warn",
      text: [text, mine.length > 0 && `이 일로 약속일을 넘기게 된 주문이 ${mine.length}건 있습니다: ${list(mine)} — 거래처에 먼저 알려주세요.`, drift.length > 0 && `이 일과 별개로, 오늘 기준으로 다시 계산하니 약속일을 넘기는 주문이 ${drift.length}건 있습니다: ${list(drift)}.`].filter(Boolean).join(" "),
    };
  return { tone: "ok", text: moved > 0 ? `${text} 주문 ${moved}건의 출하 예정일을 다시 계산했습니다.` : text };
}
