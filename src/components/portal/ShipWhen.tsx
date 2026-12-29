/** 거래처 화면의 출하 날짜 한 줄 — 홈 카드와 거래 내역이 같은 말을 한다 (주문 상세는 같은 판정에 설명을 덧붙인다) */
import { shipOutlook } from "@/lib/shared/quoteDates";
import { day } from "@/lib/client/format";

export function ShipWhen({ o, today }: { o: Parameters<typeof shipOutlook>[0]; today: string }) {
  const s = shipOutlook(o, today);
  if (s.kind === "CANCELLED") return <>취소됨</>;
  if (s.kind === "DONE") return <>출하 완료</>;
  if (s.kind === "HOLD") return <b className="text-warn">출하 일정 미정</b>;
  if (s.kind === "PAST" || s.kind === "CHECKING") return <b className="text-warn">출하 일정 확인 중</b>;
  return (
    <span data-testid="ship-when">
      출하 예정 {day(s.date)}
      {s.kind === "LATER" && <b className="ml-1 whitespace-nowrap text-warn">약속({day(o.promised_date)})보다 늦음</b>}
    </span>
  );
}
