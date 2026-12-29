/** 원판 소요 배분: 같은 원판을 두 번 세지 않는다 · 급한 주문이 먼저 · 재고 → 입고 예정 → 새 발주 */
import { describe, expect, it } from "vitest";
import { DEMO_FACTORY_CONFIG as cfg } from "@/lib/engine/config";
import { arrivalIfOrderedToday, planMaterials, releaseForShort, usableOn, type MatDemand, type MaterialInput } from "@/lib/engine/material";

const TODAY = "2026-11-30"; // 월
const sku = { id: "S1", materialId: "M", widthMm: 3300, heightMm: 2134, unitCost: 1000 };
const piece = (n: number, w = 1500, h = 2000) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, ref: "l", materialId: "M", w, h, rotatable: false }));
// 1500×2000 조각은 원판 한 장에 두 장
const demand = (orderId: string, sheets: number, more: Partial<MatDemand> = {}): MatDemand => ({ orderId, priority: 5, due: "2026-12-10", materialId: "M", pieces: piece(sheets * 2), ...more });
const run = (p: Partial<MaterialInput>) => planMaterials({ demands: [], planShorts: [], skus: [sku], available: { S1: 0 }, remnants: [], incoming: [], cfg, today: TODAY, ...p });

describe("원판 소요 배분", () => {
  it("재고 10장을 두 주문이 저마다 '있다'고 세지 않는다 · 급한 주문이 먼저 쓴다", () => {
    const r = run({ demands: [demand("late", 6, { due: "2026-12-20" }), demand("soon", 6, { due: "2026-12-05" })], available: { S1: 10 } });
    expect(r.orders.get("soon")).toMatchObject({ release: null, toOrder: 0 });
    expect(r.orders.get("late")).toMatchObject({ toOrder: 2, release: arrivalIfOrderedToday(TODAY, cfg) });
    expect(r.free.S1).toBe(0);
    expect(r.toOrder).toEqual([{ skuId: "S1", materialId: "M", separate: 2, together: 2 }]);
  });
  it("긴급(우선순위)은 납기보다 먼저다", () => {
    const r = run({ demands: [demand("normal", 6, { due: "2026-12-05" }), demand("rush", 6, { due: "2026-12-20", priority: 0 })], available: { S1: 6 } });
    expect(r.orders.get("rush")!.toOrder).toBe(0);
    expect(r.orders.get("normal")!.toOrder).toBe(6);
  });
  it("모자란 만큼 입고 예정분을 쓰고, 그래도 모자라면 새 발주 — 시작일은 가장 늦게 오는 원판", () => {
    const r = run({ demands: [demand("a", 10)], available: { S1: 4 }, incoming: [{ id: "i1", skuId: "S1", qty: 4, date: "2026-12-08" }] });
    expect(r.orders.get("a")!.claims.map((c) => [c.from, c.sheets])).toEqual([
      ["STOCK", 4],
      ["INCOMING", 4],
      ["ORDER", 2],
    ]);
    expect(r.orders.get("a")!.release).toBe("2026-12-08");
    const enough = run({ demands: [demand("a", 6)], available: { S1: 4 }, incoming: [{ id: "i1", skuId: "S1", qty: 4, date: "2026-12-08" }] });
    expect(enough.toOrder).toEqual([]);
    expect(enough.freeIncoming).toEqual([{ id: "i1", skuId: "S1", qty: 2, date: "2026-12-08" }]);
  });
  it("입고 예정일이 지났는데 안 들어온 원판은 오늘 쓸 수 있다고 하지 않는다", () => {
    expect(usableOn("2026-11-25", TODAY, cfg)).toBe("2026-12-01");
    expect(usableOn(TODAY, TODAY, cfg)).toBe("2026-12-01");
    expect(run({ demands: [demand("a", 1)], incoming: [{ id: "i", skuId: "S1", qty: 1, date: "2026-11-20" }] }).orders.get("a")!.release).toBe("2026-12-01");
  });
  it("세워 둔 계획이 못 잡은 원판이 먼저다", () => {
    const r = run({ demands: [demand("b", 3)], planShorts: [{ orderIds: ["a1", "a2"], skuId: "S1", sheets: 3 }], available: { S1: 4 } });
    expect(r.orders.get("a1")).toMatchObject({ release: null, toOrder: 0 });
    expect(r.orders.get("b")!.toOrder).toBe(2);
    expect(r.toOrder[0].separate).toBe(2);
  });
  it("한꺼번에 재단하면 더 적게 든다 — 나쁘게 나오면 따로 재단 장수를 그대로 쓴다", () => {
    const half = (id: string) => ({ ...demand(id, 1), pieces: piece(1) });
    const r = run({ demands: [half("a"), half("b"), half("c"), half("d")] });
    expect(r.toOrder[0]).toMatchObject({ separate: 4, together: 2 });
    for (let n = 1; n <= 5; n++) {
      const x = run({ demands: Array.from({ length: n }, (_, i) => demand(`o${i}`, 1 + (i % 3), { pieces: piece(3 + i, 700 + i * 90, 900 + i * 110) })), available: { S1: 1 } });
      for (const t of x.toOrder) expect(t.together).toBeLessThanOrEqual(t.separate);
    }
  });
  it("장수 보존: 재고에서 쓴 것 + 입고 + 새 발주 = 주문마다 필요한 장수의 합", () => {
    const ds = [demand("a", 3), demand("b", 5, { due: "2026-12-03" }), demand("c", 2, { priority: 0 })];
    const r = run({ demands: ds, available: { S1: 4 }, incoming: [{ id: "i", skuId: "S1", qty: 3, date: "2026-12-07" }] });
    const claimed = [...r.orders.values()].flatMap((o) => o.claims).reduce((t, c) => t + c.sheets, 0);
    expect(claimed).toBe(10);
    expect(4 - r.free.S1 + (3 - r.freeIncoming.reduce((t, i) => t + i.qty, 0)) + r.toOrder[0].separate).toBe(10);
  });
  it("같은 입력이면 같은 답 (들어온 순서와 상관없이)", () => {
    const ds = [demand("a", 3), demand("b", 5), demand("c", 2)];
    const a = run({ demands: ds, available: { S1: 6 } });
    const b = run({ demands: [...ds].reverse(), available: { S1: 6 } });
    expect([...b.orders.entries()].sort()).toEqual([...a.orders.entries()].sort());
  });
});

describe("새 견적의 부족분", () => {
  it("남은 입고 예정분으로 채우고 모자란 만큼만 새 발주", () => {
    const inc = [{ id: "i", skuId: "S1", qty: 2, date: "2026-12-09" }];
    const a = releaseForShort([{ skuId: "S1", short: 2 }], inc, TODAY, cfg);
    expect(a).toEqual({ release: "2026-12-09", shortage: [{ skuId: "S1", short: 2, fromIncoming: 2 }] });
    const b = releaseForShort([{ skuId: "S1", short: 5 }], [], TODAY, cfg);
    expect(b).toEqual({ release: arrivalIfOrderedToday(TODAY, cfg), shortage: [{ skuId: "S1", short: 5, fromIncoming: 0 }] });
    expect(releaseForShort([], inc, TODAY, cfg).release).toBe(TODAY);
  });
});
