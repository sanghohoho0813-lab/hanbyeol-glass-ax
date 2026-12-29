/** 원판을 기다리는 주문 표시 — 생산계획·주문 화면이 같은 말을 쓴다 */
import { day } from "@/lib/client/format";
import { Badge } from "@/components/ui/ui";

export function SheetWait({ on, toOrder, noSheet = 0, compact = false }: { on: string | null; toOrder: number; noSheet?: number; compact?: boolean }) {
  if (noSheet > 0) return <Badge tone="bad">{compact ? "규격 없음" : "맞는 원판 규격 없음"}</Badge>;
  if (!on) return null;
  // 좁은 칸(표의 날짜 옆): 배지가 세 줄로 접히지 않게 짧게
  if (compact) return toOrder > 0 ? <Badge tone="warn">원판 {toOrder}장 발주</Badge> : <Badge tone="info">{Number(on.slice(5, 7))}/{Number(on.slice(8, 10))} 원판 입고</Badge>;
  return toOrder > 0 ? <Badge tone="warn">원판 {toOrder}장 발주 필요</Badge> : <Badge tone="info">원판 {day(on)} 입고 대기</Badge>;
}
