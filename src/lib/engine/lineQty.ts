/**
 * 주문 줄 수량 계산 (순수 함수 · 단일 기준) — 부분 생산·부분 출하·잔여·추가 생산(재제작)의 정합성
 *
 * 단위: '제품 1개'(접합 유리는 판 여러 장이 1개). 재단·강화는 재질(판)별로 기록되고, 접합·검사·출하는 제품 단위다.
 * - 재단 양품(m): 재질 m 판을 제품 몇 개분 재단했나 · 재단 불량은 양품에 들어가지 않는다 (다시 재단 필요량에 이중 계산하지 않음)
 * - 강화(m): 재질 m 중 강화 대상 판 · 강화 불량은 그 재질 판만 다시 재단
 * - 접합·검사 불합격: 제품 1개가 통째로 못 쓰게 됨 → 모든 재질 판을 다시 재단
 * - 재단 필요(m) = 주문 수량 − 살아 있는 판(m) = 주문 수량 + 강화 불량(m) + 접합 불량 + 검사 불합격 − 재단 양품(m)
 * 재질 정보가 없는 기록(수기·이전 기록)은 모든 재질(강화는 강화 대상 재질)에 적용한다.
 * 강화로 실적은 판(ply) 단위로 들어올 수 있다(plies: true): 한 제품의 같은 재질 강화 판이 서로 다른 적재에 나뉘어도
 *   제품 수 = ⌊양품 판 ÷ 제품당 강화 판⌋, 다시 재단할 제품 수 = ⌈불량 판 ÷ 제품당 강화 판⌉ (재단은 제품 단위라 남는 판은 버림)
 */

export type PlyProcess = "TEMPER" | "HS" | "ANNEALED";
export interface Ply {
  materialId: string;
  process: PlyProcess;
}
export interface StageRec {
  stage: "CUT" | "TEMPER" | "LAMINATE";
  good: number;
  defect: number;
  materialId?: string | null;
  /** 수량이 판(ply) 단위인가 (강화로 적재 실적) — 아니면 제품 단위 */
  plies?: boolean;
}
export interface InspRec {
  passed: number;
  failed: number;
}

export interface LineQty {
  qty: number;
  laminated: boolean;
  needsTemper: boolean;
  mats: string[];
  temperMats: string[];
  cutGood: Record<string, number>;
  cutDef: Record<string, number>;
  temperGood: Record<string, number>;
  temperDef: Record<string, number>;
  lamGood: number;
  lamDef: number;
  passed: number;
  inspFailed: number;
  shipped: number;
  /** 제품 단위로 모두 재단된 개수 (재질 중 최소) */
  cutUnits: number;
  /** 강화까지 끝난 개수 (강화 대상 재질 중 최소 · 강화 없는 품목은 재단 개수) */
  temperedUnits: number;
  /** 검사 받을 수 있는 누적 개수 (마지막 필수 공정 양품) */
  ready: number;
  /** 아직 검사 안 한 개수 */
  inspectable: number;
  /** 재질별 다시/더 재단해야 할 개수 */
  needCut: Record<string, number>;
  needCutMax: number;
  /** 재질별 강화할 수 있는 판 수 (재단 양품 × 제품당 강화 판 − 이미 넣은 판) */
  temperCap: Record<string, number>;
  /** 재질별 제품당 강화 판 수 */
  temperPliesPerUnit: Record<string, number>;
  /** 재질별 강화로에 넣은 판 (양품·불량) */
  temperPlies: Record<string, { good: number; defect: number }>;
  /** 접합할 수 있는 개수 */
  lamCap: number;
  /** 불량 합계 (표시용: 재단·강화·접합·검사) */
  failedTotal: number;
  /** 출하 가능 (합격 − 출하) */
  shippable: number;
  /** 남은 주문 (주문 수량 − 출하) */
  remaining: number;
}

const add = (m: Record<string, number>, k: string, n: number) => (m[k] = (m[k] ?? 0) + n);
const minOf = (xs: number[]) => (xs.length ? Math.min(...xs) : 0);

export function lineQty(input: { qty: number; kind: string; plies: Ply[]; results: StageRec[]; inspections: InspRec[]; shipped?: number }): LineQty {
  const mats = [...new Set(input.plies.map((p) => p.materialId))];
  const temperMats = [...new Set(input.plies.filter((p) => p.process !== "ANNEALED").map((p) => p.materialId))];
  const laminated = input.kind === "LAMINATED";
  const needsTemper = temperMats.length > 0;
  const cutGood: Record<string, number> = {};
  const cutDef: Record<string, number> = {};
  const temperGood: Record<string, number> = {};
  const temperDef: Record<string, number> = {};
  // 제품 1개당 재질 m의 강화 판 수
  const tpu: Record<string, number> = {};
  for (const p of input.plies) if (p.process !== "ANNEALED") tpu[p.materialId] = (tpu[p.materialId] ?? 0) + 1;
  const goodPlies: Record<string, number> = {};
  const defPlies: Record<string, number> = {};
  for (const m of mats) cutGood[m] = cutDef[m] = 0;
  for (const m of temperMats) goodPlies[m] = defPlies[m] = 0;
  let lamGood = 0;
  let lamDef = 0;
  for (const r of input.results) {
    if (r.stage === "CUT") {
      for (const m of r.materialId && mats.includes(r.materialId) ? [r.materialId] : mats) {
        add(cutGood, m, r.good);
        add(cutDef, m, r.defect);
      }
    } else if (r.stage === "TEMPER") {
      for (const m of r.materialId && temperMats.includes(r.materialId) ? [r.materialId] : temperMats) {
        const k = r.plies ? 1 : tpu[m];
        add(goodPlies, m, r.good * k);
        add(defPlies, m, r.defect * k);
      }
    } else {
      lamGood += r.good;
      lamDef += r.defect;
    }
  }
  for (const m of temperMats) {
    temperGood[m] = Math.floor(goodPlies[m] / tpu[m]);
    temperDef[m] = Math.ceil(defPlies[m] / tpu[m]);
  }
  const passed = input.inspections.reduce((s, x) => s + x.passed, 0);
  const inspFailed = input.inspections.reduce((s, x) => s + x.failed, 0);
  const shipped = input.shipped ?? 0;
  const cutUnits = minOf(mats.map((m) => cutGood[m]));
  const temperedUnits = needsTemper ? minOf(temperMats.map((m) => temperGood[m])) : cutUnits;
  // 접합 전 양품: 강화 재질은 강화 양품, 비강화 재질은 재단 양품
  const preLam = minOf(mats.map((m) => (temperMats.includes(m) ? temperGood[m] : cutGood[m])));
  const ready = laminated ? lamGood : needsTemper ? temperedUnits : cutUnits;
  const needCut: Record<string, number> = {};
  for (const m of mats) needCut[m] = Math.max(0, input.qty + (temperDef[m] ?? 0) + lamDef + inspFailed - cutGood[m]);
  // 강화할 수 있는 판 수 (판 단위): 재단 양품 × 제품당 강화 판 − 이미 강화로에 넣은 판
  const temperCap: Record<string, number> = {};
  for (const m of temperMats) temperCap[m] = Math.max(0, cutGood[m] * tpu[m] - goodPlies[m] - defPlies[m]);
  const sum = (o: Record<string, number>) => Object.values(o).reduce((s, x) => s + x, 0);
  return {
    qty: input.qty,
    laminated,
    needsTemper,
    mats,
    temperMats,
    cutGood,
    cutDef,
    temperGood,
    temperDef,
    lamGood,
    lamDef,
    passed,
    inspFailed,
    shipped,
    cutUnits,
    temperedUnits,
    ready,
    inspectable: Math.max(0, ready - passed - inspFailed),
    needCut,
    needCutMax: Math.max(0, ...Object.values(needCut)),
    temperCap,
    temperPliesPerUnit: tpu,
    temperPlies: Object.fromEntries(temperMats.map((m) => [m, { good: goodPlies[m], defect: defPlies[m] }])),
    lamCap: laminated ? Math.max(0, preLam - lamGood - lamDef) : 0,
    failedTotal: sum(cutDef) + sum(temperDef) + lamDef + inspFailed,
    shippable: Math.max(0, passed - shipped),
    remaining: Math.max(0, input.qty - shipped),
  };
}

/** 정합성 위반 목록 (빈 배열이면 정상) — 기록이 어떤 순서로 쌓였든 항상 성립해야 하는 조건 */
export function lineViolations(q: LineQty, extra: { delivered?: number; planned?: Record<string, number> } = {}): string[] {
  const v: string[] = [];
  for (const m of q.temperMats) {
    const tp = q.temperPlies[m];
    if (tp.good + tp.defect > q.cutGood[m] * q.temperPliesPerUnit[m]) v.push(`강화 처리 판(${m}) ${tp.good + tp.defect} > 재단 양품 판 ${q.cutGood[m] * q.temperPliesPerUnit[m]}`);
  }
  if (q.laminated) {
    const preLam = Math.min(...q.mats.map((m) => (q.temperMats.includes(m) ? q.temperGood[m] : q.cutGood[m])));
    if (q.lamGood + q.lamDef > preLam) v.push(`접합 처리 ${q.lamGood + q.lamDef} > 접합 가능 ${preLam}`);
  }
  if (q.passed + q.inspFailed > q.ready) v.push(`검사 ${q.passed + q.inspFailed} > 검사 가능 ${q.ready}`);
  if (q.shipped > q.passed) v.push(`출하 ${q.shipped} > 합격 ${q.passed}`);
  if (q.shipped > q.qty) v.push(`출하 ${q.shipped} > 주문 ${q.qty}`);
  if (q.passed > q.qty) v.push(`합격 ${q.passed} > 주문 ${q.qty} (과잉 생산)`);
  if ((extra.delivered ?? 0) > q.shipped) v.push(`인수 ${extra.delivered} > 출하 ${q.shipped}`);
  for (const [m, n] of Object.entries(extra.planned ?? {})) if (n > (q.needCut[m] ?? 0)) v.push(`계획(${m}) ${n} > 재단 필요 ${q.needCut[m] ?? 0}`);
  for (const [k, x] of Object.entries({ ...q.cutGood, ...q.temperGood }).concat([["lam", q.lamGood], ["passed", q.passed], ["shipped", q.shipped]] as [string, number][])) if (x < 0 || !Number.isInteger(x)) v.push(`음수·비정수 수량 ${k}=${x}`);
  return v;
}
