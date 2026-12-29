/** 지체상금 추정 표시 — 거래처 조건을 입력한 주문만 금액으로, 모르는 주문은 건수로 (0원처럼 보이지 않게) */
import { won } from "@/lib/client/format";
import { LATE_FEE_NOTE, type FeeChange } from "@/lib/engine/lateFee";

export function LateFeeChange({ fee, testid = "late-fee" }: { fee?: FeeChange | null; testid?: string }) {
  if (!fee || !fee.rows.length) return null;
  const known = fee.rows.some((r) => r.diff !== null);
  const net = fee.added - fee.saved;
  return (
    <div className="rounded-xl border border-line bg-surface p-3 text-[0.84rem]" data-testid={testid}>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-semibold">예상 지체상금 변화</span>
        <span className="num font-bold">{!known ? "계산할 수 없음" : net === 0 ? "변화 없음" : <span className={net > 0 ? "text-bad" : "text-ok"}>{`${net > 0 ? "+" : "−"}${won(Math.abs(net))}`}</span>}</span>
      </p>
      {known && fee.added > 0 && fee.saved > 0 && (
        <p className="num mt-0.5 text-[0.78rem] text-ink-2">
          늘어남 {won(fee.added)} · 줄어듦 {won(fee.saved)}
        </p>
      )}
      {fee.unknown > 0 && <p className="mt-0.5 text-[0.78rem] text-ink-2">약속일을 더 넘기는 {fee.unknown}건은 거래처에 지체상금 조건이 입력되지 않아 금액에 없습니다.</p>}
      <p className="mt-1 text-[0.74rem] text-ink-3">{LATE_FEE_NOTE}</p>
    </div>
  );
}
