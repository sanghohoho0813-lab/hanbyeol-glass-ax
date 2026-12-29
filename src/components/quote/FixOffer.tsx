"use client";
/**
 * 제작 불가 회신에 붙는 대안 사양 — 내부 화면과 거래처 포털이 같은 내용을 본다 (금액·출하일·재고 없음)
 * 계산: src/lib/engine/specFix.ts (제조조건 규칙 · AI 모델 아님)
 */
import { AlertTriangle, ArrowRight } from "lucide-react";

export interface Offer {
  changes: string[];
  /** 만들 수는 있지만 확인이 필요한 점 (예전 회신에는 없다) */
  cautions?: string[];
  lines: { label: string; kind: "TEMPERED" | "HEAT_STRENGTHENED" | "LAMINATED"; plies: { materialId: string; process: "TEMPER" | "HS" | "ANNEALED" }[]; interlayer?: "PVB_076" | "PVB_152" | "SGP_152"; widthMm: number; heightMm: number; qty: number; edge: "SEAMED" | "FLAT_POLISH" | "PENCIL_POLISH"; holes: { diameterMm: number; xMm: number; yMm: number }[]; notches: number; cutouts: number; rotationAllowed: boolean; note: string }[];
  hypothesis: boolean;
}

export function FixChanges({ changes, testid }: { changes: string[]; testid?: string }) {
  return (
    <ul className="space-y-1.5" data-testid={testid}>
      {changes.map((c) => (
        <li key={c} className="flex gap-2 text-[0.88rem] leading-relaxed">
          <ArrowRight size={16} className="mt-1 shrink-0 text-tink" aria-hidden />
          <span className="num wrap-any">{c}</span>
        </li>
      ))}
    </ul>
  );
}

/** 대안 사양에 남은 경고 — '만들 수 있다'와 함께 반드시 보인다 */
export function FixCautions({ items, title = "함께 확인할 점", testid = "fix-cautions" }: { items?: string[]; title?: string; testid?: string }) {
  if (!items?.length) return null;
  return (
    <div className="mt-3" data-testid={testid}>
      <p className="mb-1 text-[0.8rem] font-semibold text-warn">{title}</p>
      <ul className="space-y-1 text-[0.84rem] text-ink-2">
        {items.map((c) => (
          <li key={c} className="flex gap-2">
            <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warn" aria-hidden />
            <span className="wrap-any">{c}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 제조조건이 공장 확인 전 값일 때 — 거래처가 확정된 답으로 읽지 않게 */
export function FixHypothesis({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <p className="mt-3 rounded-lg border border-line bg-surface-2 px-3 py-2 text-[0.82rem] text-ink-2" data-testid="fix-hypothesis">
      <b className="text-warn">가공 기준 확인 전</b> — 공장 확인 전의 기준값(가설)으로 계산한 사양입니다. 제작할 수 있는지는 견적 때 담당자가 다시 확인합니다.
    </p>
  );
}

/** 바꾼 사양을 쓸 사람이 확인할 것 — 계산은 '만들 수 있는가'만 본다 */
export const FIX_CHECK = "만들 수 있는지만 계산한 사양입니다. 경첩·손잡이 위치, 이음매, 강도가 현장에 맞는지는 도면으로 확인해주세요.";
