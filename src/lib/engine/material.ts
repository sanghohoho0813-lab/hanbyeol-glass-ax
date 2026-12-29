/**
 * 원판 소요 — 확정된 주문 전체가 원판을 어떻게 나눠 쓰는지 계산한다.
 *
 * 왜: 견적·계획 한 건씩 보면 같은 원판 10장을 여러 주문이 저마다 "있다"고 센다. 주문을 급한 순서대로 줄 세워
 *     재고 → 입고 예정 → 새 발주 순으로 나눠 주면 (1) 언제 무엇이 몇 장 모자라는지 (2) 그 주문을 언제부터 만들 수 있는지가 나온다.
 *
 * 방식 (배치 엔진과 같은 규칙 · 시도 횟수만 줄인 근사):
 *  - 순서: 우선순위 → 약속일 → 주문 id (공정 일정과 같은 순서). 세워 둔 계획의 부족분도 같은 줄에 선다.
 *  - 양보: 어차피 다른 원판을 기다릴 주문이 잡은 재고는, 그 재고면 바로 시작할 수 있는 다른 주문에 넘긴다 (넘겨준 주문의 시작일은 그대로).
 *    같은 규격끼리 맞바꾸면 살 장수도 그대로다. 다른 규격 재고로 만들 수 있을 때는 그 주문만 다시 배치하므로 살 규격이 바뀔 수 있다.
 *  - 남은 재고·입고 예정이 있는 규격은 새로 사라고 하지 않는다 (양보로 바뀐 몫도 재고 → 입고 예정 → 발주 순으로 다시 채운다).
 *  - 주문마다 따로 재단한다고 보고 나눈다. 여러 주문을 한꺼번에 재단하면 더 적게 들 수 있어 '함께 재단' 장수는 cutTogether로 재질별로 따로 계산한다.
 *  - 등록된 원판 규격에 들어가지 않는 조각은 '맞는 규격 없음'으로 따로 센다 (모자라지 않는 것처럼 보이지 않게).
 *  - 값은 수량만 — 단가·금액은 다루지 않는다.
 *
 * 견적(새 주문을 끼워 넣기)·긴급 미리보기(순서 바꾸기)·출하 예상·소요 화면이 모두 이 계산 하나를 쓴다.
 */
import { addWorkdays, nextWorkday, prevWorkday, addDays } from "./calendar";
import type { FactoryConfig } from "./config";
import { nestOptimized, type NestOptions, type NestPiece, type NestStock } from "./nesting";
import type { RemnantStock, SheetSku } from "./types";

export interface MatDemand {
  orderId: string;
  priority: number;
  due?: string;
  materialId: string;
  pieces: NestPiece[];
}
/** 계획은 세웠지만 원판을 다 잡지 못한 장수 (순서는 함께 묶인 주문 중 가장 급한 것) */
export interface PlanShort {
  orderIds: string[];
  skuId: string;
  sheets: number;
  priority: number;
  due?: string;
}
export interface Incoming {
  id: string;
  skuId: string;
  qty: number;
  /** 입고 예정일 */
  date: string;
}
export interface SheetClaim {
  skuId: string;
  sheets: number;
  /** STOCK 재고 · INCOMING 입고 예정분 · ORDER 새로 발주해야 함 */
  from: "STOCK" | "INCOMING" | "ORDER";
  date: string;
  /** 한 계획으로 함께 묶인 다른 주문 (이 장수는 묶음 전체의 것) */
  sharedWith?: string[];
}
export interface OrderMaterial {
  orderId: string;
  claims: SheetClaim[];
  /** 원판이 다 모이는 날 (재고로 충분하면 null) */
  release: string | null;
  /** 새로 발주해야 하는 장수 */
  toOrder: number;
  /** 등록된 원판 규격에 들어가지 않는 조각 수 — 0보다 크면 시작일을 말할 수 없다 */
  unplaced: number;
  /** 늦게 들어올 발주를 기다리지 않고 오늘 새로 발주하면 시작할 수 있는 날 (더 빠를 때만) */
  releaseIfOrdered: string | null;
}
/** 한 번에 재단하는 묶음 (주문 한 재질, 또는 세워 둔 계획) */
interface Unit {
  orderIds: string[];
  materialId: string;
  claims: SheetClaim[];
  unplaced: number;
  /** 다시 배치해 볼 수 있는 것 (세워 둔 계획은 이미 배치가 정해져 있어 없음) */
  demand?: MatDemand;
  remnants?: RemnantStock[];
}
export interface MaterialPlan {
  orders: Map<string, OrderMaterial>;
  /** 규격별: 확정 주문 몫을 빼고 남은 재고 장수 */
  free: Record<string, number>;
  /** 확정 주문 몫을 빼고 남은 입고 예정분 */
  freeIncoming: Incoming[];
  /** 확정 주문이 쓰지 않는 잔재 */
  freeRemnants: RemnantStock[];
  /** 규격별 새 발주 필요 장수 (주문마다 따로 재단) */
  toOrder: { skuId: string; materialId: string; sheets: number }[];
  /** 맞는 원판 규격이 없는 주문 */
  noSheet: { orderId: string; materialId: string; pieces: number }[];
  units: Unit[];
}
export interface MaterialInput {
  demands: MatDemand[];
  planShorts: PlanShort[];
  skus: SheetSku[];
  /** 사용 중지했지만 세워 둔 계획이 아직 쓰는 규격 (새로 배치하지는 않는다) */
  retired?: SheetSku[];
  available: Record<string, number>;
  remnants: RemnantStock[];
  incoming: Incoming[];
  cfg: FactoryConfig;
  today: string;
}

const ATTEMPTS = 12;

function nestOf(cfg: FactoryConfig): NestOptions {
  return {
    kerfMm: cfg.cutting.kerfMm,
    trimMm: cfg.cutting.trimMm,
    remnantTrimMm: cfg.cutting.remnantTrimMm,
    remnantRule: { minShortMm: cfg.cutting.remnantMinShortMm, minLongMm: cfg.cutting.remnantMinLongMm, minAreaM2: cfg.cutting.remnantMinAreaM2 },
    useRemnants: true,
    allowShortage: true,
    maxAttempts: ATTEMPTS,
  };
}

/** n 근무일 앞 */
export function subWorkdays(d: string, n: number, cfg: Pick<FactoryConfig, "workdays" | "holidays">): string {
  let x = prevWorkday(d, cfg);
  for (let i = 0; i < n; i++) x = prevWorkday(addDays(x, -1), cfg);
  return x;
}

/** 지금 발주하면 들어오는 날 */
export const arrivalIfOrderedToday = (today: string, cfg: FactoryConfig) => addWorkdays(today, cfg.purchaseLeadDays, cfg);

/** 입고 예정분을 쓸 수 있는 날 — 휴무일이면 다음 근무일, 예정일이 지났는데 안 들어왔으면 빨라야 다음 근무일 */
export const usableOn = (date: string, today: string, cfg: FactoryConfig) => nextWorkday(date >= today ? date : addDays(today, 1), cfg);

const areaOf = (s: SheetSku | undefined) => (s ? s.widthMm * s.heightMm : 0);
const sumOf = <T>(xs: T[], f: (x: T) => number) => xs.reduce((t, x) => t + f(x), 0);
/** 재고는 언제든 쓸 수 있다 → 빈 문자열(가장 이른 날) */
const startOf = (c: SheetClaim) => (c.from === "STOCK" ? "" : c.date);

type Queued = { priority: number; due?: string } & ({ plan: PlanShort } | { demand: MatDemand });

export function planMaterials(input: MaterialInput): MaterialPlan {
  const { cfg, today, skus } = input;
  const free: Record<string, number> = {};
  for (const s of [...skus, ...(input.retired ?? [])]) free[s.id] = Math.max(0, input.available[s.id] ?? 0);
  const start: State = { free, incoming: byDate(input.incoming), remnants: input.remnants, units: [] };
  const queue: Queued[] = [
    ...input.planShorts.filter((p) => p.sheets > 0 && p.orderIds.length).map((plan): Queued => ({ priority: plan.priority, due: plan.due, plan })),
    ...input.demands.filter((d) => d.pieces.length).map((demand): Queued => ({ priority: demand.priority, due: demand.due, demand })),
  ];
  const key = (q: Queued) => ("plan" in q ? `0|${q.plan.orderIds.join(",")}|${q.plan.skuId}` : `1|${q.demand.orderId}|${q.demand.materialId}`);
  queue.sort((a, b) => a.priority - b.priority || (a.due ?? "9999").localeCompare(b.due ?? "9999") || key(a).localeCompare(key(b)));
  const end = allocate(start, queue, input);
  return summarize(end, input);
}

/**
 * 새 주문을 맨 뒤에 세워 본다 (견적의 '기존 주문에 영향 없이'). 앞 주문의 몫은 이미 나눈 결과를 그대로 쓴다 — 같은 배치를 다시 계산하지 않는다.
 */
export function addLast(base: MaterialPlan, demands: MatDemand[], input: MaterialInput): MaterialPlan {
  const start: State = { free: { ...base.free }, incoming: byDate(base.freeIncoming), remnants: base.freeRemnants, units: base.units.map((u) => ({ ...u, claims: u.claims.map((c) => ({ ...c })) })) };
  const end = allocate(start, demands.filter((d) => d.pieces.length).map((demand) => ({ priority: demand.priority, due: demand.due, demand })), input);
  return summarize(end, input);
}

interface State {
  free: Record<string, number>;
  incoming: Incoming[];
  remnants: RemnantStock[];
  units: Unit[];
}
const byDate = (xs: Incoming[]) => xs.filter((i) => i.qty > 0).map((i) => ({ ...i })).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
const nestStocks = (materialId: string, skus: SheetSku[], count: (skuId: string) => number, rems: RemnantStock[]): NestStock[] => [
  ...rems.filter((r) => r.materialId === materialId).map((r): NestStock => ({ kind: "REMNANT", id: r.id, materialId, w: r.widthMm, h: r.heightMm, unitCost: 0, available: 1 })),
  ...skus.filter((s) => s.materialId === materialId).map((s): NestStock => ({ kind: "SHEET", id: s.id, materialId, w: s.widthMm, h: s.heightMm, unitCost: s.unitCost, available: count(s.id) })),
];

/** 남은 것에서 가져온다: 재고 → 입고 예정(빠른 날부터) → 새 발주 */
function take(st: State, input: MaterialInput, orderDate: string, skuId: string, sheets: number): SheetClaim[] {
  const out: SheetClaim[] = [];
  let left = sheets;
  if (left > 0 && (st.free[skuId] ?? 0) > 0) {
    const t = Math.min(left, st.free[skuId]);
    st.free[skuId] -= t;
    left -= t;
    out.push({ skuId, sheets: t, from: "STOCK", date: input.today });
  }
  for (const inc of st.incoming) {
    if (left <= 0) break;
    if (inc.skuId !== skuId || inc.qty <= 0) continue;
    const t = Math.min(left, inc.qty);
    inc.qty -= t;
    left -= t;
    out.push({ skuId, sheets: t, from: "INCOMING", date: usableOn(inc.date, input.today, input.cfg) });
  }
  if (left > 0) out.push({ skuId, sheets: left, from: "ORDER", date: orderDate });
  return out;
}

function allocate(st: State, queue: Queued[], input: MaterialInput): State {
  const { cfg, today, skus } = input;
  const opts = nestOf(cfg);
  const orderDate = arrivalIfOrderedToday(today, cfg);
  const matOf = (skuId: string) => [...skus, ...(input.retired ?? [])].find((s) => s.id === skuId)?.materialId ?? "";
  const incomingOf = (skuId: string) => sumOf(st.incoming, (i) => (i.skuId === skuId ? i.qty : 0));
  const claim = (skuId: string, sheets: number) => take(st, input, orderDate, skuId, sheets);
  for (const q of queue) {
    if ("plan" in q) {
      st.units.push({ orderIds: q.plan.orderIds, materialId: matOf(q.plan.skuId), claims: claim(q.plan.skuId, q.plan.sheets), unplaced: 0 });
      continue;
    }
    const d = q.demand;
    const r = nestOptimized(d.pieces, nestStocks(d.materialId, skus, (id) => (st.free[id] ?? 0) + incomingOf(id), st.remnants), opts);
    const used = new Set(r.stocks.filter((s) => s.kind === "REMNANT").map((s) => s.stockId));
    const remnants = st.remnants.filter((x) => used.has(x.id));
    st.remnants = st.remnants.filter((x) => !used.has(x.id));
    st.units.push({ orderIds: [d.orderId], materialId: d.materialId, claims: Object.entries(r.metrics.sheetsBySku).flatMap(([skuId, n]) => claim(skuId, n)), unplaced: r.unplaced.length, demand: d, remnants });
  }
  yieldStock(st, input, orderDate);
  return st;
}

/**
 * 어차피 r일까지 기다릴 주문이 잡은 더 이른 원판을, 그것이면 r일보다 먼저 시작할 수 있는 주문의 r일 원판과 맞바꾼다.
 * 맞바꾸는 것뿐이라 총 장수는 그대로고, 넘겨준 주문은 원래 r일 이후에 시작하므로 늦어지지 않는다.
 */
function yieldStock(st: State, input: MaterialInput, orderDate: string) {
  const { units } = st;
  const byOrder = new Map<string, Unit[]>();
  for (const u of units) for (const id of u.orderIds) byOrder.set(id, [...(byOrder.get(id) ?? []), u]);
  const startOfOrder = (id: string) => byOrder.get(id)!.reduce((m, u) => u.claims.reduce((x, c) => (startOf(c) > x ? startOf(c) : x), u.unplaced && orderDate > m ? orderDate : m), "");
  if (byOrder.size < 2) return;
  for (const id of byOrder.keys()) {
    for (;;) {
      const r = startOfOrder(id);
      const mine = byOrder.get(id)!;
      if (!r || mine.some((u) => u.unplaced)) break;
      const swaps: { mine: Unit; claim: SheetClaim; from: Unit; give: SheetClaim; n: number }[] = [];
      const taken = new Map<SheetClaim, number>();
      let ok = true;
      for (const u of mine) {
        for (const c of u.claims.filter((x) => startOf(x) === r)) {
          let left = c.sheets;
          // 덜 급한 주문이 잡은 것부터
          for (const v of [...units].reverse()) {
            if (left <= 0) break;
            if (mine.includes(v) || v.orderIds.some((o) => startOfOrder(o) < r)) continue;
            for (const g of v.claims) {
              if (left <= 0) break;
              if (g.skuId !== c.skuId || startOf(g) >= r) continue;
              const n = Math.min(left, g.sheets - (taken.get(g) ?? 0));
              if (n <= 0) continue;
              taken.set(g, (taken.get(g) ?? 0) + n);
              swaps.push({ mine: u, claim: c, from: v, give: g, n });
              left -= n;
            }
          }
          if (left > 0) ok = false;
        }
      }
      if (!ok || !swaps.length) {
        if (renest(st, input, orderDate, mine, r, startOfOrder)) continue;
        break;
      }
      for (const s of swaps) {
        s.mine.claims.push({ ...s.give, sheets: s.n });
        s.from.claims.push({ ...s.claim, sheets: s.n });
        s.give.sheets -= s.n;
        s.claim.sheets -= s.n;
      }
      for (const u of units) u.claims = merge(u.claims);
    }
  }
}
/** 기다리는 주문을, 어차피 더 기다릴 주문들이 잡은 재고만으로 다시 배치해 본다 (규격이 달라도 된다). 전부 재고로 되면 넘겨받고 true */
function renest(st: State, input: MaterialInput, orderDate: string, mine: Unit[], r: string, startOfOrder: (id: string) => string): boolean {
  const u = mine.find((x) => x.claims.some((c) => startOf(c) === r));
  if (!u?.demand) return false;
  // 넘겨준 만큼은 오늘 새로 발주하는 것으로 바뀐다 → 그보다 일찍 시작할 주문의 것은 건드리지 않는다
  const floor = r > orderDate ? r : orderDate;
  const donors = st.units.filter((v) => !mine.includes(v) && v.materialId === u.materialId && v.orderIds.every((o) => startOfOrder(o) >= floor) && v.claims.some((c) => c.from === "STOCK"));
  if (!donors.length) return false;
  const pool: Record<string, number> = { ...st.free };
  for (const v of [u, ...donors]) for (const c of v.claims) if (c.from === "STOCK") pool[c.skuId] = (pool[c.skuId] ?? 0) + c.sheets;
  const rems = [...st.remnants, ...(u.remnants ?? [])];
  const n = nestOptimized(u.demand.pieces, nestStocks(u.materialId, input.skus, (id) => pool[id] ?? 0, rems), nestOf(input.cfg));
  const need = Object.entries(n.metrics.sheetsBySku).filter(([, k]) => k > 0);
  if (n.unplaced.length || need.some(([id, k]) => k > (pool[id] ?? 0))) return false;
  // 해 보고, 누구라도 시작일이 늦어지면 없던 일로 한다
  const before = new Map(st.units.flatMap((v) => v.orderIds).map((o) => [o, startOfOrder(o)]));
  const saved = { free: { ...st.free }, incoming: st.incoming.map((i) => ({ ...i })), remnants: st.remnants, claims: st.units.map((v) => v.claims.map((c) => ({ ...c }))), mine: u.remnants };
  // 원래 잡았던 것은 돌려놓고
  for (const c of u.claims) {
    if (c.from === "STOCK") st.free[c.skuId] = (st.free[c.skuId] ?? 0) + c.sheets;
    if (c.from !== "INCOMING") continue;
    let back = c.sheets;
    for (const src of input.incoming) {
      if (back <= 0) break;
      if (src.skuId !== c.skuId || usableOn(src.date, input.today, input.cfg) !== c.date) continue;
      const cur = st.incoming.find((i) => i.id === src.id);
      const t = Math.min(back, src.qty - (cur?.qty ?? 0));
      if (t <= 0) continue;
      if (cur) cur.qty += t;
      else st.incoming.push({ ...src, qty: t });
      back -= t;
    }
  }
  // 남은 재고 → 덜 급한 주문이 잡은 재고 순으로 넘겨받는다
  u.claims = [];
  for (const [skuId, k] of need) {
    let left = k;
    const own = Math.min(left, st.free[skuId] ?? 0);
    if (own > 0) st.free[skuId] -= own;
    left -= own;
    for (const v of [...donors].reverse()) {
      if (left <= 0) break;
      for (const g of v.claims.filter((c) => c.skuId === skuId && c.from === "STOCK")) {
        const t = Math.min(left, g.sheets);
        g.sheets -= t;
        left -= t;
        if (t > 0) v.claims.push({ skuId, sheets: t, from: "ORDER", date: orderDate });
      }
    }
    u.claims.push({ skuId, sheets: k, from: "STOCK", date: input.today });
  }
  const used = new Set(n.stocks.filter((x) => x.kind === "REMNANT").map((x) => x.stockId));
  u.remnants = rems.filter((x) => used.has(x.id));
  st.remnants = rems.filter((x) => !used.has(x.id));
  // 넘겨주고 비운 자리는 '새 발주'가 아니라 남은 재고·입고 예정부터 채운다 (돌려놓은 것이 남아 있는데 또 사라고 하지 않게)
  st.incoming.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  for (const v of st.units) v.claims = merge(v.claims.flatMap((c) => (c.from === "ORDER" ? take(st, input, orderDate, c.skuId, c.sheets) : [c])));
  if ([...before].every(([o, d]) => startOfOrder(o) <= d)) return true;
  st.free = saved.free;
  st.incoming = saved.incoming;
  st.remnants = saved.remnants;
  u.remnants = saved.mine;
  st.units.forEach((v, i) => (v.claims = saved.claims[i]));
  return false;
}
const RANK = { STOCK: 0, INCOMING: 1, ORDER: 2 } as const;
function merge(claims: SheetClaim[]): SheetClaim[] {
  const m = new Map<string, SheetClaim>();
  for (const c of claims) {
    if (c.sheets <= 0) continue;
    const k = `${c.skuId}|${c.from}|${c.date}`;
    const cur = m.get(k);
    if (cur) cur.sheets += c.sheets;
    else m.set(k, { ...c });
  }
  return [...m.values()].sort((a, b) => a.skuId.localeCompare(b.skuId) || RANK[a.from] - RANK[b.from] || a.date.localeCompare(b.date));
}

function summarize(st: State, input: MaterialInput): MaterialPlan {
  const { cfg, today } = input;
  const orderDate = arrivalIfOrderedToday(today, cfg);
  const orders = new Map<string, OrderMaterial>();
  for (const u of st.units)
    for (const id of u.orderIds) {
      const cur = orders.get(id) ?? { orderId: id, claims: [], release: null, toOrder: 0, unplaced: 0, releaseIfOrdered: null };
      const others = u.orderIds.filter((o) => o !== id);
      cur.claims.push(...u.claims.map((c) => (others.length ? { ...c, sharedWith: others } : { ...c })));
      cur.unplaced += u.unplaced;
      orders.set(id, cur);
    }
  for (const o of orders.values()) {
    const last = (f: (c: SheetClaim) => string) => o.claims.reduce((m, c) => (f(c) > m ? f(c) : m), o.unplaced ? orderDate : "");
    o.release = last(startOf) || null;
    o.toOrder = sumOf(o.claims, (c) => (c.from === "ORDER" ? c.sheets : 0));
    // 입고 예정일이 '오늘 발주하면 들어올 날'보다 늦으면, 따로 발주했을 때의 시작일도 함께 알려준다 (어느 쪽이 맞는지는 공급사 사정에 달려 있어 자동으로 고르지 않는다)
    const alt = last((c) => (c.from === "INCOMING" && c.date > orderDate ? orderDate : startOf(c)));
    o.releaseIfOrdered = o.release && alt < o.release ? alt : null;
  }
  const all = new Map([...input.skus, ...(input.retired ?? [])].map((s) => [s.id, s]));
  const need = new Map<string, number>();
  for (const u of st.units) for (const c of u.claims) if (c.from === "ORDER") need.set(c.skuId, (need.get(c.skuId) ?? 0) + c.sheets);
  return {
    orders,
    free: st.free,
    freeIncoming: st.incoming.filter((i) => i.qty > 0),
    freeRemnants: st.remnants,
    toOrder: [...need].map(([skuId, sheets]) => ({ skuId, materialId: all.get(skuId)?.materialId ?? "", sheets })).sort((a, b) => a.materialId.localeCompare(b.materialId) || a.skuId.localeCompare(b.skuId)),
    noSheet: st.units.filter((u) => u.unplaced).map((u) => ({ orderId: u.orderIds[0], materialId: u.materialId, pieces: u.unplaced })),
    units: st.units,
  };
}

/**
 * 같은 재질을 한꺼번에 재단한다면 새로 발주할 원판 구성 — 더 적게 들 때만 (규격이 바뀔 수 있어 규격별로 비교하지 않는다).
 * 계획 부족분은 이미 배치가 정해져 있어 재고·입고 예정에서 먼저 뺀다. 배치 계산이 무거워 소요 화면에서만 부른다.
 */
export function cutTogether(input: MaterialInput, separate: MaterialPlan["toOrder"]): { materialId: string; mix: { skuId: string; sheets: number }[] }[] {
  const { skus } = input;
  const all = new Map([...skus, ...(input.retired ?? [])].map((s) => [s.id, s]));
  const area = (mix: { skuId: string; sheets: number }[]) => sumOf(mix, (x) => x.sheets * areaOf(all.get(x.skuId)));
  const opts = nestOf(input.cfg);
  const planned = new Map<string, number>();
  for (const p of input.planShorts) if (p.orderIds.length && p.sheets > 0) planned.set(p.skuId, (planned.get(p.skuId) ?? 0) + p.sheets);
  const have = (id: string) => Math.max(0, input.available[id] ?? 0) + sumOf(input.incoming, (i) => (i.skuId === id ? Math.max(0, i.qty) : 0));
  const pool = (id: string) => Math.max(0, have(id) - (planned.get(id) ?? 0));
  const out: ReturnType<typeof cutTogether> = [];
  // 따로 재단해도 모자라지 않은 재질은 함께 재단해도 모자라지 않다
  for (const m of [...new Set(separate.map((x) => x.materialId))].sort()) {
    const ds = input.demands.filter((d) => d.materialId === m && d.pieces.length).sort((a, b) => a.orderId.localeCompare(b.orderId));
    if (ds.length < 2) continue;
    const r = nestOptimized(ds.flatMap((d) => d.pieces.map((p) => ({ ...p, id: `${d.orderId}:${p.id}` }))), nestStocks(m, skus, pool, input.remnants), opts);
    if (r.unplaced.length) continue;
    const mix = [...all.values()]
      .filter((s) => s.materialId === m)
      .map((s) => ({ skuId: s.id, sheets: Math.max(0, (r.metrics.sheetsBySku[s.id] ?? 0) - pool(s.id)) + Math.max(0, (planned.get(s.id) ?? 0) - have(s.id)) }))
      .filter((x) => x.sheets > 0);
    // 규격 구성이 달라질 수 있어 장수가 아니라 살 면적으로 비교한다. 근사 배치라 드물게 더 나쁘면 보여주지 않는다
    if (area(mix) < area(separate.filter((x) => x.materialId === m))) out.push({ materialId: m, mix });
  }
  return out;
}
