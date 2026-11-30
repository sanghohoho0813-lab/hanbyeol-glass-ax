"use client";
import { useEffect, useState } from "react";
import { kstParts } from "@/lib/shared/clock";

/**
 * 한국 시간 실시간 시계 `2026.11.30 (월) 12:40:08` (v5.2 Q20 — 내부 AX·거래처 포털 상단에 항상)
 * 표시 여부는 바깥 className으로만 정한다. 매초 정각에 맞춰 갱신하고, 화면이 다시 보이면 즉시 맞춘다.
 */
export function LiveClock({ className }: { className?: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(new Date());
      t = setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
    };
    tick();
    const vis = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(t);
        tick();
      }
    };
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);
  const k = now ? kstParts(now) : null;
  return (
    <time className={className} dateTime={now?.toISOString()} data-testid="live-clock" title="한국 표준시 (KST)">
      {/* 화면 읽기: 분 단위 문장 (매초 읽지 않음) · 보이는 숫자는 읽기에서 제외 */}
      <span className="sr-only">{k?.spoken}</span>
      <span className="num whitespace-nowrap" aria-hidden>
        <span data-testid="live-clock-date">{k ? `${k.date} (${k.weekday})` : "\u00a0"}</span>{" "}
        <span className="ml-0.5 font-bold text-ink" data-testid="live-clock-time">
          {k?.time}
        </span>
      </span>
    </time>
  );
}
