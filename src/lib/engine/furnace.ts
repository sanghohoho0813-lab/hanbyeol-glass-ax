/**
 * 강화로 적재 엔진
 * - 같은 공정(강화/배강도) · 같은 두께 · (설정에 따라) 같은 코팅 여부끼리만 한 번에 적재한다.
 * - 베드(폭 × 길이) 위 2D 배치는 네스팅과 같은 Guillotine 휴리스틱을 쓰고, 조각 간격은 gapMm.
 * - 1회 사이클 = 두께 × 가열시간(초/mm) + 고정시간 (+ 배강도 서냉 추가시간).
 * ⚠️ 설비 값은 데모 설정값이다. 실제 강화로 승인 조건(레시피)이 확인되기 전에는 적재안을 "생산 안전 보장"으로 쓰지 않는다.
 */
import type { FactoryConfig } from "./config";
import { nestOptimized, type NestPiece, type Placement } from "./nesting";
import { areaM2, round, type Process } from "./types";

export interface FurnacePiece {
  id: string;
  ref: string;
  process: Extract<Process, "TEMPER" | "HS">;
  thicknessMm: number;
  coated: boolean;
  w: number;
  h: number;
}

export interface FurnaceLoad {
  seq: number;
  placements: Placement[];
  pieceAreaM2: number;
  utilization: number;
}

export interface FurnaceGroup {
  key: string;
  process: "TEMPER" | "HS";
  thicknessMm: number;
  coated: boolean;
  loads: FurnaceLoad[];
  cycleSec: number;
  totalSec: number;
  pieceAreaM2: number;
  /** 이 그룹만 하루 가동한다고 할 때 최대 적재 횟수 */
  loadsPerDayMax: number;
}

export interface FurnacePlan {
  groups: FurnaceGroup[];
  totalLoads: number;
  totalSec: number;
  pieceAreaM2: number;
  avgUtilization: number;
  oversize: string[];
}

export function groupKey(p: { process: string; thicknessMm: number; coated: boolean }, cfg: FactoryConfig): string {
  return `${p.process}|${p.thicknessMm}|${cfg.furnace.mixCoated ? "*" : p.coated ? "C" : "U"}`;
}

export function cycleSec(process: "TEMPER" | "HS", thicknessMm: number, cfg: FactoryConfig): number {
  const f = cfg.furnace;
  return Math.round(thicknessMm * f.heatSecPerMm + f.loadOverheadSec + (process === "HS" ? f.hsExtraSec : 0));
}

export function loadsPerDay(process: "TEMPER" | "HS", thicknessMm: number, cfg: FactoryConfig): number {
  const f = cfg.furnace;
  return Math.max(1, Math.floor((f.hoursPerDay * 3600 * f.availability) / cycleSec(process, thicknessMm, cfg)));
}

export function planFurnace(pieces: FurnacePiece[], cfg: FactoryConfig): FurnacePlan {
  const f = cfg.furnace;
  const groups = new Map<string, FurnacePiece[]>();
  for (const p of pieces) {
    const k = groupKey(p, cfg);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(p);
  }
  const out: FurnaceGroup[] = [];
  const oversize: string[] = [];
  for (const [key, list] of [...groups.entries()].sort()) {
    const first = list[0];
    const nest = nestOptimized(
      list.map<NestPiece>((p) => ({ id: p.id, ref: p.ref, materialId: "BED", w: p.w, h: p.h, rotatable: true })),
      [{ kind: "SHEET", id: "BED", materialId: "BED", w: f.bedLengthMm, h: f.bedWidthMm, unitCost: 1, available: Number.POSITIVE_INFINITY }],
      {
        kerfMm: f.gapMm,
        trimMm: 0,
        remnantTrimMm: 0,
        remnantRule: { minShortMm: 1e9, minLongMm: 1e9, minAreaM2: 1e9 },
        useRemnants: false,
        allowShortage: true,
        maxAttempts: list.length > 200 ? 8 : 24,
      },
    );
    for (const u of nest.unplaced) oversize.push(u.id);
    const bedArea = areaM2(f.bedLengthMm, f.bedWidthMm);
    const loads: FurnaceLoad[] = nest.stocks.map((s) => ({
      seq: s.seq,
      placements: s.placements,
      pieceAreaM2: round(s.productAreaM2, 4),
      utilization: round(s.productAreaM2 / bedArea, 4),
    }));
    const cyc = cycleSec(first.process, first.thicknessMm, cfg);
    out.push({
      key,
      process: first.process,
      thicknessMm: first.thicknessMm,
      coated: first.coated,
      loads,
      cycleSec: cyc,
      totalSec: cyc * loads.length,
      pieceAreaM2: round(
        loads.reduce((s, l) => s + l.pieceAreaM2, 0),
        4,
      ),
      loadsPerDayMax: loadsPerDay(first.process, first.thicknessMm, cfg),
    });
  }
  const totalLoads = out.reduce((s, g) => s + g.loads.length, 0);
  const pieceArea = out.reduce((s, g) => s + g.pieceAreaM2, 0);
  const bedArea = areaM2(f.bedLengthMm, f.bedWidthMm);
  return {
    groups: out,
    totalLoads,
    totalSec: out.reduce((s, g) => s + g.totalSec, 0),
    pieceAreaM2: round(pieceArea, 4),
    avgUtilization: totalLoads ? round(pieceArea / (totalLoads * bedArea), 4) : 0,
    oversize,
  };
}

/** 적재안에서 특정 주문 줄(ref)이 차지하는 면적 비중으로 가동 횟수를 배분 */
export function loadShareByRef(plan: FurnacePlan): Map<string, number> {
  const share = new Map<string, number>();
  for (const g of plan.groups)
    for (const l of g.loads) {
      const total = l.placements.reduce((s, p) => s + p.w * p.h, 0);
      for (const p of l.placements) share.set(p.ref, (share.get(p.ref) ?? 0) + (p.w * p.h) / total);
    }
  return share;
}
