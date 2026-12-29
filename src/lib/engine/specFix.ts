/**
 * 제조 불가 사양의 대안 — "무엇을 얼마로 바꾸면 만들 수 있는가" (RULE · 순수 함수)
 *
 * 차단된 조건마다 정해진 방법으로 값을 고친 뒤, 같은 검사(checkLine)를 다시 통과한 것만 '해결'이라고 말한다.
 *  - 구멍 지름·모서리 거리·구멍 간격 → 필요한 만큼만 키우고 옮긴다
 *  - 생산하지 않는 두께 → 같은 재질에서 가장 가까운 두께 (두꺼운 쪽 먼저)
 *  - 최대 치수·가로세로 비 초과 → 똑같은 크기로 나눈다 (가공이 없는 판만 — 구멍 위치를 짐작하지 않는다)
 * 고칠 값을 정할 수 없는 조건(최소 치수·구멍 개수·접합 구성 등)은 맞춰야 할 기준만 알려준다.
 *
 * 결과 문장은 거래처에도 그대로 보낸다: 원가·재고·다른 주문·내부 일정을 넣지 않는다.
 * ⚠️ 바꾼 사양이 용도에 맞는지(강도·하드웨어 위치)는 이 계산이 판단하지 않는다 — 사람이 확인할 몫.
 */
import type { FactoryConfig } from "./config";
import { checkLine } from "./rules";
import type { LineSpec, Material, Ply, Violation } from "./types";

export interface FixNote {
  lineKey: string;
  text: string;
}
export interface SpecFix {
  /** 바꾼 사양이 제조조건 검사를 모두 통과했는가 */
  solved: boolean;
  changes: FixNote[];
  /** 자동으로 정할 수 없어 사람이 맞춰야 하는 기준 */
  hints: FixNote[];
  lines: LineSpec[];
}

/** "L3" → "3번 품목" (계산 내부의 줄 이름을 화면·거래처 문장에 내보내지 않는다) */
export const lineTitle = (key: string): string => {
  const m = /^L(\d+)$/.exec(key);
  return m ? `${m[1]}번 품목` : key;
};

/** 이보다 많이 나눠야 하는 판은 설계를 다시 하는 일이라 제안하지 않는다 */
const MAX_SPLIT = 4;
const SPLIT_CODES = ["SIZE_MAX", "ASPECT_MAX", "NO_SHEET_FITS", "FURNACE_OVERSIZE"];
/** 제조조건이 아니라 주문정보가 틀린 것 */
const ORDER_ERROR = ["MATERIAL_UNKNOWN", "HOLE_OUTSIDE"];

const blocks = (v: Violation[]) => v.filter((x) => x.severity === "BLOCK");

/** 한 변을 n으로 나눈 가장 적은 장수의 대안 — 나눈 판이 검사를 통과할 때만 */
function split(l: LineSpec, cfg: FactoryConfig, mats: Map<string, Material>, atLeast: number): LineSpec | null {
  if (l.holes.length || l.notches || l.cutouts) return null;
  for (let n = atLeast; n <= MAX_SPLIT; n++) {
    const options = [
      { ...l, widthMm: Math.floor(l.widthMm / n), qty: l.qty * n },
      { ...l, heightMm: Math.floor(l.heightMm / n), qty: l.qty * n },
    ]
      .filter((x) => !blocks(checkLine(x, cfg, mats)).length)
      // 길쭉하지 않은 쪽 (다루기 쉽고 휨이 적다)
      .sort((a, b) => Math.max(a.widthMm, a.heightMm) / Math.min(a.widthMm, a.heightMm) - Math.max(b.widthMm, b.heightMm) / Math.min(b.widthMm, b.heightMm));
    if (options.length) return options[0];
  }
  return null;
}

function nearestThickness(l: LineSpec, ply: Ply, cfg: FactoryConfig, mats: Map<string, Material>): Material | null {
  const m = mats.get(ply.materialId);
  if (!m) return null;
  const list = l.kind === "LAMINATED" ? cfg.thickness.LAMINATE_PLY : cfg.thickness[ply.process];
  const same = [...mats.values()].filter((x) => x.base === m.base && x.coated === m.coated && list.includes(x.thicknessMm));
  const up = same.filter((x) => x.thicknessMm > m.thicknessMm).sort((a, b) => a.thicknessMm - b.thicknessMm)[0];
  const down = same.filter((x) => x.thicknessMm < m.thicknessMm).sort((a, b) => b.thicknessMm - a.thicknessMm)[0];
  return up ?? down ?? null;
}

/** 구멍: 지름 → 모서리 안쪽으로 → 서로 떨어지게. 더 옮길 자리가 없으면 그대로 둔다 (검사에서 다시 걸린다) */
function fixHoles(l: LineSpec, cfg: FactoryConfig, mats: Map<string, Material>): LineSpec {
  const h = cfg.holes;
  const thick = (ps: Ply[]) => Math.max(0, ...ps.map((p) => mats.get(p.materialId)?.thicknessMm ?? 0));
  const t = thick(l.plies);
  const heated = thick(l.plies.filter((p) => p.process !== "ANNEALED"));
  const minD = Math.ceil(t * h.minDiameterFactor);
  const holes = l.holes.map((o) => ({ ...o, diameterMm: Math.max(o.diameterMm, minD) }));
  const inside = (o: (typeof holes)[number]) => {
    const need = Math.ceil(o.diameterMm / 2 + heated * h.minEdgeFactor);
    if (l.widthMm >= need * 2) o.xMm = Math.min(Math.max(o.xMm, need), l.widthMm - need);
    if (l.heightMm >= need * 2) o.yMm = Math.min(Math.max(o.yMm, need), l.heightMm - need);
  };
  holes.forEach(inside);
  for (let j = 1; j < holes.length; j++)
    for (let k = 0; k < j; k++) {
      const a = holes[k];
      const b = holes[j];
      const want = a.diameterMm / 2 + b.diameterMm / 2 + t * h.minSpacingFactor;
      const dx = b.xMm - a.xMm;
      const dy = b.yMm - a.yMm;
      const dist = Math.hypot(dx, dy);
      if (dist >= want) continue;
      const s = Math.ceil(want + 1);
      // 두 구멍이 놓인 방향을 유지하며 뒤 구멍을 민다 (겹쳐 있으면 가로로)
      b.xMm = Math.round(a.xMm + (dist > 0 ? (dx / dist) * s : s));
      b.yMm = Math.round(a.yMm + (dist > 0 ? (dy / dist) * s : 0));
      inside(b);
    }
  return { ...l, holes };
}

const edgeGap = (l: LineSpec, k: number) => {
  const o = l.holes[k];
  return Math.min(o.xMm, o.yMm, l.widthMm - o.xMm, l.heightMm - o.yMm) - o.diameterMm / 2;
};

/** 처음 사양과 고친 사양의 차이를 문장으로 (여러 번 고쳐도 마지막 값만) */
function describe(a: LineSpec, b: LineSpec, mats: Map<string, Material>): string[] {
  const out: string[] = [];
  if (a.qty !== b.qty) out.push(`${a.widthMm}×${a.heightMm}mm ${a.qty}장 → ${b.widthMm}×${b.heightMm}mm ${b.qty}장 (한 장을 ${b.qty / a.qty}장으로 나누기)`);
  a.plies.forEach((p, i) => {
    const q = b.plies[i];
    if (!q || q.materialId === p.materialId) return;
    const from = mats.get(p.materialId)!;
    const to = mats.get(q.materialId)!;
    const where = a.plies.length > 1 ? `${i + 1}번 판 ` : "";
    out.push(`${where}두께 ${from.thicknessMm}mm → ${to.thicknessMm}mm${to.thicknessMm < from.thicknessMm ? " (얇아지므로 용도에 맞는 강도인지 확인 필요)" : ""}`);
  });
  a.holes.forEach((o, k) => {
    const n = b.holes[k];
    if (!n) return;
    if (o.diameterMm !== n.diameterMm) out.push(`구멍 ${k + 1} 지름 ${o.diameterMm}mm → ${n.diameterMm}mm`);
    if (o.xMm !== n.xMm || o.yMm !== n.yMm) {
      const before = Math.round(edgeGap(a, k));
      const after = Math.floor(edgeGap(b, k));
      out.push(`구멍 ${k + 1} 중심 (왼쪽 ${o.xMm}, 위 ${o.yMm}) → (왼쪽 ${n.xMm}, 위 ${n.yMm})${after > before ? ` — 모서리에서 ${after}mm 떨어짐` : ""}`);
    }
  });
  return out;
}

/** 자동으로 고치지 못한 조건의 안내 */
function hintOf(v: Violation, l: LineSpec, cfg: FactoryConfig): string {
  if (SPLIT_CODES.includes(v.code)) {
    if (l.holes.length || l.notches || l.cutouts) return `${v.message}. 구멍·따내기가 있어 나누는 위치를 도면으로 정해야 합니다`;
    return `${v.message}. ${MAX_SPLIT}장까지 나눠도 기준을 넘어 치수를 다시 정해야 합니다`;
  }
  if (v.code === "HOLE_OUTSIDE") return `${v.message}. 도면에서 구멍 중심 위치를 다시 확인해야 합니다`;
  if (v.code === "HOLE_COUNT") return `구멍을 판당 ${cfg.holes.maxPerPiece}개 이하로 줄이거나 판을 나눠야 합니다`;
  return v.message;
}

type SpecFields = Pick<LineSpec, "kind" | "plies" | "interlayer" | "widthMm" | "heightMm" | "qty" | "edge" | "holes" | "notches" | "cutouts">;
/** 다시 들어온 요청이 보낸 대안 그대로인가 (이름·메모·회전 허용은 사양이 아니다) */
export function sameSpec(a: SpecFields[], b: SpecFields[]): boolean {
  const key = (l: SpecFields) => JSON.stringify([l.kind, l.plies.map((p) => [p.materialId, p.process]), l.interlayer ?? null, l.widthMm, l.heightMm, l.qty, l.edge, l.holes.map((h) => [h.diameterMm, h.xMm, h.yMm]), l.notches, l.cutouts]);
  return a.length === b.length && a.every((l, i) => key(l) === key(b[i]));
}

export function suggestFix(lines: LineSpec[], cfg: FactoryConfig, mats: Map<string, Material>, extra: Violation[] = []): SpecFix {
  const changes: FixNote[] = [];
  const hints: FixNote[] = [];
  const out = lines.map((orig) => {
    const first = blocks([...checkLine(orig, cfg, mats), ...extra.filter((x) => x.lineKey === orig.key)]);
    if (!first.length) return orig;
    // 주문정보 자체가 틀렸으면(치수 0·구멍 좌표가 판 밖 등) 고친 값을 지어내지 않는다 — 원래 어디였는지는 도면만 안다
    if (first.some((x) => x.code.startsWith("INPUT") || x.code.startsWith("MONO") || ORDER_ERROR.includes(x.code))) {
      first.forEach((x) => hints.push({ lineKey: orig.key, text: hintOf(x, orig, cfg) }));
      return orig;
    }
    let l = orig;
    if (first.some((x) => x.code === "THICKNESS_UNAVAILABLE"))
      l = { ...l, plies: l.plies.map((p) => {
        const list = l.kind === "LAMINATED" ? cfg.thickness.LAMINATE_PLY : cfg.thickness[p.process];
        if (list.includes(mats.get(p.materialId)?.thicknessMm ?? -1)) return p;
        const m = nearestThickness(l, p, cfg, mats);
        return m ? { ...p, materialId: m.id } : p;
      }) };
    if (l.holes.length) l = fixHoles(l, cfg, mats);
    if (first.some((x) => SPLIT_CODES.includes(x.code))) l = split(l, cfg, mats, 2) ?? l;
    const left = blocks(checkLine(l, cfg, mats));
    // 배치·강화로에서 걸린 조건은 나눴을 때만 풀렸다고 본다 (엔진이 다시 계산해 확인)
    if (l.qty === orig.qty) left.push(...extra.filter((x) => x.lineKey === orig.key && x.severity === "BLOCK"));
    describe(orig, l, mats).forEach((text) => changes.push({ lineKey: orig.key, text }));
    left.forEach((x) => hints.push({ lineKey: orig.key, text: hintOf(x, l, cfg) }));
    return l;
  });
  const uniq = (xs: FixNote[]) => xs.filter((x, i) => xs.findIndex((y) => y.lineKey === x.lineKey && y.text === x.text) === i);
  return { solved: changes.length > 0 && !hints.length, changes: uniq(changes), hints: uniq(hints), lines: out };
}
