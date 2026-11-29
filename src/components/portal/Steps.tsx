"use client";
/** 거래처용 진행 단계 (9단계) — 내부 상세 상태를 한 매핑 함수(progress.ts)로 바꾼 결과만 표시 */
import { Check } from "lucide-react";
import { cx } from "@/components/ui/ui";

export function Steps({ steps, step, compact, special }: { steps: string[]; step: number; compact?: boolean; special?: string | null }) {
  if (special)
    return (
      <p className="rounded-xl bg-warn-soft px-3 py-2 text-[0.82rem] font-semibold text-warn" data-testid="order-special">
        {special}
      </p>
    );
  return (
    <div>
    <ol className={cx("flex w-full items-start", compact ? "gap-0.5" : "gap-1")} aria-label={`진행 단계: ${steps[step] ?? ""}`} data-testid="order-steps">
      {steps.map((s, i) => {
        const done = i < step;
        const cur = i === step;
        return (
          <li key={s} className="flex min-w-0 flex-1 flex-col items-center gap-1" aria-current={cur ? "step" : undefined}>
            <div className="flex w-full items-center">
              <span className={cx("h-[3px] flex-1 rounded-full", i === 0 ? "bg-transparent" : done || cur ? "bg-[var(--t-active)]" : "bg-line")} />
              <span className={cx("flex shrink-0 items-center justify-center rounded-full", compact ? "h-4 w-4" : "h-6 w-6", done ? "bg-[var(--t-active)] text-white" : cur ? "bg-[var(--t-active)] text-white ring-4 ring-active-soft" : "bg-line text-ink-3")}>{done ? <Check size={compact ? 10 : 14} aria-hidden /> : <span className={cx("rounded-full bg-current", compact ? "h-1 w-1" : "h-1.5 w-1.5")} />}</span>
              <span className={cx("h-[3px] flex-1 rounded-full", i === steps.length - 1 ? "bg-transparent" : done ? "bg-[var(--t-active)]" : "bg-line")} />
            </div>
            {!compact && <span className={cx("hidden w-full truncate text-center text-[0.64rem] leading-tight @xl/main:block", cur ? "font-bold text-ink" : done ? "text-ink-2" : "text-ink-3")}>{s}</span>}
          </li>
        );
      })}
    </ol>
    {!compact && (
      <p className="mt-2 text-center text-[0.8rem] @xl/main:hidden">
        <b>{steps[step]}</b> <span className="text-ink-3">· {step + 1}/{steps.length}단계{step + 1 < steps.length ? ` · 다음: ${steps[step + 1]}` : ""}</span>
      </p>
    )}
    </div>
  );
}
