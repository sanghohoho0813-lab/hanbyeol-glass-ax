"use client";
/** 약속 출하일 변경 — 거래처와 합의한 결과를 기록한다 (주문 상세의 버튼 · 지연 위험 안내에서 같은 폼) */
import { CalendarClock } from "lucide-react";
import { CmdForm } from "@/components/forms/CmdForm";
import { day } from "@/lib/client/format";

export function DueChange({ orderId, version, promised, forecast, size = "md", testid = "due-change", label = "출하일 변경" }: { orderId: string; version: number; promised: string | null; forecast: { ship: string; lateDays: number } | null; size?: "sm" | "md"; testid?: string; label?: string }) {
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
      done="약속 출하일을 바꾸고 거래처에 알렸습니다."
      fixed={{ orderId, expectedVersion: version }}
      intro={
        <p>
          지금 약속 <b className="num">{day(promised)}</b>
          {forecast && (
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
        { k: "newDate", label: "새 출하일", type: "date", initial: late ? forecast.ship : (promised ?? "") },
        {
          k: "cause",
          label: "누구 사정으로 바꾸나요?",
          type: "select",
          initial: "US",
          options: [
            ["US", "한별강화 사정 (생산·자재 지연 등)"],
            ["CUSTOMER", "거래처 요청 (현장 일정 변경 등)"],
          ],
          hint: "우리 사정이면 납기 준수율은 처음 약속일로 계속 잽니다.",
        },
        { k: "reason", label: "합의 내용 (내부 기록)", type: "text", hint: "예: 현장 소장과 통화, 1월 5일 오전 도착으로 합의" },
        { k: "note", label: "거래처에 보이는 안내 (선택)", type: "textarea", optional: true },
        { k: "agreed", label: "거래처와 합의했습니다", type: "toggle" },
      ]}
    />
  );
}
