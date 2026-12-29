/** 재고·발주를 바꾼 뒤 알림 문장 — 출하 예정일이 바뀐 건수와, 약속일을 넘기게 된 주문을 그 자리에서 알려준다 */
export interface Moved {
  moved?: number;
  late?: { caseNo: string; due: string; ship: string | null }[];
}

export function movedText(text: string, r: unknown): { tone: "ok" | "warn"; text: string } {
  const { moved = 0, late = [] } = (r ?? {}) as Moved;
  if (late.length) {
    const names = late.slice(0, 3).map((x) => x.caseNo).join(", ");
    return { tone: "warn", text: `${text} 이 일로 약속일을 넘기게 된 주문이 ${late.length}건 있습니다: ${names}${late.length > 3 ? " 외" : ""} — 거래처에 먼저 알려주세요.` };
  }
  return { tone: "ok", text: moved > 0 ? `${text} 주문 ${moved}건의 출하 예정일을 다시 계산했습니다.` : text };
}
