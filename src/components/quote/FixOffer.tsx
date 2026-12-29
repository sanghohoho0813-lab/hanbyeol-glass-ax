"use client";
/**
 * 제작 불가 회신에 붙는 대안 사양 — 내부 화면과 거래처 포털이 같은 내용을 본다 (금액·출하일·재고 없음)
 * 계산: src/lib/engine/specFix.ts (제조조건 규칙 · AI 모델 아님)
 */
import { ArrowRight } from "lucide-react";

export interface Offer {
  changes: string[];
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

/** 바꾼 사양을 쓸 사람이 확인할 것 — 계산은 '만들 수 있는가'만 본다 */
export const FIX_CHECK = "만들 수 있는지만 계산한 사양입니다. 경첩·손잡이 위치, 이음매, 강도가 현장에 맞는지는 도면으로 확인해주세요.";
