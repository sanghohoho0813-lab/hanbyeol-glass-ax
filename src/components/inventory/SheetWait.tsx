/** 원판을 기다리는 주문 표시 — 생산계획·주문 화면이 같은 말을 쓴다 */
import { day } from "@/lib/client/format";
import { Badge } from "@/components/ui/ui";

export function SheetWait({ on, toOrder }: { on: string | null; toOrder: number }) {
  if (!on) return null;
  return toOrder > 0 ? <Badge tone="warn">원판 {toOrder}장 발주 필요</Badge> : <Badge tone="info">원판 {day(on)} 입고 대기</Badge>;
}
