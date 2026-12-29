/**
 * 원판 소요 — 확정된 주문 전체가 원판을 어떻게 나눠 쓰는지 계산한다.
 *
 * 왜: 견적·계획 한 건씩 보면 같은 원판 10장을 여러 주문이 저마다 "있다"고 센다. 주문을 급한 순서대로 줄 세워
 *     재고 → 입고 예정 → 새 발주 순으로 나눠 주면 (1) 언제 무엇이 몇 장 모자라는지 (2) 그 주문을 언제부터 만들 수 있는지가 나온다.
 *
 * 방식 (배치 엔진과 같은 규칙 · 시도 횟수만 줄인 근사):
 *  - 순서: 우선순위 → 약속일 → 주문 id (공정 일정과 같은 순서)
 *  - 주문마다 따로 재단한다고 보고 나눈다. 여러 주문을 한꺼번에 재단하면 더 적게 들 수 있어 '함께 재단' 장수를 따로 계산해 함께 보여준다.
 *  - 원판 규격은 배치 엔진이 고른다. 값은 수량만 — 단가·금액은 다루지 않는다.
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
/** 계획은 세웠지만 원판을 다 잡지 못한 장수 */
export interface PlanShort {
  orderIds: string[];
  skuId: string;
  sheets: number;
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
}
export interface OrderMaterial {
  orderId: string;
  claims: SheetClaim[];
  /** 원판이 다 모이는 날 (재고로 충분하면 null) */
  release: string | null;
  /** 새로 발주해야 하는 장수 */
  toOrder: number;
}
export interface MaterialPlan {
  orders: Map<string, OrderMaterial>;
  /** 규격별: 확정 주문 몫을 빼고 남은 재고 장수 */
  free: Record<string, number>;
  /** 확정 주문 몫을 빼고 남은 입고 예정분 */
  freeIncoming: Incoming[];
  /** 규격별 새 발주 필요 장수 — 주문마다 따로 재단 / 한꺼번에 재단 */
  toOrder: { skuId: string; materialId: string; separate: number; together: number }[];
}
export interface MaterialInput {
  demands: MatDemand[];
  planShorts: PlanShort[];
  skus: SheetSku[];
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

/** 입고 예정분을 쓸 수 있는 날 — 예정일이 지났는데 안 들어왔으면 빨라야 다음 근무일 */
export const usableOn = (date: string, today: string, cfg: FactoryConfig) => (date > today ? nextWorkday(date, cfg) : addWorkdays(today, 1, cfg));

export function planMaterials(input: MaterialInput): MaterialPlan {
  const { cfg, today, skus } = input;
  const opts = nestOf(cfg);
  const free: Record<string, number> = {};
  for (const s of skus) free[s.id] = Math.max(0, input.available[s.id] ?? 0);
  const incoming = input.incoming.filter((i) => i.qty > 0).map((i) => ({ ...i })).sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  const orders = new Map<string, OrderMaterial>();
  const separate: Record<string, number> = {};
  const usedRemnants = new Set<string>();
  const orderDate = arrivalIfOrderedToday(today, cfg);

  const claim = (orderIds: string[], skuId: string, sheets: number, allowStock: boolean) => {
    const out: SheetClaim[] = [];
    let left = sheets;
    if (allowStock && left > 0 && (free[skuId] ?? 0) > 0) {
      const t = Math.min(left, free[skuId]);
      free[skuId] -= t;
      left -= t;
      out.push({ skuId, sheets: t, from: "STOCK", date: today });
    }
    for (const inc of incoming) {
      if (left <= 0) break;
      if (inc.skuId !== skuId || inc.qty <= 0) continue;
      const t = Math.min(left, inc.qty);
      inc.qty -= t;
      left -= t;
      out.push({ skuId, sheets: t, from: "INCOMING", date: usableOn(inc.date, today, cfg) });
    }
    if (left > 0) {
      separate[skuId] = (separate[skuId] ?? 0) + left;
      out.push({ skuId, sheets: left, from: "ORDER", date: orderDate });
    }
    for (const id of orderIds) {
      const cur = orders.get(id) ?? { orderId: id, claims: [], release: null, toOrder: 0 };
      cur.claims.push(...out);
      for (const c of out) {
        if (c.from === "STOCK") continue;
        if (!cur.release || c.date > cur.release) cur.release = c.date;
        if (c.from === "ORDER") cur.toOrder += c.sheets;
      }
      orders.set(id, cur);
    }
  };

  // 1) 이미 세운 계획이 못 잡은 원판이 먼저 (재고에 남은 것이 있으면 작업 지시 때 잡는다)
  for (const p of input.planShorts) if (p.sheets > 0) claim(p.orderIds, p.skuId, p.sheets, true);

  // 2) 아직 계획하지 않은 주문을 급한 순서대로
  const sorted = [...input.demands].filter((d) => d.pieces.length).sort((a, b) => a.priority - b.priority || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.orderId.localeCompare(b.orderId) || a.materialId.localeCompare(b.materialId));
  const stocksOf = (materialId: string, count: (skuId: string) => number, rems: RemnantStock[]): NestStock[] => [
    ...rems.filter((r) => r.materialId === materialId).map((r): NestStock => ({ kind: "REMNANT", id: r.id, materialId, w: r.widthMm, h: r.heightMm, unitCost: 0, available: 1 })),
    ...skus.filter((s) => s.materialId === materialId).map((s): NestStock => ({ kind: "SHEET", id: s.id, materialId, w: s.widthMm, h: s.heightMm, unitCost: s.unitCost, available: count(s.id) })),
  ];
  const incomingOf = (skuId: string) => incoming.reduce((n, i) => n + (i.skuId === skuId ? i.qty : 0), 0);
  // 함께 재단 기준은 나누기 전 재고·입고 예정에서 (계획 부족분은 이미 뺀 뒤)
  const pool: Record<string, number> = Object.fromEntries(skus.map((s) => [s.id, free[s.id] + incomingOf(s.id)]));
  const planOnly = { ...separate };
  for (const d of sorted) {
    const r = nestOptimized(d.pieces, stocksOf(d.materialId, (id) => free[id] + incomingOf(id), input.remnants.filter((x) => !usedRemnants.has(x.id))), opts);
    for (const s of r.stocks) if (s.kind === "REMNANT") usedRemnants.add(s.stockId);
    for (const [skuId, n] of Object.entries(r.metrics.sheetsBySku)) claim([d.orderId], skuId, n, true);
    if (!orders.has(d.orderId)) orders.set(d.orderId, { orderId: d.orderId, claims: [], release: null, toOrder: 0 });
  }

  // 3) 같은 재질을 한꺼번에 재단한다면
  const together: Record<string, number> = { ...planOnly };
  const mats = [...new Set(sorted.map((d) => d.materialId))];
  for (const m of mats) {
    const ds = sorted.filter((d) => d.materialId === m);
    // 따로 재단해도 모자라지 않으면 함께 재단해도 모자라지 않다
    if (!skus.some((s) => s.materialId === m && (separate[s.id] ?? 0) > (planOnly[s.id] ?? 0))) continue;
    const mine = skus.filter((s) => s.materialId === m).map((s) => s.id);
    const r = nestOptimized(ds.flatMap((d) => d.pieces.map((p) => ({ ...p, id: `${d.orderId}:${p.id}` }))), stocksOf(m, (id) => pool[id], input.remnants), opts);
    const add = Object.fromEntries(Object.entries(r.metrics.sheetsBySku).map(([skuId, n]) => [skuId, Math.max(0, n - pool[skuId])]));
    // 근사 배치라 드물게 함께 재단이 더 나쁘게 나올 수 있다 — 그때는 따로 재단 장수를 그대로 쓴다
    const sum = (f: (id: string) => number) => mine.reduce((t, id) => t + f(id), 0);
    const better = sum((id) => add[id] ?? 0) <= sum((id) => (separate[id] ?? 0) - (planOnly[id] ?? 0));
    for (const id of mine) {
      const n = better ? (add[id] ?? 0) : (separate[id] ?? 0) - (planOnly[id] ?? 0);
      if (n > 0) together[id] = (together[id] ?? 0) + n;
    }
  }
  const toOrder = skus
    .filter((s) => (separate[s.id] ?? 0) > 0 || (together[s.id] ?? 0) > 0)
    .map((s) => ({ skuId: s.id, materialId: s.materialId, separate: separate[s.id] ?? 0, together: together[s.id] ?? 0 }));
  return { orders, free, freeIncoming: incoming.filter((i) => i.qty > 0), toOrder };
}

/** 새 주문(견적)의 부족분이 언제 채워지나 — 남은 입고 예정분을 먼저 쓰고, 모자라면 지금 발주한 것으로 본다 */
export function releaseForShort<T extends { skuId: string; short: number }>(short: T[], freeIncoming: Incoming[], today: string, cfg: FactoryConfig): { release: string; shortage: (T & { fromIncoming: number })[] } {
  let release = today;
  const shortage = short.map((s) => {
    let left = s.short;
    for (const i of freeIncoming.filter((x) => x.skuId === s.skuId).sort((a, b) => a.date.localeCompare(b.date))) {
      if (left <= 0) break;
      left -= Math.min(left, i.qty);
      const d = usableOn(i.date, today, cfg);
      if (d > release) release = d;
    }
    if (left > 0) {
      const d = arrivalIfOrderedToday(today, cfg);
      if (d > release) release = d;
    }
    return { ...s, fromIncoming: s.short - left };
  });
  return { release, shortage };
}
