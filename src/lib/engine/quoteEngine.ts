/**
 * 지능형 견적·수주 판단 엔진
 *
 * 입력(유리 종류·규격·두께·수량·가공·희망납기·원재료 가격) → 실제 계산:
 *  1) 주문정보·제조가능성 검증 (rules)              → 차단/경고 + 근거
 *  2) 원판 배치: 일반 방식 vs 최적화 vs 잔재 활용     → 원판 수·활용률·잔재 (nesting, 자동검증)
 *  3) 강화로 적재: 공정·두께·코팅별 그룹             → 가동 횟수·사이클 (furnace)
 *  4) 원가 분해: 원판·가공·강화·접합·검사·물류·손실·간접 → 줄별 배분
 *  5) 통합 생산: 미착수 주문과 같이 만들면?            → 원판·가동 절감, 기존 주문 납기 영향
 *  6) 일정: 기존 계획 유지 / 납기순 재배치             → 출하 가능일·다른 주문 지연
 *  7) 수주 판단: 권장 / 조건부 / 재검토 / 불가 + 대안(가격·납기·통합·회전·잔재·분할)
 * 모든 단계는 calcSteps로 계산 근거를 남긴다. 같은 입력 → 같은 결과 (시드 고정).
 */
import { dayText } from "@/lib/shared/dateText";
import { costSourceLabel, DEMO_COST_PARAMS, GLASS_KG_PER_M2_MM, materialMap, type CostParams, type FactoryConfig } from "./config";
import { addLast, planMaterials, type MatDemand, type MaterialInput, type MaterialPlan, type OrderMaterial } from "./material";
import { planFurnace, loadShareByRef, type FurnacePiece, type FurnacePlan } from "./furnace";
import { nestBaseline, nestOptimized, validateNest, type NestOptions, type NestPiece, type NestResult, type NestStock } from "./nesting";
import { checkLines } from "./rules";
import { lineTitle, suggestFix, type FixNote, type SpecFix } from "./specFix";
import { compareSchedules, schedule, stageWork, type ItemSchedule, type RushImpact, type WorkItem } from "./schedule";
import { addWorkdays, promiseDateOf, workdaysBetween } from "./calendar";
import { ENGINE_VERSION, areaM2, hash32, round, type CalcStep, type LineSpec, type Material, type RemnantStock, type SheetSku, type Violation } from "./types";

export interface QuoteEngineInput {
  lines: LineSpec[];
  today: string;
  requestedDate?: string;
  /** 거래처 희망(목표) 공급가 합계 — 있으면 그 가격의 마진을 계산 */
  targetPrice?: number;
  /** 원재료 가격 입력 (재질 id → 원/m²). 원판 매입단가 대신 사용 */
  rawPricePerM2?: Record<string, number>;
  includeDelivery: boolean;
}

export interface MergeCandidate {
  orderId: string;
  caseNo: string;
  label: string;
  promisedDate?: string;
  lines: LineSpec[];
}

export interface EngineContext {
  cfg: FactoryConfig;
  cost: CostParams;
  materials: Material[];
  skus: SheetSku[];
  /** 원판 규격 id → 사용 가능 장수 (재고 − 예약) */
  sheetStock: Record<string, number>;
  /**
   * 확정 주문이 원판을 어떻게 나눠 쓰는지 — 부족·시작 가능일은 확정 주문 몫(재고·입고 예정·잔재)을 뺀 뒤 판단한다.
   * 없으면 다른 주문이 없는 것으로 본다. 원가 비교용 배치는 sheetStock 그대로.
   */
  material?: { input: MaterialInput; plan: MaterialPlan };
  remnants: RemnantStock[];
  /** 이미 확정된 주문의 남은 공정 작업 */
  openWork: WorkItem[];
  /** 아직 재단하지 않은 다른 주문 (통합 생산 후보) */
  mergeCandidates: MergeCandidate[];
  /** 통합 후보 납기 창 (근무일) */
  mergeWindowDays?: number;
}

export interface CostBreakdown {
  material: number;
  remnantCredit: number;
  cutting: number;
  drilling: number;
  edging: number;
  furnace: number;
  lamination: number;
  inspectPack: number;
  delivery: number;
  direct: number;
  breakage: number;
  overhead: number;
  total: number;
  sheets: number;
  loads: number;
  perLine: Record<string, number>;
}

export type Verdict = "RECOMMEND" | "CONDITIONAL" | "REVIEW" | "BLOCKED";

export interface Reason {
  code: string;
  level: "OK" | "INFO" | "WARN" | "RISK" | "BLOCK";
  text: string;
}

export interface Alternative {
  code: "PRICE_FLOOR" | "MERGE" | "DATE" | "REPRIORITIZE" | "ROTATION" | "REMNANT" | "SHORTAGE" | "SHEET_AGAIN" | "SPLIT" | "SPEC" | "SPEC_FIX" | "SPEC_PART";
  title: string;
  detail: string;
  /** 이 대안의 공급가 (있으면) */
  price?: number;
  saving?: number;
  shipDate?: string;
}

export interface MaterialNesting {
  materialId: string;
  materialName: string;
  pieces: number;
  baseline: NestResult;
  optimized: NestResult;
  withRemnants: NestResult;
  issues: string[];
}

export interface MergeAnalysis {
  candidates: { orderId: string; caseNo: string; label: string; promisedDate?: string; compatible: boolean; reason: string }[];
  applied: string[];
  standaloneSheets: number;
  mergedSheets: number;
  standaloneLoads: number;
  mergedLoads: number;
  standaloneCostAll: number;
  mergedCostAll: number;
  savingAll: number;
  /** 신규 주문 몫 원가 (면적 비중 배분) */
  newOrderMergedCost: number;
  newOrderSaving: number;
  mergedShipDate?: string;
  delayed: { caseNo: string; promisedDate?: string; shipDate: string; lateDays: number }[];
  feasible: boolean;
  nesting: { materialId: string; result: NestResult }[];
  furnace?: FurnacePlan;
}

export interface QuoteResult {
  engineVersion: string;
  inputDigest: string;
  configVersion: number;
  configStatus: string;
  costVersion: number;
  violations: Violation[];
  blocked: boolean;
  pieces: { total: number; productAreaM2: number; cutAreaM2: number; weightKg: number };
  nesting: MaterialNesting[];
  furnace: FurnacePlan;
  cost: { basis: "STANDALONE" | "MERGED"; standalone: CostBreakdown; merged?: CostBreakdown };
  price: {
    recommended: number;
    floor: number;
    vat: number;
    totalWithVat: number;
    lines: { key: string; label: string; qty: number; areaM2: number; unitPrice: number; amount: number; cost: number }[];
    estCost: number;
    estMarginRate: number;
    targetPrice?: number;
    marginAtTarget?: number;
  };
  schedule: {
    keepPlan: ItemSchedule;
    reprioritized: ItemSchedule;
    impacts: RushImpact[];
    shortage: { skuId: string; need: number; available: number; short: number; /** 부족분 중 이미 발주해 들어올 장수 (예전 계산 결과에는 없음) */ fromIncoming?: number; label?: string }[];
    releaseDate: string;
    /** 늦게 들어올 발주를 기다리지 않고 오늘 따로 발주했을 때의 출하일 (더 빠를 때만) */
    ifOrdered?: string;
    requestedDate?: string;
    overloaded: boolean;
  };
  merge: MergeAnalysis;
  decision: { verdict: Verdict; reasons: Reason[]; alternatives: Alternative[] };
  /** 제조 불가일 때만: 바꾸면 만들 수 있는 사양 (예전 계산 결과에는 없다) */
  fix?: QuoteFix;
  calcSteps: CalcStep[];
  limits: string[];
}

const won = (n: number) => Math.round(n);

function expandPieces(lines: LineSpec[], cfg: FactoryConfig, materials: Map<string, Material>, prefix = "") {
  const nest: NestPiece[] = [];
  const furnace: FurnacePiece[] = [];
  for (const l of lines) {
    const allow = cfg.cutting.cutAllowanceMm[l.edge] ?? 0;
    const cw = l.widthMm + allow;
    const ch = l.heightMm + allow;
    for (let q = 0; q < l.qty; q++)
      l.plies.forEach((ply, pi) => {
        const id = `${prefix}${l.key}#${q + 1}${l.plies.length > 1 ? `-p${pi + 1}` : ""}`;
        nest.push({ id, ref: `${prefix}${l.key}`, materialId: ply.materialId, w: cw, h: ch, rotatable: l.rotationAllowed });
        const m = materials.get(ply.materialId);
        if (ply.process !== "ANNEALED" && m) furnace.push({ id, ref: `${prefix}${l.key}`, process: ply.process, thicknessMm: m.thicknessMm, coated: m.coated, w: l.widthMm, h: l.heightMm });
      });
  }
  return { nest, furnace };
}

function nestOpts(cfg: FactoryConfig, useRemnants: boolean, n: number): NestOptions {
  return {
    kerfMm: cfg.cutting.kerfMm,
    trimMm: cfg.cutting.trimMm,
    remnantTrimMm: cfg.cutting.remnantTrimMm,
    remnantRule: { minShortMm: cfg.cutting.remnantMinShortMm, minLongMm: cfg.cutting.remnantMinLongMm, minAreaM2: cfg.cutting.remnantMinAreaM2 },
    useRemnants,
    allowShortage: true,
    maxAttempts: n > 1500 ? 4 : undefined,
  };
}

/** 재질별 m² 단가 (원재료 가격 입력 > 원가설정 > 원판 매입단가/면적) */
function pricePerM2(materialId: string, skus: SheetSku[], cost: CostParams, raw?: Record<string, number>): number {
  if (raw?.[materialId]) return raw[materialId];
  if (cost.sheetPricePerM2[materialId]) return cost.sheetPricePerM2[materialId];
  const s = skus.find((x) => x.materialId === materialId);
  return s ? s.unitCost / areaM2(s.widthMm, s.heightMm) : 0;
}

function stocksFor(materialId: string, ctx: EngineContext, raw: Record<string, number> | undefined, withRemnants: boolean, unlimited = false): NestStock[] {
  const ppm = pricePerM2(materialId, ctx.skus, ctx.cost, raw);
  const sheets: NestStock[] = ctx.skus
    .filter((s) => s.materialId === materialId)
    .map((s) => ({
      kind: "SHEET",
      id: s.id,
      materialId,
      w: s.widthMm,
      h: s.heightMm,
      unitCost: raw?.[materialId] || ctx.cost.sheetPricePerM2[materialId] ? won(ppm * areaM2(s.widthMm, s.heightMm)) : s.unitCost,
      available: unlimited ? Number.POSITIVE_INFINITY : ((withRemnants ? (ctx.material?.plan.free ?? ctx.sheetStock) : ctx.sheetStock)[s.id] ?? 0),
    }));
  const rems: NestStock[] = withRemnants
    ? (ctx.material?.plan.freeRemnants ?? ctx.remnants).filter((r) => r.materialId === materialId).map((r) => ({ kind: "REMNANT", id: r.id, materialId, w: r.widthMm, h: r.heightMm, unitCost: 0, available: 1 }))
    : [];
  return [...rems, ...sheets];
}

/** 원가 분해 (배치 결과 + 적재안 → 원) */
function costOf(
  lines: LineSpec[],
  nests: NestResult[],
  furnace: FurnacePlan,
  ctx: EngineContext,
  input: QuoteEngineInput,
  mats: Map<string, Material>,
  steps: CalcStep[] | null,
  label: string,
): CostBreakdown {
  const c = ctx.cost;
  const cfg = ctx.cfg;
  const perLine: Record<string, number> = {};
  const addL = (k: string, v: number) => (perLine[k] = (perLine[k] ?? 0) + v);
  const step = (lbl: string, formula: string, value: number, unit = "원", lineKey?: string) => steps?.push({ group: label, label: lbl, formula, value: round(value, 2), unit, lineKey });

  // 원판: 신규 원판 원가 − 재사용 잔재 환입. 줄별로 재단 면적 비중 배분
  let material = 0;
  let credit = 0;
  for (const n of nests) {
    const ppm = pricePerM2(n.materialId, ctx.skus, c, input.rawPricePerM2);
    const sheetCost = n.metrics.newSheetCost * (1 + (c.materialContingencyRate ?? 0));
    const cr = n.metrics.reusableRemnantAreaM2 * ppm * c.remnantCreditRate;
    material += sheetCost;
    credit += cr;
    step(`원판 ${mats.get(n.materialId)?.name ?? n.materialId}`, `신규 원판 ${n.metrics.newSheets}장 원가 합${c.materialContingencyRate ? ` × (1 + 보정 ${(c.materialContingencyRate * 100).toFixed(1)}%)` : ""}`, sheetCost);
    if (cr > 0) step(`잔재 환입 ${mats.get(n.materialId)?.name ?? n.materialId}`, `재사용 잔재 ${n.metrics.reusableRemnantAreaM2.toFixed(2)}m² × ${won(ppm).toLocaleString()}원/m² × ${c.remnantCreditRate}`, -cr);
    const areaByRef = new Map<string, number>();
    for (const s of n.stocks) for (const p of s.placements) areaByRef.set(p.ref, (areaByRef.get(p.ref) ?? 0) + p.w * p.h);
    const tot = [...areaByRef.values()].reduce((a, b) => a + b, 0) || 1;
    for (const [ref, a] of areaByRef) addL(ref, ((sheetCost - cr) * a) / tot);
  }

  let cutting = 0;
  let drilling = 0;
  let edging = 0;
  let lamination = 0;
  let inspect = 0;
  let kg = 0;
  for (const l of lines) {
    const a = areaM2(l.widthMm, l.heightMm);
    const per = (2 * (l.widthMm + l.heightMm)) / 1000;
    const plies = l.plies.length;
    const cut = c.cutPerPiece * l.qty * plies;
    const edge = c.edgePerM[l.edge] * per * l.qty * plies;
    const drill = (l.holes.length * c.holeEach + l.notches * c.notchEach + l.cutouts * c.cutoutEach) * l.qty * plies;
    let lam = 0;
    if (l.kind === "LAMINATED" && l.interlayer) {
      const layers = plies - 1;
      lam = c.interlayerPerM2[l.interlayer] * a * l.qty * layers + c.layupPerM2 * a * l.qty + ((a * l.qty) / cfg.laminating.autoclaveAreaM2) * c.autoclaveCycleCost;
      step("접합", `중간막 ${layers}층 × ${(a * l.qty).toFixed(2)}m² + 적층 + 오토클레이브 ${((a * l.qty) / cfg.laminating.autoclaveAreaM2).toFixed(2)}회분`, lam, "원", l.key);
    }
    const insp = c.inspectPackPerM2 * a * l.qty;
    const t = l.plies.reduce((s, p) => s + (mats.get(p.materialId)?.thicknessMm ?? 0), 0);
    kg += a * l.qty * t * GLASS_KG_PER_M2_MM;
    cutting += cut;
    edging += edge;
    drilling += drill;
    lamination += lam;
    inspect += insp;
    addL(l.key, cut + edge + drill + lam + insp);
    step("재단", `${l.qty * plies}조각 × ${c.cutPerPiece}원`, cut, "원", l.key);
    step("연마", `둘레 ${per.toFixed(2)}m × ${l.qty * plies}장 × ${c.edgePerM[l.edge]}원/m`, edge, "원", l.key);
    if (drill) step("구멍·따내기", `(구멍 ${l.holes.length} × ${c.holeEach} + 노치 ${l.notches} × ${c.notchEach} + 따내기 ${l.cutouts} × ${c.cutoutEach}) × ${l.qty * plies}`, drill, "원", l.key);
  }

  // 강화로: 가동 횟수 × 1회 원가(배강도 배수), 줄별 적재 면적 비중
  let furnaceCost = 0;
  const shares = loadShareByRef(furnace);
  for (const g of furnace.groups) {
    const unit = c.furnaceLoadCost * (g.process === "HS" ? c.hsLoadFactor : 1);
    const gc = unit * g.loads.length;
    furnaceCost += gc;
    step(`강화로 ${g.process === "HS" ? "배강도" : "강화"} ${g.thicknessMm}mm`, `${g.loads.length}회 × ${won(unit).toLocaleString()}원 (평균 적재율 ${g.loads.length ? Math.round((g.pieceAreaM2 / (g.loads.length * areaM2(cfg.furnace.bedLengthMm, cfg.furnace.bedWidthMm))) * 100) : 0}%)`, gc);
    for (const l of g.loads) {
      const total = l.placements.reduce((s, p) => s + p.w * p.h, 0) || 1;
      for (const p of l.placements) addL(p.ref, (unit * p.w * p.h) / total);
    }
  }
  void shares;

  const totalArea = lines.reduce((s, l) => s + areaM2(l.widthMm, l.heightMm) * l.qty, 0) || 1;
  const delivery = input.includeDelivery ? c.deliveryBase + c.deliveryPerKg * kg : 0;
  const packaging = c.packagingPerOrder;
  if (input.includeDelivery) step("물류", `기본 ${c.deliveryBase.toLocaleString()}원 + ${round(kg, 1)}kg × ${c.deliveryPerKg}원`, delivery);
  step("포장", `주문당 ${packaging.toLocaleString()}원`, packaging);
  for (const l of lines) addL(l.key, ((delivery + packaging) * areaM2(l.widthMm, l.heightMm) * l.qty) / totalArea);

  const direct = material - credit + cutting + drilling + edging + furnaceCost + lamination + inspect + packaging + delivery;
  const breakage = direct * c.breakageRate;
  const overhead = (direct + breakage) * c.overheadRate;
  const total = direct + breakage + overhead;
  step("직접원가", "원판 − 잔재환입 + 가공 + 강화 + 접합 + 검사·포장 + 물류", direct);
  step("파손·재작업 손실", `직접원가 × ${c.breakageRate * 100}%`, breakage);
  step("간접비", `(직접원가 + 손실) × ${c.overheadRate * 100}%`, overhead);
  step("총 예상원가", "직접원가 + 손실 + 간접비", total);
  const k = total / (direct || 1);
  for (const key of Object.keys(perLine)) perLine[key] = perLine[key] * k;

  return {
    material: won(material),
    remnantCredit: -won(credit),
    cutting: won(cutting),
    drilling: won(drilling),
    edging: won(edging),
    furnace: won(furnaceCost),
    lamination: won(lamination),
    inspectPack: won(inspect + packaging),
    delivery: won(delivery),
    direct: won(direct),
    breakage: won(breakage),
    overhead: won(overhead),
    total: won(total),
    sheets: nests.reduce((s, n) => s + n.metrics.newSheets, 0),
    loads: furnace.totalLoads,
    perLine,
  };
}

function nestAll(pieces: NestPiece[], ctx: EngineContext, raw: Record<string, number> | undefined, mode: "baseline" | "optimized" | "remnants", unlimited = false): NestResult[] {
  const byMat = new Map<string, NestPiece[]>();
  for (const p of pieces) {
    if (!byMat.has(p.materialId)) byMat.set(p.materialId, []);
    byMat.get(p.materialId)!.push(p);
  }
  return [...byMat.entries()]
    .sort()
    .map(([mid, list]) => {
      const st = stocksFor(mid, ctx, raw, mode === "remnants", unlimited);
      const o = nestOpts(ctx.cfg, mode === "remnants", list.length);
      return mode === "baseline" ? nestBaseline(list, st, o) : nestOptimized(list, st, o);
    });
}

/** seekFix: 제조 불가면 대안 사양까지 찾는다 (대안을 확인하는 안쪽 계산에서는 끈다) */
export function runQuoteEngine(input: QuoteEngineInput, ctx: EngineContext, seekFix = true): QuoteResult {
  const cfg = ctx.cfg;
  const mats = materialMap(ctx.materials);
  const steps: CalcStep[] = [];
  const violations = checkLines(input.lines, cfg, mats);
  const digest = hash32(JSON.stringify({ i: input, c: cfg.version, p: ctx.cost.version, s: ctx.sheetStock, r: ctx.remnants.map((r) => r.id), m: ctx.material && [ctx.material.plan.free, ctx.material.plan.freeIncoming, ctx.material.plan.freeRemnants.map((r) => r.id)] })).toString(16);
  const productAreaM2 = input.lines.reduce((s, l) => s + areaM2(l.widthMm, l.heightMm) * l.qty, 0);
  let blocked = violations.some((v) => v.severity === "BLOCK");

  const { nest: pieces, furnace: fPieces } = blocked ? { nest: [], furnace: [] } : expandPieces(input.lines, cfg, mats);
  const cutAreaM2 = pieces.reduce((s, p) => s + areaM2(p.w, p.h), 0);
  const weightKg = input.lines.reduce((s, l) => s + areaM2(l.widthMm, l.heightMm) * l.qty * l.plies.reduce((t, p) => t + (mats.get(p.materialId)?.thicknessMm ?? 0), 0) * GLASS_KG_PER_M2_MM, 0);
  steps.push({ group: "입력", label: "제품 면적", formula: "Σ 가로 × 세로 × 수량", value: round(productAreaM2, 3), unit: "m²" });
  steps.push({ group: "입력", label: "재단 면적", formula: "Σ (완성치수 + 연마 여유) × 판 수", value: round(cutAreaM2, 3), unit: "m²" });

  // ── 2) 원판 배치: 일반 방식 / 최적화(신규 원판) / 최적화 + 잔재 ──
  const base = blocked ? [] : nestAll(pieces, ctx, input.rawPricePerM2, "baseline");
  const opt = blocked ? [] : nestAll(pieces, ctx, input.rawPricePerM2, "optimized");
  const rem = blocked ? [] : nestAll(pieces, ctx, input.rawPricePerM2, "remnants");
  const nesting: MaterialNesting[] = opt.map((o, i) => {
    const list = pieces.filter((p) => p.materialId === o.materialId);
    const stocksO = stocksFor(o.materialId, ctx, input.rawPricePerM2, false);
    const stocksR = stocksFor(o.materialId, ctx, input.rawPricePerM2, true);
    const issues = [
      ...validateNest(base[i], list, stocksO, nestOpts(cfg, false, list.length)).map((x) => `일반: ${x.message}`),
      ...validateNest(o, list, stocksO, nestOpts(cfg, false, list.length)).map((x) => `최적화: ${x.message}`),
      ...validateNest(rem[i], list, stocksR, nestOpts(cfg, true, list.length)).map((x) => `잔재활용: ${x.message}`),
    ];
    return { materialId: o.materialId, materialName: mats.get(o.materialId)?.name ?? o.materialId, pieces: list.length, baseline: base[i], optimized: o, withRemnants: rem[i], issues };
  });
  for (const n of nesting) {
    steps.push({ group: "원판 배치", label: `${n.materialName} 일반 방식`, formula: n.baseline.strategy, value: n.baseline.metrics.newSheets, unit: "장" });
    steps.push({ group: "원판 배치", label: `${n.materialName} 최적화`, formula: n.optimized.strategy, value: n.optimized.metrics.newSheets, unit: "장" });
    steps.push({ group: "원판 배치", label: `${n.materialName} 활용률(최적화)`, formula: "제품 재단 면적 ÷ 사용 원판 면적", value: round(n.optimized.metrics.utilization * 100, 1), unit: "%" });
  }
  const unplacedIds = opt.flatMap((o) => o.unplaced.map((u) => u.id));
  if (unplacedIds.length) {
    blocked = true;
    violations.push({ code: "NO_SHEET_FITS", severity: "BLOCK", lineKey: unplacedIds[0].split("#")[0], message: `원판 규격보다 큰 조각 ${unplacedIds.length}장`, rule: "원판 규격 한계" });
  }
  const integrityIssues = nesting.flatMap((n) => n.issues);
  if (integrityIssues.length) {
    blocked = true;
    violations.push({ code: "NEST_INTEGRITY", severity: "BLOCK", lineKey: "-", message: `배치 자동검증 실패 ${integrityIssues.length}건 — 엔진 점검 필요`, rule: "배치 자동검증" });
  }

  // ── 3) 강화로 ──
  const furnace = planFurnace(fPieces, cfg);
  if (furnace.oversize.length) {
    blocked = true;
    violations.push({ code: "FURNACE_OVERSIZE", severity: "BLOCK", lineKey: furnace.oversize[0].split("#")[0], message: `강화로 베드보다 큰 조각 ${furnace.oversize.length}장`, rule: "강화로 베드 규격" });
  }
  for (const g of furnace.groups) steps.push({ group: "강화로", label: `${g.process === "HS" ? "배강도" : "강화"} ${g.thicknessMm}mm${g.coated ? " 코팅" : ""}`, formula: `${g.loads.length}회 × 사이클 ${g.cycleSec}초`, value: g.loads.length, unit: "회" });

  // ── 4) 원가 (개별 생산) ──
  const standalone = costOf(input.lines, opt, furnace, ctx, input, mats, steps, "원가(개별 생산)");

  // ── 5) 원판 부족 → 시작 가능일 (통합 생산도 원판이 와야 시작한다) ──
  const sheets = sheetPlan(input, ctx, pieces);
  const { release, shortage, releaseIfOrdered } = sheets;

  // ── 6) 통합 생산 · 일정 ──
  const merge = analyzeMerge(input, ctx, mats, opt, furnace, standalone, blocked, release);
  const newWork: WorkItem = { id: "NEW", caseNo: "신규", label: "이번 견적", due: input.requestedDate, priority: NEW_PRIORITY, release, stages: stageWork(input.lines, cfg, mats) };
  const existing = ctx.openWork;
  const keepRes = schedule([...existing.map((w) => ({ ...w })), { ...newWork, priority: 9 }], cfg, input.today, { keepOrder: false });
  const baseRes = schedule(existing, cfg, input.today);
  // 납기순으로 끼워 넣으면 일정뿐 아니라 원판도 다시 나눈다 (석 달 뒤 주문이 잡고 있는 재고를 급한 주문이 먼저 쓸 수 있다)
  const reRes = schedule([...existing.map((w) => ({ ...w, release: sheets.reprioritized ? (sheets.reprioritized.get(w.id)?.release ?? NOW) : w.release })), { ...newWork, release: sheets.reprioritized ? (sheets.reprioritized.get(NEW_ID)?.release ?? input.today) : release }], cfg, input.today);
  // 입고 예정이 늦으면: 기다리지 않고 오늘 따로 발주했을 때의 출하일
  const ifOrdered = releaseIfOrdered ? schedule([...existing.map((w) => ({ ...w })), { ...newWork, priority: 9, release: releaseIfOrdered }], cfg, input.today, { keepOrder: false }).items.find((i) => i.id === NEW_ID)!.shipDate : undefined;
  const impacts = compareSchedules(baseRes, reRes, cfg);
  const keepPlan = keepRes.items.find((i) => i.id === "NEW")!;
  const reprioritized = reRes.items.find((i) => i.id === "NEW")!;
  steps.push({ group: "일정", label: "기존 계획 유지 시 출하 가능일", formula: "기존 확정 주문 뒤에 공정별 일 용량 배정", value: 0, unit: keepPlan.shipDate });
  steps.push({ group: "일정", label: "납기순 재배치 시 출하 가능일", formula: "납기 빠른 순으로 전체 재배정", value: 0, unit: reprioritized.shipDate });

  // ── 원가 기준 결정 + 가격 ──
  const useMerged = merge.feasible && merge.newOrderSaving > 0 && (!input.requestedDate || (merge.mergedShipDate ?? "9999") <= input.requestedDate);
  const basisCost = useMerged ? merge.newOrderMergedCost : standalone.total;
  const c = ctx.cost;
  const target = c.targetMarginRate;
  const ratio = basisCost / (standalone.total || 1);
  const lineRows = input.lines.map((l) => {
    const lc = (standalone.perLine[l.key] ?? 0) * ratio;
    const unit = Math.ceil(lc / (1 - target) / l.qty / 10) * 10;
    return { key: l.key, label: l.label ?? l.key, qty: l.qty, areaM2: round(areaM2(l.widthMm, l.heightMm) * l.qty, 3), unitPrice: unit, amount: unit * l.qty, cost: won(lc) };
  });
  const recommended = lineRows.reduce((s, r) => s + r.amount, 0);
  const floor = Math.ceil(basisCost / (1 - c.floorMarginRate) / c.priceRounding) * c.priceRounding;
  const vat = Math.round(recommended * c.vatRate);
  const estMarginRate = recommended > 0 ? round((recommended - basisCost) / recommended, 4) : 0;
  const marginAtTarget = input.targetPrice ? round((input.targetPrice - basisCost) / input.targetPrice, 4) : undefined;
  steps.push({ group: "가격", label: "원가 기준", formula: useMerged ? `통합 생산 배분 원가 (${merge.applied.join(", ")})` : "개별 생산 원가", value: basisCost, unit: "원" });
  steps.push({ group: "가격", label: "적정 견적가", formula: `줄별 원가 ÷ (1 − 목표 마진 ${target * 100}%) → 단가 10원 올림 × 수량`, value: recommended, unit: "원" });
  steps.push({ group: "가격", label: "하한가", formula: `원가 ÷ (1 − 하한 마진 ${c.floorMarginRate * 100}%)`, value: floor, unit: "원" });
  if (input.targetPrice) steps.push({ group: "가격", label: "거래처 희망가 마진", formula: "(희망가 − 원가) ÷ 희망가", value: round((marginAtTarget ?? 0) * 100, 1), unit: "%" });

  // ── 7) 판단 ──
  const fix = blocked && seekFix ? fixFor(input, ctx, mats, violations) : undefined;
  const decision = decide({ fix, input, ctx, violations, blocked, standalone, merge, nesting, keepPlan, reprioritized, impacts, shortage, release, ifOrdered, recommended, floor, basisCost, marginAtTarget, useMerged, mats });

  return {
    engineVersion: ENGINE_VERSION,
    inputDigest: digest,
    configVersion: cfg.version,
    configStatus: cfg.status,
    costVersion: ctx.cost.version,
    violations,
    blocked: decision.verdict === "BLOCKED",
    pieces: { total: pieces.length, productAreaM2: round(productAreaM2, 3), cutAreaM2: round(cutAreaM2, 3), weightKg: round(weightKg, 1) },
    nesting,
    furnace,
    cost: { basis: useMerged ? "MERGED" : "STANDALONE", standalone, merged: merge.applied.length ? { ...standalone, total: merge.newOrderMergedCost } : undefined },
    price: { recommended, floor, vat, totalWithVat: recommended + vat, lines: lineRows, estCost: won(basisCost), estMarginRate, targetPrice: input.targetPrice, marginAtTarget },
    schedule: { keepPlan, reprioritized, impacts, shortage, releaseDate: release, ifOrdered, requestedDate: input.requestedDate, overloaded: keepRes.overloaded || reRes.overloaded },
    merge,
    decision,
    fix,
    calcSteps: steps,
    limits: [
      "원판 배치·강화로 적재는 휴리스틱 다중 탐색이며 전역 최적해를 보장하지 않습니다.",
      `제조조건 v${cfg.version}(${cfg.status === "CONFIRMED" ? "공장 확인" : "가설·데모 설정값"}) · 원가설정 v${ctx.cost.version}(${costSourceLabel(ctx.cost)}) 기준 계산입니다.`,
      "일정은 공정별 일 단위 용량 근사이며 준비교체·작업자 배치는 반영하지 않습니다.",
      "가격 기준은 재고 잔재를 쓰지 않는다고 보고 계산했습니다(보수적). 잔재 활용은 생산 확정 시 추가 절감입니다.",
      "향후 접수될 주문과의 통합 가능성은 가격에 반영하지 않습니다.",
    ],
  };
}

/** 고친 사양을 같은 재고·일정·원가로 다시 계산해, 실제로 만들 수 있을 때만 해결이라고 한다 */
function fixFor(input: QuoteEngineInput, ctx: EngineContext, mats: Map<string, Material>, violations: Violation[]): QuoteFix | undefined {
  // 우리 쪽 계산 오류(배치 자동검증 실패)는 거래처 사양으로 고칠 일이 아니다
  if (violations.some((v) => v.code === "NEST_INTEGRITY" || v.lineKey === "-")) return undefined;
  const f = suggestFix(input.lines, ctx.cfg, mats, violations.filter((v) => v.code === "NO_SHEET_FITS" || v.code === "FURNACE_OVERSIZE"));
  if (!f.solved) return f.changes.length || f.hints.length ? f : undefined;
  const re = runQuoteEngine({ ...input, lines: f.lines }, ctx, false);
  if (re.blocked) return { ...f, solved: false, hints: re.violations.filter((v) => v.severity === "BLOCK").map((v) => ({ lineKey: v.lineKey, text: v.message })) };
  const cautions = re.violations.filter((v) => v.severity === "WARN").map((v) => ({ lineKey: v.lineKey, text: v.message }));
  return { ...f, cautions, price: re.price.recommended, shipDate: promiseDateOf(re.schedule.keepPlan.shipDate, input.requestedDate, ctx.cfg), verdict: re.decision.verdict };
}

const NEW_ID = "NEW";
const NEW_PRIORITY = 5;
const NOW = "0000-00-00";

/** 이 견적의 원판: 확정 주문 뒤에 세웠을 때(기존 주문 영향 없음)와, 모자라면 납기순으로 끼워 넣었을 때 */
function sheetPlan(input: QuoteEngineInput, ctx: EngineContext, pieces: NestPiece[]) {
  const mats = materialMap(ctx.materials);
  const label = (id: string) => {
    const k = ctx.skus.find((x) => x.id === id);
    return k ? `${mats.get(k.materialId)?.name ?? k.materialId} ${k.widthMm}×${k.heightMm}` : id;
  };
  const base: MaterialInput = ctx.material?.input ?? { demands: [], planShorts: [], skus: ctx.skus, available: ctx.sheetStock, remnants: ctx.remnants, incoming: [], cfg: ctx.cfg, today: input.today };
  const plan = ctx.material?.plan ?? planMaterials(base);
  const demands: MatDemand[] = [...new Set(pieces.map((p) => p.materialId))].sort().map((materialId) => ({ orderId: NEW_ID, priority: NEW_PRIORITY, due: input.requestedDate, materialId, pieces: pieces.filter((p) => p.materialId === materialId) }));
  const mine: OrderMaterial | undefined = addLast(plan, demands, base).orders.get(NEW_ID);
  const by = new Map<string, { need: number; available: number; fromIncoming: number }>();
  for (const c of mine?.claims ?? []) {
    const x = by.get(c.skuId) ?? { need: 0, available: 0, fromIncoming: 0 };
    x.need += c.sheets;
    if (c.from === "STOCK") x.available += c.sheets;
    if (c.from === "INCOMING") x.fromIncoming += c.sheets;
    by.set(c.skuId, x);
  }
  const shortage = [...by].map(([skuId, x]) => ({ skuId, label: label(skuId), need: x.need, available: x.available, short: x.need - x.available, fromIncoming: x.fromIncoming })).filter((x) => x.short > 0);
  return {
    release: mine?.release ?? input.today,
    releaseIfOrdered: mine?.releaseIfOrdered ?? null,
    shortage,
    // 기다릴 원판이 없으면 순서를 바꿔도 원판 때문에 달라질 것이 없다
    reprioritized: mine?.release ? planMaterials({ ...base, demands: [...base.demands, ...demands] }).orders : null,
  };
}

function analyzeMerge(input: QuoteEngineInput, ctx: EngineContext, mats: Map<string, Material>, newOpt: NestResult[], newFurnace: FurnacePlan, standalone: CostBreakdown, blocked: boolean, release: string): MergeAnalysis {
  const cfg = ctx.cfg;
  const windowDays = ctx.mergeWindowDays ?? 5;
  const newMats = new Set(input.lines.flatMap((l) => l.plies.map((p) => p.materialId)));
  const anchor = input.requestedDate;
  const candidates = ctx.mergeCandidates.map((m) => {
    const shares = m.lines.some((l) => l.plies.some((p) => newMats.has(p.materialId)));
    if (!shares) return { orderId: m.orderId, caseNo: m.caseNo, label: m.label, promisedDate: m.promisedDate, compatible: false, reason: "같은 재질·두께 없음" };
    if (anchor && m.promisedDate && Math.abs(workdaysBetween(anchor, m.promisedDate, cfg)) > windowDays)
      return { orderId: m.orderId, caseNo: m.caseNo, label: m.label, promisedDate: m.promisedDate, compatible: false, reason: `납기 차이 ${Math.abs(workdaysBetween(anchor, m.promisedDate, cfg))}근무일 > ${windowDays}` };
    return { orderId: m.orderId, caseNo: m.caseNo, label: m.label, promisedDate: m.promisedDate, compatible: true, reason: "같은 재질·두께 · 납기 창 안" };
  });
  const chosen = ctx.mergeCandidates.filter((m) => candidates.find((c) => c.orderId === m.orderId)?.compatible).slice(0, 6);
  const empty: MergeAnalysis = {
    candidates,
    applied: [],
    standaloneSheets: standalone.sheets,
    mergedSheets: standalone.sheets,
    standaloneLoads: standalone.loads,
    mergedLoads: standalone.loads,
    standaloneCostAll: standalone.total,
    mergedCostAll: standalone.total,
    savingAll: 0,
    newOrderMergedCost: standalone.total,
    newOrderSaving: 0,
    delayed: [],
    feasible: false,
    nesting: [],
  };
  if (blocked || !chosen.length) return empty;

  // 같은 엔진·같은 조건(신규 원판만, 잔재 미사용)으로 "각자 생산 합" vs "통합 생산" 비교
  const sep = chosen.map((m) => {
    const ex = expandPieces(m.lines, cfg, mats, `${m.caseNo}:`);
    const n = nestAll(ex.nest, ctx, input.rawPricePerM2, "optimized", true);
    const f = planFurnace(ex.furnace, cfg);
    return { m, ex, n, f, cost: costOf(m.lines.map((l) => ({ ...l, key: `${m.caseNo}:${l.key}` })), n, f, ctx, { ...input, includeDelivery: false }, mats, null, "") };
  });
  const newEx = expandPieces(input.lines, cfg, mats);
  const allNest = [...newEx.nest, ...sep.flatMap((s) => s.ex.nest)];
  const allFurn = [...newEx.furnace, ...sep.flatMap((s) => s.ex.furnace)];
  const mNest = nestAll(allNest, ctx, input.rawPricePerM2, "optimized", true);
  const mFurn = planFurnace(allFurn, cfg);
  const allLines: LineSpec[] = [...input.lines, ...sep.flatMap((s) => s.m.lines.map((l) => ({ ...l, key: `${s.m.caseNo}:${l.key}` })))];
  const mergedCost = costOf(allLines, mNest, mFurn, ctx, { ...input, includeDelivery: false }, mats, null, "");
  // 신규 주문은 배송비를 따로 부담 (통합은 생산만)
  const deliveryNew = standalone.delivery * (1 + ctx.cost.breakageRate) * (1 + ctx.cost.overheadRate);
  const newShare = input.lines.reduce((s, l) => s + (mergedCost.perLine[l.key] ?? 0), 0) + deliveryNew;
  const standaloneAll = standalone.total + sep.reduce((s, x) => s + x.cost.total, 0);
  const mergedAll = mergedCost.total + deliveryNew;

  // 납기 영향: 후보 주문을 통합 묶음 하나로 바꿔 재일정
  const ids = new Set(chosen.map((m) => m.orderId));
  const others = ctx.openWork.filter((w) => !ids.has(w.id));
  const dues = [input.requestedDate, ...chosen.map((m) => m.promisedDate)].filter(Boolean) as string[];
  // 함께 만들려면 대상 주문의 원판까지 다 모여야 한다
  const start = ctx.openWork.filter((w) => ids.has(w.id)).reduce((m, w) => (w.release && w.release > m ? w.release : m), release);
  const mergedItem: WorkItem = { id: "MERGED", caseNo: "통합", label: "통합 생산", due: dues.sort()[0], priority: 5, release: start, stages: stageWork(allLines, cfg, mats, mFurn) };
  const res = schedule([...others, mergedItem], cfg, input.today);
  const ship = res.items.find((i) => i.id === "MERGED")!.shipDate;
  const delayed = chosen
    .filter((m) => m.promisedDate && ship > m.promisedDate)
    .map((m) => ({ caseNo: m.caseNo, promisedDate: m.promisedDate, shipDate: ship, lateDays: workdaysBetween(m.promisedDate!, ship, cfg) }));

  return {
    candidates,
    applied: chosen.map((m) => m.caseNo),
    standaloneSheets: standalone.sheets + sep.reduce((s, x) => s + x.cost.sheets, 0),
    mergedSheets: mergedCost.sheets,
    standaloneLoads: standalone.loads + sep.reduce((s, x) => s + x.cost.loads, 0),
    mergedLoads: mergedCost.loads,
    standaloneCostAll: won(standaloneAll),
    mergedCostAll: won(mergedAll),
    savingAll: won(standaloneAll - mergedAll),
    newOrderMergedCost: won(newShare),
    newOrderSaving: won(standalone.total - newShare),
    mergedShipDate: ship,
    delayed,
    feasible: delayed.length === 0 && standaloneAll - mergedAll > 0,
    nesting: mNest.map((n) => ({ materialId: n.materialId, result: n })),
    furnace: mFurn,
  };
  void newOpt;
  void newFurnace;
}

/** 제조 불가일 때: 바꾸면 만들 수 있는 사양과 그 사양의 추천가·출하일 (같은 엔진으로 다시 계산해 확인한 것) */
export interface QuoteFix extends SpecFix {
  price?: number;
  shipDate?: string;
  verdict?: Verdict;
  /** 만들 수는 있지만 보내기 전에 사람이 봐야 할 점 — 대안 사양에 남은 경고 */
  cautions?: FixNote[];
}

interface DecideArgs {
  fix?: QuoteFix;
  input: QuoteEngineInput;
  ctx: EngineContext;
  violations: Violation[];
  blocked: boolean;
  standalone: CostBreakdown;
  merge: MergeAnalysis;
  nesting: MaterialNesting[];
  keepPlan: ItemSchedule;
  reprioritized: ItemSchedule;
  impacts: RushImpact[];
  shortage: { skuId: string; label: string; need: number; available: number; short: number; fromIncoming: number }[];
  release: string;
  /** 늦게 들어올 발주를 기다리지 않고 오늘 따로 발주했을 때의 출하일 */
  ifOrdered?: string;
  recommended: number;
  floor: number;
  basisCost: number;
  marginAtTarget?: number;
  useMerged: boolean;
  mats: Map<string, Material>;
}

function decide(a: DecideArgs): { verdict: Verdict; reasons: Reason[]; alternatives: Alternative[] } {
  const reasons: Reason[] = [];
  const alts: Alternative[] = [];
  const c = a.ctx.cost;
  const cfg = a.ctx.cfg;
  const blocks = a.violations.filter((v) => v.severity === "BLOCK");
  const warns = a.violations.filter((v) => v.severity === "WARN");
  if (a.blocked) {
    for (const b of blocks) reasons.push({ code: b.code, level: "BLOCK", text: `${b.lineKey !== "-" ? `${lineTitle(b.lineKey)} · ` : ""}${b.message}` });
    const f = a.fix;
    const say = (xs: { lineKey: string; text: string }[]) => xs.map((x) => `${lineTitle(x.lineKey)} · ${x.text}`).join(" / ");
    if (f?.solved) alts.push({ code: "SPEC_FIX", title: "이렇게 바꾸면 만들 수 있습니다", detail: say(f.changes), price: f.price, shipDate: f.shipDate });
    else if (f?.changes.length) alts.push({ code: "SPEC_PART", title: "바꿀 수 있는 것", detail: say(f.changes) });
    if (f?.hints.length) alts.push({ code: "SPEC", title: "사람이 정해야 하는 것", detail: say(f.hints) });
    if (!alts.length) alts.push({ code: "SPEC", title: "사양 변경 필요", detail: "이 조건은 승인으로 넘길 수 없습니다. 치수·두께·구멍 위치를 바꿔 다시 계산하세요." });
    return { verdict: "BLOCKED", reasons, alternatives: alts };
  }
  let level: Verdict = "RECOMMEND";
  const lower = (v: Verdict) => {
    const rank: Record<Verdict, number> = { RECOMMEND: 0, CONDITIONAL: 1, REVIEW: 2, BLOCKED: 3 };
    if (rank[v] > rank[level]) level = v;
  };
  reasons.push({ code: "FEASIBLE", level: "OK", text: `제조가능성 검증 통과 (차단 0건${warns.length ? ` · 경고 ${warns.length}건` : ""})` });
  for (const w of warns) {
    reasons.push({ code: w.code, level: "WARN", text: `${lineTitle(w.lineKey)} · ${w.message}` });
    lower("CONDITIONAL");
  }
  const marginRate = a.recommended > 0 ? (a.recommended - a.basisCost) / a.recommended : 0;
  reasons.push({ code: "MARGIN", level: "OK", text: `적정가 ${a.recommended.toLocaleString()}원 · 예상원가 ${Math.round(a.basisCost).toLocaleString()}원 · 마진 ${(marginRate * 100).toFixed(1)}% (${a.useMerged ? "통합 생산" : "개별 생산"} 기준)` });
  if (a.marginAtTarget !== undefined && a.input.targetPrice) {
    if (a.marginAtTarget < c.floorMarginRate) {
      reasons.push({ code: "TARGET_BELOW_FLOOR", level: "RISK", text: `거래처 희망가 ${a.input.targetPrice.toLocaleString()}원의 마진 ${(a.marginAtTarget * 100).toFixed(1)}% < 하한 ${c.floorMarginRate * 100}%` });
      lower("REVIEW");
    } else if (a.marginAtTarget < c.targetMarginRate) {
      reasons.push({ code: "TARGET_BELOW_GOAL", level: "WARN", text: `거래처 희망가 마진 ${(a.marginAtTarget * 100).toFixed(1)}% — 목표 ${c.targetMarginRate * 100}% 미만, 하한 이상` });
      lower("CONDITIONAL");
    } else reasons.push({ code: "TARGET_OK", level: "OK", text: `거래처 희망가 마진 ${(a.marginAtTarget * 100).toFixed(1)}% ≥ 목표` });
  }
  // 납기
  const req = a.input.requestedDate;
  if (req) {
    if (a.keepPlan.shipDate <= req) reasons.push({ code: "DATE_OK", level: "OK", text: `희망 출하일 ${dayText(req)}까지 가능 — 기존 계획을 그대로 두고 ${dayText(a.keepPlan.shipDate)} 출하` });
    else if (a.reprioritized.shipDate <= req) {
      const late = a.impacts.filter((i) => i.becameLate);
      reasons.push({ code: "DATE_REPRIORITIZE", level: late.length ? "RISK" : "WARN", text: `희망 출하일 ${dayText(req)}은 재배치해야 가능 (${dayText(a.reprioritized.shipDate)}) · 다른 주문 지연 ${a.impacts.length}건${late.length ? ` (약속일 초과 ${late.length}건)` : ""}` });
      alts.push({ code: "REPRIORITIZE", title: "생산 순서 재배치", detail: a.impacts.length ? a.impacts.slice(0, 4).map((i) => `${i.caseNo} ${dayText(i.before)} → ${dayText(i.after)}`).join(" · ") : "다른 주문 영향 없음", shipDate: a.reprioritized.shipDate });
      lower(late.length ? "REVIEW" : "CONDITIONAL");
    } else {
      reasons.push({ code: "DATE_INFEASIBLE", level: "RISK", text: `희망 출하일 ${dayText(req)} 불가 — 가장 빠른 출하 ${dayText(a.reprioritized.shipDate)}` });
      lower("REVIEW");
    }
    if (a.keepPlan.shipDate > req) alts.push({ code: "DATE", title: "출하일 조정", detail: `${dayText(a.keepPlan.shipDate)}로 조정하면 기존 주문에 영향 없이 생산 가능합니다.`, shipDate: a.keepPlan.shipDate });
  } else reasons.push({ code: "DATE_NONE", level: "INFO", text: `희망 출하일 없음 — 가장 빠른 출하 가능일 ${dayText(a.keepPlan.shipDate)}` });
  // 재고
  if (a.shortage.length) {
    const sum = (f: (x: { short: number; fromIncoming: number }) => number) => a.shortage.reduce((s, x) => s + f(x), 0);
    const buy = a.shortage.filter((x) => x.short > x.fromIncoming);
    const list = (xs: typeof a.shortage, f: (x: (typeof a.shortage)[number]) => number) => xs.map((x) => `${x.label} ${f(x)}장`).join(", ");
    const inc = sum((x) => x.fromIncoming);
    reasons.push({ code: "SHORTAGE", level: "WARN", text: `원판 재고 부족 ${sum((x) => x.short)}장 (${list(a.shortage, (x) => x.short)}) — 확정된 다른 주문 몫을 뺀 재고 기준 · ${inc ? `이미 발주한 원판 ${inc}장 사용 · ` : ""}${dayText(a.release)}부터 시작 가능` });
    if (buy.length) alts.push({ code: "SHORTAGE", title: "원판 발주 필요", detail: `${list(buy, (x) => x.short - x.fromIncoming)} 발주 → 오늘 발주하면 ${cfg.purchaseLeadDays}근무일 뒤 입고로 계산` });
    if (a.ifOrdered && a.ifOrdered < a.keepPlan.shipDate)
      alts.push({ code: "SHEET_AGAIN", title: "원판 따로 발주", detail: `이미 낸 발주의 입고 예정일이 늦습니다. 기다리지 않고 오늘 ${inc}장을 따로 발주해 ${cfg.purchaseLeadDays}근무일 안에 받을 수 있으면 더 일찍 출하합니다 — 공급사에 재고를 먼저 확인하세요.`, shipDate: a.ifOrdered });
    lower("CONDITIONAL");
  }
  if (a.useMerged) reasons.push({ code: "MERGE_BASIS", level: "INFO", text: `통합 생산(${a.merge.applied.join(", ")}) 기준 원가 — 대상 주문이 취소·변경되면 발주 확정 시 원가를 다시 계산합니다` });
  // 대안: 하한가
  alts.unshift({ code: "PRICE_FLOOR", title: "최저 제안가 (하한 마진)", detail: `${Math.round(a.basisCost).toLocaleString()}원 원가에 하한 마진 ${c.floorMarginRate * 100}% → ${a.floor.toLocaleString()}원`, price: a.floor });
  // 대안: 통합 생산
  if (a.merge.applied.length && a.merge.savingAll > 0) {
    const mergedPrice = Math.ceil(a.merge.newOrderMergedCost / (1 - c.targetMarginRate) / c.priceRounding) * c.priceRounding;
    alts.push({
      code: "MERGE",
      title: a.merge.delayed.length ? "통합 생산 (납기 조정 필요)" : "통합 생산",
      detail: `${a.merge.applied.join(", ")}와 함께 생산 → 원판 ${a.merge.standaloneSheets}→${a.merge.mergedSheets}장 · 강화로 ${a.merge.standaloneLoads}→${a.merge.mergedLoads}회 · 전체 ${a.merge.savingAll.toLocaleString()}원 절감 (이 주문 몫 ${a.merge.newOrderSaving.toLocaleString()}원)${a.merge.delayed.length ? ` · ${a.merge.delayed.map((d) => `${d.caseNo} ${d.lateDays}일 지연`).join(", ")}` : ""}`,
      price: mergedPrice,
      saving: a.merge.newOrderSaving,
      shipDate: a.merge.mergedShipDate,
    });
  }
  // 대안: 회전 허용
  const fixed = a.input.lines.filter((l) => !l.rotationAllowed);
  if (fixed.length) {
    const freeLines = a.input.lines.map((l) => ({ ...l, rotationAllowed: true }));
    const ex = expandPieces(freeLines, cfg, a.mats);
    const n = nestAll(ex.nest, a.ctx, a.input.rawPricePerM2, "optimized");
    const before = a.nesting.reduce((s, x) => s + x.optimized.metrics.newSheetCost, 0);
    const after = n.reduce((s, x) => s + x.metrics.newSheetCost, 0);
    if (after < before)
      alts.push({ code: "ROTATION", title: "회전 배치 허용", detail: `결 방향 지정이 없어도 되는 품목(${fixed.map((l) => lineTitle(l.key)).join(", ")})의 회전을 허용하면 원판 원가 ${(before - after).toLocaleString()}원 절감`, saving: before - after });
  }
  // 대안: 재고 잔재
  const remSave = a.nesting.reduce((s, x) => s + (x.optimized.metrics.newSheetCost - x.withRemnants.metrics.newSheetCost), 0);
  const remUsed = a.nesting.reduce((s, x) => s + x.withRemnants.metrics.remnantsUsed, 0);
  if (remSave > 0) alts.push({ code: "REMNANT", title: "재고 잔재 활용", detail: `잔재 ${remUsed}장 사용 시 신규 원판 원가 ${remSave.toLocaleString()}원 추가 절감 (생산 확정 시 잔재 예약)`, saving: remSave });
  // 대안: 분할 출하
  if (req && a.keepPlan.shipDate > req && a.input.lines.reduce((s, l) => s + l.qty, 0) >= 20)
    alts.push({ code: "SPLIT", title: "분할 출하", detail: "수량을 나눠 1차분을 희망일에 맞추는 조건을 협의할 수 있습니다 (분할 시 재계산 필요)." });

  if (a.ctx.cfg.status !== "CONFIRMED") reasons.push({ code: "CONFIG_HYPOTHESIS", level: "INFO", text: "제조조건·원가 설정이 가설(데모 설정값) 상태 — 공장 확인 전 결과는 참고용" });
  return { verdict: level, reasons, alternatives: alts };
}

/** 기본 원가 설정 (테스트·데모용 재노출) */
export const DEFAULT_COST = DEMO_COST_PARAMS;
