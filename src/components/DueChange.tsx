"use client";
/** 약속 출하일 변경 — 거래처와 합의한 결과를 기록한다 (주문 상세의 버튼 · 지연 위험 안내에서 같은 폼) */
import { CalendarClock } from "lucide-react";
import { CmdForm } from "@/components/forms/CmdForm";
import { day } from "@/lib/client/format";

interface Saved {
  promised: string;
  forecast: string | null;
  stillLate: number;
  /** 맞는 원판 규격이 없는 조각 수 */
  noSheet: number;
  moved: number;
  shipmentsLeft: number;
  portalAccounts: number;
}
/** 저장 결과를 있는 그대로: 새 날짜도 지키기 어려우면 '됐다'고만 말하지 않는다 */
export function dueSavedText(r: Saved): { tone: "ok" | "warn"; text: string } {
  const told = r.portalAccounts > 0 ? "거래처 화면에 새 날짜가 보입니다" : "이 거래처는 로그인 계정이 없어 화면으로 알릴 수 없습니다 — 직접 알려주세요";
  const parts = [`약속 출하일을 ${day(r.promised)}로 바꿨습니다`, told];
  if (r.moved) parts.push(`잡아 둔 출하 ${r.moved}건도 옮겼습니다`);
  if (r.shipmentsLeft) parts.push(`잡아 둔 출하 ${r.shipmentsLeft}건은 옛 날짜 그대로입니다`);
  if (r.noSheet) parts.push(`맞는 원판 규격이 없는 조각이 ${r.noSheet}개 있어 이 날짜를 지킬 수 있는지 아직 말할 수 없습니다`);
  if (r.stillLate > 0) parts.push(`지금 일정으로는 ${day(r.forecast)}에 나가 새 날짜도 ${r.stillLate}일 넘깁니다`);
  return { tone: r.stillLate > 0 || r.noSheet > 0 || r.shipmentsLeft > 0 || r.portalAccounts === 0 ? "warn" : "ok", text: `${parts.join(". ")}.` };
}

export function DueChange({ orderId, version, promised, forecast, plannedShipments = 0, size = "md", testid = "due-change", label = "출하일 변경" }: { orderId: string; version: number; promised: string | null; forecast: { ship: string | null; lateDays: number } | null; /** 아직 출발하지 않은 출하 수 */ plannedShipments?: number; size?: "sm" | "md"; testid?: string; label?: string }) {
  const late = !!forecast && forecast.lateDays > 0;
  return (
    <CmdForm
      name="order.changeDue"
      title="약속 출하일 변경"
      testid={testid}
      size={size}
      button={
        <>
          <CalendarClock size={16} aria-hidden /> {label}
        </>
      }
      okLabel="합의한 날짜로 저장"
      done={(r) => dueSavedText(r as Saved)}
      fixed={{ orderId, expectedVersion: version }}
      intro={
        <p>
          지금 약속 <b className="num">{day(promised)}</b>
          {forecast?.ship && (
            <>
              {" "}
              · 지금 기준 가장 빠른 출하 <b className={late ? "num text-bad" : "num"}>{day(forecast.ship)}</b>
            </>
          )}
          <br />
          거래처와 먼저 합의한 뒤 기록하세요. 저장하면 거래처 화면에 새 날짜와 안내문이 나갑니다.
        </p>
      }
      fields={[
        { k: "newDate", label: "새 출하일", type: "date", initial: late && forecast.ship ? forecast.ship : (promised ?? "") },
        {
          k: "cause",
          label: "누구 사정으로 바꾸나요?",
          type: "select",
          initial: "US",
          options: [
            ["US", "우리 사정 (생산·자재 지연)"],
            ["CUSTOMER", "거래처 요청 (현장 일정)"],
          ],
          hint: "우리 사정이면 납기 준수율은 처음 약속일로 계속 잽니다.",
        },
        { k: "reason", label: "합의 내용 (내부 기록)", type: "text", hint: "예: 현장 소장과 통화, 1월 5일 오전 도착으로 합의" },
        { k: "note", label: "거래처에 보이는 안내 (선택)", type: "textarea", optional: true },
        ...(plannedShipments > 0 ? [{ k: "moveShipments", label: `잡아 둔 출하 ${plannedShipments}건도 이 날짜로 옮기기`, type: "toggle" as const, initial: true }] : []),
        { k: "agreed", label: "거래처와 합의했습니다", type: "toggle" },
      ]}
    />
  );
}
