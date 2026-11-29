/**
 * 원판·잔재 배치(네스팅) 엔진
 *
 * 문제: 같은 재질·두께의 직사각형 조각들을 원판(여러 규격)·재사용 잔재 위에 배치해 원판 원가와 폐기 면적을 줄인다.
 * 유리 재단은 판 전체를 가로지르는 직선 절단(Guillotine cut)만 가능하므로, 배치는 반드시 Guillotine 분리 가능해야 한다.
 *
 * 알고리즘 (전역 최적해를 보장하지 않는 휴리스틱):
 *  - OPTIMIZED: Guillotine 자유 사각형 분할 (Jylänki 2010의 Guillotine 계열) +
 *      정렬 기준 5 × 사각형 선택 3 × 분할 규칙 4 × 원판 선택 2 조합 다중 시도 + 시드 고정 무작위 재시작,
 *      잔재 우선 사용, 마지막 원판 축소 재배치(더 작은 규격·잔재로 옮길 수 있으면 교체).
 *      시도마다 결과를 비교해 (신규 원판 원가 → 신규 원판 수 → 폐기 면적 → 잔재 재사용) 순으로 가장 좋은 안을 고른다.
 *  - BASELINE ("일반 방식" 비교 기준): 선반형 FFDH(First-Fit Decreasing Height), 기본 규격 원판 1종, 잔재 미사용.
 *      같은 조각·같은 절단 여유·같은 회전 허용·같은 원판 규격 목록에서 비교한다.
 *      ※ 한별강화의 실제 현재 재단 방식은 확인되지 않았다. 이 기준은 "단순 수작업형 배치"를 모사한 비교 기준이다.
 *
 * 좌표: 원판 왼쪽 위(0,0), x = 원판 가로(widthMm), y = 원판 세로(heightMm). 배치 좌표는 실제 재단 치수 기준.
 * 절단 여유(kerf): 조각마다 오른쪽·아래로 kerf를 붙여 자리를 차지하게 하고, 가용 영역도 kerf만큼 늘린다(바깥쪽 조각은 여유 불필요).
 */
import { areaM2, hash32, mulberry32, round, type Rect } from "./types";

export interface NestPiece {
  id: string;
  /** 어느 주문 줄의 조각인가 */
  ref: string;
  materialId: string;
  w: number;
  h: number;
  rotatable: boolean;
}

export interface NestStock {
  kind: "SHEET" | "REMNANT";
  /** SHEET: 원판 규격 id, REMNANT: 잔재 id */
  id: string;
  materialId: string;
  w: number;
  h: number;
  /** 원판 1장 원가 (잔재는 0 — 이미 비용 처리된 부산물) */
  unitCost: number;
  /** 사용 가능 수량 (원판 재고 장수, 잔재 1). 재고 부족 허용 시 초과분은 shortage로 표시 */
  available: number;
}

export interface RemnantRule {
  minShortMm: number;
  minLongMm: number;
  minAreaM2: number;
}

export interface NestOptions {
  kerfMm: number;
  trimMm: number;
  remnantTrimMm: number;
  remnantRule: RemnantRule;
  /** 잔재를 먼저 사용하는가 (BASELINE은 false) */
  useRemnants: boolean;
  /** 재고보다 많은 원판이 필요하면 부족분으로 표시하고 계속 배치 */
  allowShortage: boolean;
  /** 시도 횟수 상한 (기본: 조각 수에 따라 자동) */
  maxAttempts?: number;
  seed?: number;
}

export interface Placement {
  pieceId: string;
  ref: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotated: boolean;
}

export interface UsedStock {
  seq: number;
  kind: "SHEET" | "REMNANT";
  stockId: string;
  materialId: string;
  w: number;
  h: number;
  trim: number;
  unitCost: number;
  shortage: boolean;
  placements: Placement[];
  /** 배치 후 남은 영역 (실제 치수, 서로 겹치지 않음) */
  leftovers: Rect[];
  /** leftovers 중 재사용 기준을 만족하는 잔재 */
  reusable: Rect[];
  productAreaM2: number;
}

export interface NestMetrics {
  pieces: number;
  productAreaM2: number;
  newSheets: number;
  newSheetAreaM2: number;
  remnantsUsed: number;
  remnantAreaUsedM2: number;
  usedAreaM2: number;
  reusableRemnants: number;
  reusableRemnantAreaM2: number;
  scrapAreaM2: number;
  /** 제품 면적 ÷ 사용한 원판·잔재 면적 */
  utilization: number;
  /** 제품 면적 ÷ (사용 면적 − 재사용 잔재 면적) — 재사용 잔재는 폐기가 아님 */
  effectiveUtilization: number;
  /** 신규 원판 원가 합 */
  newSheetCost: number;
  shortageSheets: number;
  sheetsBySku: Record<string, number>;
}

export interface NestResult {
  algorithm: "OPTIMIZED" | "BASELINE";
  materialId: string;
  stocks: UsedStock[];
  /** 어떤 원판·잔재에도 들어가지 않는 조각 (규격 초과) */
  unplaced: NestPiece[];
  metrics: NestMetrics;
  attempts: number;
  seed: number;
  /** 사용한 전략 설명 (계산 근거 표시용) */
  strategy: string;
}

type RectChoice = "BAF" | "BSSF" | "BLSF";
type SplitRule = "SLAS" | "LLAS" | "MINAS" | "MAXAS";
type SortKey = "area" | "maxSide" | "height" | "width" | "perimeter";
type StockPref = "largest" | "bestFit";

interface Bin {
  stock: NestStock;
  shortage: boolean;
  trim: number;
  free: Rect[];
  placements: Placement[];
}

const SORTS: SortKey[] = ["area", "maxSide", "height", "width", "perimeter"];
const CHOICES: RectChoice[] = ["BAF", "BSSF", "BLSF"];
const SPLITS: SplitRule[] = ["SLAS", "LLAS", "MINAS", "MAXAS"];
const PREFS: StockPref[] = ["largest", "bestFit"];

function sortKey(p: NestPiece, k: SortKey): number {
  switch (k) {
    case "area":
      return p.w * p.h;
    case "maxSide":
      return Math.max(p.w, p.h) * 1e6 + Math.min(p.w, p.h);
    case "height":
      return (p.rotatable ? Math.min(p.w, p.h) : p.h) * 1e6 + Math.max(p.w, p.h);
    case "width":
      return (p.rotatable ? Math.max(p.w, p.h) : p.w) * 1e6 + Math.min(p.w, p.h);
    case "perimeter":
      return p.w + p.h;
  }
}

function newBin(stock: NestStock, opts: NestOptions, shortage: boolean): Bin {
  const trim = stock.kind === "REMNANT" ? opts.remnantTrimMm : opts.trimMm;
  const k = opts.kerfMm;
  return {
    stock,
    shortage,
    trim,
    free: [{ x: trim, y: trim, w: stock.w - 2 * trim + k, h: stock.h - 2 * trim + k }],
    placements: [],
  };
}

/** 조각이 (회전 포함) 들어가는 가장 좋은 자유 사각형 */
function findPos(bin: Bin, p: NestPiece, kerf: number, choice: RectChoice) {
  let best: { s1: number; s2: number; idx: number; rot: boolean } | null = null;
  const orients: boolean[] = p.rotatable && p.w !== p.h ? [false, true] : [false];
  for (let i = 0; i < bin.free.length; i++) {
    const fr = bin.free[i];
    for (const rot of orients) {
      const pw = (rot ? p.h : p.w) + kerf;
      const ph = (rot ? p.w : p.h) + kerf;
      if (pw > fr.w || ph > fr.h) continue;
      const lw = fr.w - pw;
      const lh = fr.h - ph;
      let s1: number;
      let s2: number;
      if (choice === "BAF") {
        s1 = fr.w * fr.h - pw * ph;
        s2 = Math.min(lw, lh);
      } else if (choice === "BSSF") {
        s1 = Math.min(lw, lh);
        s2 = Math.max(lw, lh);
      } else {
        s1 = Math.max(lw, lh);
        s2 = Math.min(lw, lh);
      }
      if (!best || s1 < best.s1 || (s1 === best.s1 && s2 < best.s2)) best = { s1, s2, idx: i, rot };
    }
  }
  return best;
}

function place(bin: Bin, p: NestPiece, idx: number, rot: boolean, kerf: number, split: SplitRule) {
  const fr = bin.free[idx];
  const cw = rot ? p.h : p.w;
  const ch = rot ? p.w : p.h;
  const pw = cw + kerf;
  const ph = ch + kerf;
  bin.placements.push({ pieceId: p.id, ref: p.ref, x: fr.x, y: fr.y, w: cw, h: ch, rotated: rot });
  const lw = fr.w - pw;
  const lh = fr.h - ph;
  let horizontal: boolean;
  switch (split) {
    case "SLAS":
      horizontal = lw <= lh;
      break;
    case "LLAS":
      horizontal = lw > lh;
      break;
    case "MINAS":
      horizontal = pw * lh > lw * ph;
      break;
    case "MAXAS":
      horizontal = pw * lh <= lw * ph;
      break;
  }
  const bottom: Rect = { x: fr.x, y: fr.y + ph, w: horizontal ? fr.w : pw, h: lh };
  const right: Rect = { x: fr.x + pw, y: fr.y, w: lw, h: horizontal ? ph : fr.h };
  bin.free.splice(idx, 1);
  if (bottom.w > kerf && bottom.h > kerf) bin.free.push(bottom);
  if (right.w > kerf && right.h > kerf) bin.free.push(right);
}

function fitsStock(p: NestPiece, s: NestStock, opts: NestOptions): boolean {
  const trim = s.kind === "REMNANT" ? opts.remnantTrimMm : opts.trimMm;
  const W = s.w - 2 * trim;
  const H = s.h - 2 * trim;
  if (p.w <= W && p.h <= H) return true;
  return p.rotatable && p.h <= W && p.w <= H;
}

function chooseStock(p: NestPiece, stocks: NestStock[], used: Map<string, number>, opts: NestOptions, pref: StockPref): { stock: NestStock; shortage: boolean } | null {
  // 1) 잔재 우선: 이 조각이 들어가는 가장 작은 잔재
  if (opts.useRemnants) {
    const rems = stocks
      .filter((s) => s.kind === "REMNANT" && (used.get(s.id) ?? 0) < s.available && fitsStock(p, s, opts))
      .sort((a, b) => a.w * a.h - b.w * b.h);
    if (rems.length) return { stock: rems[0], shortage: false };
  }
  // 2) 원판: 재고가 남은 규격 → (부족 허용 시) 재고 없는 규격
  const sheets = stocks.filter((s) => s.kind === "SHEET" && fitsStock(p, s, opts));
  if (!sheets.length) return null;
  const ordered = [...sheets].sort((a, b) => (pref === "largest" ? b.w * b.h - a.w * a.h : a.w * a.h - b.w * b.h) || a.unitCost - b.unitCost);
  const inStock = ordered.find((s) => (used.get(s.id) ?? 0) < s.available);
  if (inStock) return { stock: inStock, shortage: false };
  if (opts.allowShortage) return { stock: ordered[0], shortage: true };
  return null;
}

/** 자유 사각형(kerf 포함 좌표) → 실제 잔여 영역 */
function realLeftovers(bin: Bin, kerf: number): Rect[] {
  return bin.free
    .map((r) => ({ x: r.x, y: r.y, w: r.w - kerf, h: r.h - kerf }))
    .filter((r) => r.w > 0 && r.h > 0);
}

export function isReusable(r: Rect, rule: RemnantRule): boolean {
  const s = Math.min(r.w, r.h);
  const l = Math.max(r.w, r.h);
  return s >= rule.minShortMm && l >= rule.minLongMm && areaM2(r.w, r.h) >= rule.minAreaM2;
}

function toUsed(bins: Bin[], opts: NestOptions, leftoverOf: (b: Bin) => Rect[]): UsedStock[] {
  return bins.map((b, i) => {
    const leftovers = leftoverOf(b);
    return {
      seq: i + 1,
      kind: b.stock.kind,
      stockId: b.stock.id,
      materialId: b.stock.materialId,
      w: b.stock.w,
      h: b.stock.h,
      trim: b.trim,
      unitCost: b.stock.kind === "SHEET" ? b.stock.unitCost : 0,
      shortage: b.shortage,
      placements: b.placements,
      leftovers,
      reusable: leftovers.filter((r) => isReusable(r, opts.remnantRule)),
      productAreaM2: b.placements.reduce((s, p) => s + areaM2(p.w, p.h), 0),
    };
  });
}

export function nestMetrics(stocks: UsedStock[], pieces: number): NestMetrics {
  const productAreaM2 = stocks.reduce((s, b) => s + b.productAreaM2, 0);
  const sheets = stocks.filter((s) => s.kind === "SHEET");
  const rems = stocks.filter((s) => s.kind === "REMNANT");
  const newSheetAreaM2 = sheets.reduce((s, b) => s + areaM2(b.w, b.h), 0);
  const remnantAreaUsedM2 = rems.reduce((s, b) => s + areaM2(b.w, b.h), 0);
  const usedAreaM2 = newSheetAreaM2 + remnantAreaUsedM2;
  const reusable = stocks.flatMap((s) => s.reusable);
  const reusableRemnantAreaM2 = reusable.reduce((s, r) => s + areaM2(r.w, r.h), 0);
  const scrapAreaM2 = Math.max(0, usedAreaM2 - productAreaM2 - reusableRemnantAreaM2);
  const sheetsBySku: Record<string, number> = {};
  for (const s of sheets) sheetsBySku[s.stockId] = (sheetsBySku[s.stockId] ?? 0) + 1;
  return {
    pieces,
    productAreaM2: round(productAreaM2, 4),
    newSheets: sheets.length,
    newSheetAreaM2: round(newSheetAreaM2, 4),
    remnantsUsed: rems.length,
    remnantAreaUsedM2: round(remnantAreaUsedM2, 4),
    usedAreaM2: round(usedAreaM2, 4),
    reusableRemnants: reusable.length,
    reusableRemnantAreaM2: round(reusableRemnantAreaM2, 4),
    scrapAreaM2: round(scrapAreaM2, 4),
    utilization: usedAreaM2 > 0 ? round(productAreaM2 / usedAreaM2, 4) : 0,
    effectiveUtilization: usedAreaM2 - reusableRemnantAreaM2 > 0 ? round(productAreaM2 / (usedAreaM2 - reusableRemnantAreaM2), 4) : 0,
    newSheetCost: sheets.reduce((s, b) => s + b.unitCost, 0),
    shortageSheets: sheets.filter((s) => s.shortage).length,
    sheetsBySku,
  };
}

/** 비교 기준: 작을수록 좋음 */
function scoreOf(m: NestMetrics, stocks: UsedStock[]): number[] {
  const biggestRemnant = Math.max(0, ...stocks.flatMap((s) => s.reusable.map((r) => r.w * r.h)));
  return [m.newSheetCost, m.newSheets, round(m.scrapAreaM2, 3), -m.remnantsUsed, -biggestRemnant];
}

function better(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] < b[i]) return true;
    if (a[i] > b[i]) return false;
  }
  return false;
}

function packAttempt(order: NestPiece[], stocks: NestStock[], opts: NestOptions, choice: RectChoice, split: SplitRule, pref: StockPref): Bin[] {
  const bins: Bin[] = [];
  const used = new Map<string, number>();
  const k = opts.kerfMm;
  for (const p of order) {
    let bestBin = -1;
    let bestPos: ReturnType<typeof findPos> = null;
    for (let b = 0; b < bins.length; b++) {
      const pos = findPos(bins[b], p, k, choice);
      if (pos && (!bestPos || pos.s1 < bestPos.s1 || (pos.s1 === bestPos.s1 && pos.s2 < bestPos.s2))) {
        bestPos = pos;
        bestBin = b;
      }
    }
    if (bestPos && bestBin >= 0) {
      place(bins[bestBin], p, bestPos.idx, bestPos.rot, k, split);
      continue;
    }
    const pick = chooseStock(p, stocks, used, opts, pref);
    if (!pick) continue; // 들어갈 원판이 없음 → unplaced (호출자가 판정)
    used.set(pick.stock.id, (used.get(pick.stock.id) ?? 0) + 1);
    const bin = newBin(pick.stock, opts, pick.shortage);
    const pos = findPos(bin, p, k, choice);
    if (!pos) continue;
    place(bin, p, pos.idx, pos.rot, k, split);
    bins.push(bin);
  }
  return bins;
}

/** 채움률 낮은 원판을 더 싼 규격·남은 잔재로 옮길 수 있으면 교체 */
function downsize(bins: Bin[], stocks: NestStock[], opts: NestOptions, choice: RectChoice, split: SplitRule, byId: Map<string, NestPiece>): Bin[] {
  const usedCount = new Map<string, number>();
  for (const b of bins) usedCount.set(b.stock.id, (usedCount.get(b.stock.id) ?? 0) + 1);
  const out = [...bins];
  const order = out
    .map((b, i) => ({ i, fill: b.placements.reduce((s, p) => s + p.w * p.h, 0) / (b.stock.w * b.stock.h) }))
    .sort((a, b) => a.fill - b.fill);
  for (const { i } of order) {
    const bin = out[i];
    if (bin.stock.kind !== "SHEET") continue;
    const pieces = bin.placements.map((pl) => byId.get(pl.pieceId)!).sort((a, b) => b.w * b.h - a.w * a.h);
    const candidates = stocks
      .filter((s) => s.id !== bin.stock.id && (s.kind === "REMNANT" ? opts.useRemnants : true))
      .filter((s) => (s.kind === "REMNANT" ? 0 : s.unitCost) < bin.stock.unitCost)
      .filter((s) => (usedCount.get(s.id) ?? 0) < s.available)
      .sort((a, b) => (a.kind === "REMNANT" ? 0 : a.unitCost) - (b.kind === "REMNANT" ? 0 : b.unitCost));
    for (const s of candidates) {
      const trial = newBin(s, opts, false);
      let ok = true;
      for (const p of pieces) {
        const pos = findPos(trial, p, opts.kerfMm, choice);
        if (!pos) {
          ok = false;
          break;
        }
        place(trial, p, pos.idx, pos.rot, opts.kerfMm, split);
      }
      if (ok) {
        usedCount.set(bin.stock.id, (usedCount.get(bin.stock.id) ?? 1) - 1);
        usedCount.set(s.id, (usedCount.get(s.id) ?? 0) + 1);
        out[i] = trial;
        break;
      }
    }
  }
  return out;
}

/**
 * OPTIMIZED 배치 — 한 재질 그룹
 * 전역 최적해 보장 없음 (휴리스틱 다중 시도). 같은 입력·시드 → 같은 결과.
 */
export function nestOptimized(pieces: NestPiece[], stocks: NestStock[], opts: NestOptions): NestResult {
  const materialId = pieces[0]?.materialId ?? stocks[0]?.materialId ?? "";
  const valid = stocks.filter((s) => s.materialId === materialId);
  const placeable = pieces.filter((p) => valid.some((s) => fitsStock(p, s, opts)));
  const unplaced = pieces.filter((p) => !placeable.includes(p));
  const seed = opts.seed ?? hash32(JSON.stringify(placeable.map((p) => [p.w, p.h, p.rotatable])) + "|" + valid.map((s) => s.id + s.available).join(","));
  const n = placeable.length;
  const autoAttempts = n <= 60 ? 160 : n <= 200 ? 96 : n <= 500 ? 40 : 12;
  const maxAttempts = opts.maxAttempts ?? autoAttempts;
  const rnd = mulberry32(seed);
  const byId = new Map(placeable.map((p) => [p.id, p]));

  let best: { bins: Bin[]; score: number[]; desc: string } | null = null;
  let attempts = 0;
  const tryOrder = (order: NestPiece[], choice: RectChoice, split: SplitRule, pref: StockPref, label: string) => {
    attempts++;
    let bins = packAttempt(order, valid, opts, choice, split, pref);
    bins = downsize(bins, valid, opts, choice, split, byId);
    const stocksUsed = toUsed(bins, opts, (b) => realLeftovers(b, opts.kerfMm));
    const m = nestMetrics(stocksUsed, n);
    const sc = scoreOf(m, stocksUsed);
    if (!best || better(sc, best.score)) best = { bins, score: sc, desc: label };
  };

  outer: for (const sk of SORTS) {
    const order = [...placeable].sort((a, b) => sortKey(b, sk) - sortKey(a, sk));
    for (const c of CHOICES)
      for (const sp of SPLITS)
        for (const pf of PREFS) {
          if (attempts >= maxAttempts) break outer;
          tryOrder(order, c, sp, pf, `${sk}/${c}/${sp}/${pf}`);
        }
  }
  // 남은 예산: 면적순 정렬을 약간 흔든 무작위 재시작
  while (attempts < maxAttempts) {
    const jitter = placeable.map((p) => ({ p, k: p.w * p.h * (0.85 + rnd() * 0.3) }));
    jitter.sort((a, b) => b.k - a.k);
    const c = CHOICES[Math.floor(rnd() * CHOICES.length)];
    const sp = SPLITS[Math.floor(rnd() * SPLITS.length)];
    const pf = PREFS[Math.floor(rnd() * PREFS.length)];
    tryOrder(
      jitter.map((j) => j.p),
      c,
      sp,
      pf,
      `random/${c}/${sp}/${pf}`,
    );
  }

  const chosen = best as { bins: Bin[]; score: number[]; desc: string } | null;
  const usedStocks = chosen ? toUsed(chosen.bins, opts, (b) => realLeftovers(b, opts.kerfMm)) : [];
  return {
    algorithm: "OPTIMIZED",
    materialId,
    stocks: usedStocks,
    unplaced,
    metrics: nestMetrics(usedStocks, pieces.length),
    attempts,
    seed,
    strategy: chosen ? `Guillotine 다중시도 ${attempts}회 중 최선: ${chosen.desc}${opts.useRemnants ? " · 잔재 우선" : ""}` : "배치할 조각 없음",
  };
}

/**
 * BASELINE 배치 — 선반형 FFDH, 기본 규격 원판 1종(가장 큰 규격), 잔재 미사용.
 * 같은 kerf·trim·회전 허용 조건.
 */
export function nestBaseline(pieces: NestPiece[], stocks: NestStock[], opts: NestOptions): NestResult {
  const materialId = pieces[0]?.materialId ?? stocks[0]?.materialId ?? "";
  const sheets = stocks.filter((s) => s.materialId === materialId && s.kind === "SHEET").sort((a, b) => b.w * b.h - a.w * a.h);
  const sheet = sheets[0];
  const k = opts.kerfMm;
  const o = { ...opts, useRemnants: false };
  if (!sheet) return emptyResult("BASELINE", materialId, pieces);
  const trim = opts.trimMm;
  const W = sheet.w - 2 * trim + k;
  const H = sheet.h - 2 * trim + k;
  const placeable: { p: NestPiece; w: number; h: number; rot: boolean }[] = [];
  const unplaced: NestPiece[] = [];
  for (const p of pieces) {
    // 가로로 눕힘 (회전 허용 시 긴 변을 원판 가로 방향으로)
    let rot = p.rotatable && p.h > p.w;
    let w = rot ? p.h : p.w;
    let h = rot ? p.w : p.h;
    if (w + k > W || h + k > H) {
      if (p.rotatable && h + k <= W && w + k <= H) {
        rot = !rot;
        [w, h] = [h, w];
      } else {
        unplaced.push(p);
        continue;
      }
    }
    placeable.push({ p, w, h, rot });
  }
  placeable.sort((a, b) => b.h - a.h || b.w - a.w);

  interface Item {
    pieceId: string;
    ref: string;
    x: number;
    y: number;
    w: number;
    h: number;
    rotated: boolean;
  }
  interface Shelf {
    y: number;
    h: number;
    used: number;
    items: Item[];
  }
  interface SheetBin {
    shelves: Shelf[];
    nextY: number;
    shortage: boolean;
  }
  const bins: SheetBin[] = [];
  for (const it of placeable) {
    const pw = it.w + k;
    const ph = it.h + k;
    const item = (x: number, y: number): Item => ({ pieceId: it.p.id, ref: it.p.ref, x, y, w: it.w, h: it.h, rotated: it.rot });
    let placed = false;
    for (const b of bins) {
      for (const s of b.shelves) {
        if (s.used + pw <= W && ph <= s.h) {
          s.items.push(item(trim + s.used, trim + s.y));
          s.used += pw;
          placed = true;
          break;
        }
      }
      if (placed) break;
      if (b.nextY + ph <= H) {
        b.shelves.push({ y: b.nextY, h: ph, used: pw, items: [item(trim, trim + b.nextY)] });
        b.nextY += ph;
        placed = true;
        break;
      }
    }
    if (!placed) bins.push({ shelves: [{ y: 0, h: ph, used: pw, items: [item(trim, trim)] }], nextY: ph, shortage: bins.length + 1 > sheet.available });
  }

  const used: UsedStock[] = bins.map((b, i) => {
    const placements: Placement[] = b.shelves.flatMap((s) => s.items);
    // 남은 영역: 선반 오른쪽 · 선반 안 짧은 조각 위 · 마지막 선반 아래 (kerf 포함 좌표 → 실제 치수)
    const free: Rect[] = [];
    for (const s of b.shelves) {
      if (W - s.used > k) free.push({ x: trim + s.used, y: trim + s.y, w: W - s.used, h: s.h });
      for (const pl of s.items) {
        const ph = pl.h + k;
        if (s.h - ph > k) free.push({ x: pl.x, y: pl.y + ph, w: pl.w + k, h: s.h - ph });
      }
    }
    if (H - b.nextY > k) free.push({ x: trim, y: trim + b.nextY, w: W, h: H - b.nextY });
    const leftovers = free.map((r) => ({ x: r.x, y: r.y, w: r.w - k, h: r.h - k })).filter((r) => r.w > 0 && r.h > 0);
    return {
      seq: i + 1,
      kind: "SHEET" as const,
      stockId: sheet.id,
      materialId,
      w: sheet.w,
      h: sheet.h,
      trim,
      unitCost: sheet.unitCost,
      shortage: b.shortage,
      placements,
      leftovers,
      reusable: leftovers.filter((r) => isReusable(r, o.remnantRule)),
      productAreaM2: placements.reduce((s, p) => s + areaM2(p.w, p.h), 0),
    };
  });
  return {
    algorithm: "BASELINE",
    materialId,
    stocks: used,
    unplaced,
    metrics: nestMetrics(used, pieces.length),
    attempts: 1,
    seed: 0,
    strategy: `선반형 FFDH · 원판 ${sheet.w}×${sheet.h} 1종 · 잔재 미사용`,
  };
}

function emptyResult(algorithm: "OPTIMIZED" | "BASELINE", materialId: string, unplaced: NestPiece[]): NestResult {
  return { algorithm, materialId, stocks: [], unplaced, metrics: nestMetrics([], unplaced.length), attempts: 0, seed: 0, strategy: "사용 가능한 원판 없음" };
}

// ─────────────────────────────────────────────────────────────
// 자동 검증
// ─────────────────────────────────────────────────────────────

export interface NestIssue {
  code: "OUT_OF_BOUNDS" | "OVERLAP" | "ROTATION_NOT_ALLOWED" | "MATERIAL_MISMATCH" | "MISSING_PIECE" | "DUPLICATE_PIECE" | "SIZE_MISMATCH" | "REMNANT_REUSED" | "NOT_GUILLOTINE" | "REMNANT_OVERLAP" | "UNPLACED_BUT_FITS";
  message: string;
}

/**
 * 배치 결과 검증: 영역 초과 · 조각 간 중복(절단 여유 포함) · 회전 제한 · 재질 불일치 · 누락·중복 · 잔재 중복 사용 ·
 * Guillotine 절단 가능성 · 재사용 잔재가 조각과 겹치지 않는지 · 배치 못 한 조각이 정말 안 들어가는지.
 */
export function validateNest(result: NestResult, pieces: NestPiece[], stocks: NestStock[], opts: NestOptions, extraUsedRemnants: string[] = []): NestIssue[] {
  const issues: NestIssue[] = [];
  const k = opts.kerfMm;
  const byId = new Map(pieces.map((p) => [p.id, p]));
  const seen = new Map<string, number>();
  const remnantUse = new Map<string, number>();
  for (const id of extraUsedRemnants) remnantUse.set(id, (remnantUse.get(id) ?? 0) + 1);

  for (const s of result.stocks) {
    if (s.kind === "REMNANT") remnantUse.set(s.stockId, (remnantUse.get(s.stockId) ?? 0) + 1);
    const x0 = s.trim;
    const y0 = s.trim;
    const x1 = s.w - s.trim;
    const y1 = s.h - s.trim;
    for (const pl of s.placements) {
      seen.set(pl.pieceId, (seen.get(pl.pieceId) ?? 0) + 1);
      const p = byId.get(pl.pieceId);
      if (!p) continue;
      if (p.materialId !== s.materialId) issues.push({ code: "MATERIAL_MISMATCH", message: `${pl.pieceId}: 조각 재질 ${p.materialId} ≠ 원판 ${s.materialId}` });
      const straight = pl.w === p.w && pl.h === p.h;
      const turned = pl.w === p.h && pl.h === p.w;
      if (!straight && !turned) issues.push({ code: "SIZE_MISMATCH", message: `${pl.pieceId}: 배치 치수 ${pl.w}×${pl.h} ≠ 조각 ${p.w}×${p.h}` });
      if (!straight && turned && !p.rotatable) issues.push({ code: "ROTATION_NOT_ALLOWED", message: `${pl.pieceId}: 회전 금지 조각이 회전 배치됨` });
      if (pl.x < x0 || pl.y < y0 || pl.x + pl.w > x1 || pl.y + pl.h > y1)
        issues.push({ code: "OUT_OF_BOUNDS", message: `${pl.pieceId}: 원판 ${s.seq} 가용영역(${x0},${y0})-(${x1},${y1}) 초과 (${pl.x},${pl.y},${pl.w}×${pl.h})` });
    }
    // 조각 간 중복 (절단 여유 kerf 이상 떨어져 있어야 함)
    const pls = s.placements;
    for (let i = 0; i < pls.length; i++)
      for (let j = i + 1; j < pls.length; j++) {
        const a = pls[i];
        const b = pls[j];
        const apart = a.x + a.w + k <= b.x || b.x + b.w + k <= a.x || a.y + a.h + k <= b.y || b.y + b.h + k <= a.y;
        if (!apart) issues.push({ code: "OVERLAP", message: `원판 ${s.seq}: ${a.pieceId} ↔ ${b.pieceId} 겹침 또는 절단 여유 부족` });
      }
    // 재사용 잔재가 조각과 겹치지 않음
    for (const r of s.reusable) {
      if (r.x < x0 - 0.001 || r.y < y0 - 0.001 || r.x + r.w > x1 + 0.001 || r.y + r.h > y1 + 0.001) issues.push({ code: "OUT_OF_BOUNDS", message: `원판 ${s.seq}: 잔재 영역이 가용영역 밖` });
      for (const pl of pls) {
        const apart = pl.x + pl.w + k <= r.x + 0.001 || r.x + r.w + k <= pl.x + 0.001 || pl.y + pl.h + k <= r.y + 0.001 || r.y + r.h + k <= pl.y + 0.001;
        if (!apart) issues.push({ code: "REMNANT_OVERLAP", message: `원판 ${s.seq}: 잔재와 조각 ${pl.pieceId} 겹침` });
      }
    }
    if (!isGuillotine(pls.map((p) => ({ x: p.x, y: p.y, w: p.w + k, h: p.h + k }))))
      issues.push({ code: "NOT_GUILLOTINE", message: `원판 ${s.seq}: 직선 관통 절단으로 분리할 수 없는 배치` });
  }
  for (const [id, n] of remnantUse) if (n > 1) issues.push({ code: "REMNANT_REUSED", message: `잔재 ${id}가 ${n}번 사용됨` });
  const unplacedIds = new Set(result.unplaced.map((p) => p.id));
  for (const p of pieces) {
    const n = seen.get(p.id) ?? 0;
    if (n === 0 && !unplacedIds.has(p.id)) issues.push({ code: "MISSING_PIECE", message: `${p.id}: 배치되지 않음` });
    if (n > 1) issues.push({ code: "DUPLICATE_PIECE", message: `${p.id}: ${n}번 배치됨` });
  }
  for (const p of result.unplaced) {
    if (stocks.some((s) => s.materialId === p.materialId && fitsStock(p, s, opts))) issues.push({ code: "UNPLACED_BUT_FITS", message: `${p.id}: 들어갈 원판이 있는데 배치되지 않음` });
  }
  return issues;
}

/** 직사각형 집합이 관통 직선 절단만으로 하나씩 분리되는가 (재귀) */
export function isGuillotine(rects: Rect[]): boolean {
  if (rects.length <= 1) return true;
  const tryAxis = (axis: "x" | "y"): boolean => {
    const cuts = new Set<number>();
    for (const r of rects) cuts.add(axis === "x" ? r.x + r.w : r.y + r.h);
    for (const c of [...cuts].sort((a, b) => a - b)) {
      const left: Rect[] = [];
      const right: Rect[] = [];
      let crosses = false;
      for (const r of rects) {
        const lo = axis === "x" ? r.x : r.y;
        const hi = axis === "x" ? r.x + r.w : r.y + r.h;
        if (hi <= c + 1e-9) left.push(r);
        else if (lo >= c - 1e-9) right.push(r);
        else {
          crosses = true;
          break;
        }
      }
      if (crosses || !left.length || !right.length) continue;
      return isGuillotine(left) && isGuillotine(right);
    }
    return false;
  };
  return tryAxis("x") || tryAxis("y");
}
