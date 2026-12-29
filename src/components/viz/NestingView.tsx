"use client";
/** 원판·잔재 배치도 (SVG) — 조각(주문별 색) · 재사용 잔재(초록 빗금) · 폐기(회색) · 칼날·트림 반영 실제 좌표 */
import { useMemo, useState } from "react";
import { cx } from "@/components/ui/ui";

export interface VizPlacement {
  pieceId?: string;
  ref: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotated?: boolean;
}
export interface VizStock {
  seq?: number;
  kind: "SHEET" | "REMNANT" | string;
  stockId: string;
  w: number;
  h: number;
  trim?: number;
  shortage?: boolean;
  placements: VizPlacement[];
  reusable?: { x: number; y: number; w: number; h: number }[];
  productAreaM2?: number;
}

const PALETTE = ["#4f7fd9", "#d98b4f", "#3f9e7a", "#9a6fd1", "#c9566a", "#3d9fb5", "#b49a3a", "#6b7a8f", "#d46fa6", "#5aa04b"];

/** 조각 기호 A, B, … Z, AA — 배치도와 표를 눈으로 맞추는 용도 */
export function markOf(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export function useRefColors(stocks: VizStock[]) {
  return useMemo(() => {
    const m = new Map<string, string>();
    for (const s of stocks) for (const p of s.placements) if (!m.has(p.ref)) m.set(p.ref, PALETTE[m.size % PALETTE.length]);
    return m;
  }, [stocks]);
}

/** marks: 조각 기호(A·B·…)를 치수 위에 함께 (작업지시서) · plain: 아래 설명 줄 없이 그림만 */
export function SheetSvg({ s, colors, width = 260, label, marks, plain }: { s: VizStock; colors: Map<string, string>; width?: number; label?: string; marks?: Map<string, string>; plain?: boolean }) {
  const landscape = s.w >= s.h;
  const W = landscape ? s.w : s.h;
  const H = landscape ? s.h : s.w;
  const k = width / W;
  const tr = (x: number, y: number, w: number, h: number) => (landscape ? { x, y, w, h } : { x: y, y: x, w: h, h: w });
  const used = s.placements.reduce((t, p) => t + p.w * p.h, 0);
  const util = used / (s.w * s.h);
  return (
    <figure className="min-w-0">
      <svg viewBox={`0 0 ${W} ${H}`} width={width} height={H * k} className="block max-w-full rounded-md border border-line-strong bg-[#f1f3f5]" role="img" aria-label={`${label ?? s.stockId} ${s.w}×${s.h}mm · 조각 ${s.placements.length}개 · 사용률 ${(util * 100).toFixed(1)}%`}>
        <defs>
          <pattern id="hatch" width="60" height="60" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="60" height="60" fill="#dff1e7" />
            <line x1="0" y1="0" x2="0" y2="60" stroke="#58a67f" strokeWidth="14" />
          </pattern>
        </defs>
        {(s.reusable ?? []).map((r, i) => {
          const t = tr(r.x, r.y, r.w, r.h);
          return <rect key={`r${i}`} x={t.x} y={t.y} width={t.w} height={t.h} fill="url(#hatch)" stroke="#3f8f68" strokeWidth={6} />;
        })}
        {s.placements.map((p, i) => {
          const t = tr(p.x, p.y, p.w, p.h);
          return (
            <g key={i}>
              <rect x={t.x} y={t.y} width={t.w} height={t.h} fill={colors.get(p.ref) ?? "#888"} fillOpacity={0.85} stroke="#fff" strokeWidth={8}>
                <title>{`${p.ref} · ${p.w}×${p.h}mm${p.rotated ? " (90° 회전)" : ""}`}</title>
              </rect>
              {t.w * k > 34 && t.h * k > 14 && (
                <text x={t.x + t.w / 2} y={t.y + t.h / 2} fontSize={Math.min(t.h * 0.32, t.w * (marks ? 0.13 : 0.16), 150)} fill="#fff" textAnchor="middle" dominantBaseline="central" fontWeight="700">
                  {marks?.get(p.ref) ? `${marks.get(p.ref)} ` : ""}
                  {p.w}×{p.h}
                </text>
              )}
              {/* 치수를 적기엔 좁은 조각도 기호는 적는다 */}
              {marks?.get(p.ref) && !(t.w * k > 34 && t.h * k > 14) && (
                <text x={t.x + t.w / 2} y={t.y + t.h / 2} fontSize={Math.min(t.h * 0.7, t.w * 0.7, 130)} fill="#fff" textAnchor="middle" dominantBaseline="central" fontWeight="800">
                  {marks.get(p.ref)}
                </text>
              )}
            </g>
          );
        })}
        {s.trim ? <rect x={0} y={0} width={W} height={H} fill="none" stroke="#9aa3ad" strokeWidth={s.trim * 2} strokeOpacity={0.5} /> : null}
      </svg>
      {!plain && (
      <figcaption className="mt-1 flex items-center justify-between gap-2 text-[0.7rem] text-ink-3">
        <span className="truncate">
          {label ?? (s.kind === "REMNANT" ? "잔재" : "원판")} {s.w}×{s.h}
          {s.shortage && <b className="ml-1 text-bad">재고 부족</b>}
        </span>
        <span className="num font-semibold text-ink-2">{(util * 100).toFixed(1)}%</span>
      </figcaption>
      )}
    </figure>
  );
}

/** names: 조각 묶음 번호(내부 ID) → 사람이 읽는 이름. 있으면 A·B 기호를 그림과 범례에 함께 쓴다 (작업지시서와 같은 기호) */
export function NestingView({ stocks, max = 8, width = 230, legend = true, names, testid }: { stocks: VizStock[]; max?: number; width?: number; legend?: boolean; names?: Map<string, string>; testid?: string }) {
  const [all, setAll] = useState(false);
  const colors = useRefColors(stocks);
  const marks = useMemo(() => (names ? new Map([...names.keys()].map((ref, i) => [ref, markOf(i)])) : undefined), [names]);
  const shown = all ? stocks : stocks.slice(0, max);
  return (
    <div data-testid={testid}>
      {legend && (
        <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-[0.7rem] text-ink-2">
          {[...colors.entries()].slice(0, 12).map(([ref, c]) => (
            <span key={ref} className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: c }} aria-hidden /> {marks?.get(ref) && <b>{marks.get(ref)}</b>} {names?.get(ref) ?? ref}
            </span>
          ))}
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm border border-[#3f8f68] bg-[#dff1e7]" aria-hidden /> 재사용 잔재
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#f1f3f5] ring-1 ring-line-strong" aria-hidden /> 폐기·칼날
          </span>
        </div>
      )}
      <div className="flex flex-wrap gap-3">
        {shown.map((s, i) => (
          <SheetSvg key={`${s.stockId}-${i}`} s={s} colors={colors} width={width} marks={marks} label={`${i + 1}. ${s.kind === "REMNANT" ? "잔재" : "원판"}`} />
        ))}
      </div>
      {stocks.length > max && (
        <button type="button" onClick={() => setAll((v) => !v)} className={cx("hov press mt-2 rounded-lg px-2 py-1 text-[0.78rem] font-semibold text-tink hover:bg-active-soft")}>
          {all ? "접기" : `나머지 ${stocks.length - max}장 더 보기`}
        </button>
      )}
    </div>
  );
}

/** 강화로 적재도 — 로 바닥(길이×폭) 위 조각 배치 */
export function FurnaceBed({ placements, bedW, bedL, width = 260, title, colors: given, marks, plain }: { placements: VizPlacement[]; bedW: number; bedL: number; width?: number; title?: string; colors?: Map<string, string>; marks?: Map<string, string>; plain?: boolean }) {
  const own = useRefColors([{ kind: "BED", stockId: "bed", w: bedL, h: bedW, placements }]);
  const colors = given ?? own;
  const k = width / bedL;
  const used = placements.reduce((t, p) => t + p.w * p.h, 0) / (bedW * bedL);
  return (
    <figure className="min-w-0">
      <svg viewBox={`0 0 ${bedL} ${bedW}`} width={width} height={bedW * k} className="block max-w-full rounded-md border border-[#c79a7f] bg-[#fbf1ea]" role="img" aria-label={`${title ?? "강화로 적재"} · 조각 ${placements.length}개 · 바닥 사용 ${(used * 100).toFixed(0)}%`}>
        {placements.map((p, i) => (
          <rect key={i} x={p.x} y={p.y} width={p.w} height={p.h} fill={colors.get(p.ref) ?? "#888"} fillOpacity={0.8} stroke="#fff" strokeWidth={10}>
            <title>{`${p.ref} · ${p.w}×${p.h}mm`}</title>
          </rect>
        ))}
        {marks &&
          placements.map((p, i) => (
            <text key={i} x={p.x + p.w / 2} y={p.y + p.h / 2} fontSize={Math.min(p.h * 0.6, p.w * 0.6, 240)} fill="#fff" textAnchor="middle" dominantBaseline="central" fontWeight="800">
              {marks.get(p.ref)}
            </text>
          ))}
      </svg>
      {!plain && (
        <figcaption className="mt-1 flex justify-between text-[0.7rem] text-ink-3">
          <span>{title}</span>
          <span className="num font-semibold text-ink-2">바닥 {(used * 100).toFixed(0)}%</span>
        </figcaption>
      )}
    </figure>
  );
}
