/** 원판 소요 배분: 같은 원판을 두 번 세지 않는다 · 급한 주문이 먼저 · 재고 → 입고 예정 → 새 발주 */
import { describe, expect, it } from "vitest";
import { DEMO_FACTORY_CONFIG as cfg } from "@/lib/engine/config";
import { addLast, arrivalIfOrderedToday, cutTogether, planMaterials, usableOn, type MatDemand, type MaterialInput } from "@/lib/engine/material";

const TODAY = "2026-11-30"; // 월
const sku = { id: "S1", materialId: "M", widthMm: 3300, heightMm: 2134, unitCost: 1000 };
const piece = (n: number, w = 1500, h = 2000) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, ref: "l", materialId: "M", w, h, rotatable: false }));
// 1500×2000 조각은 원판 한 장에 두 장
const demand = (orderId: string, sheets: number, more: Partial<MatDemand> = {}): MatDemand => ({ orderId, priority: 5, due: "2026-12-10", materialId: "M", pieces: piece(sheets * 2), ...more });
const run = (p: Partial<MaterialInput>) => {
  const input: MaterialInput = { demands: [], planShorts: [], skus: [sku], available: { S1: 0 }, remnants: [], incoming: [], cfg, today: TODAY, ...p };
  const plan = planMaterials(input);
  return { ...plan, together: cutTogether(input, plan.toOrder) };
};

describe("원판 소요 배분", () => {
  it("재고 10장을 두 주문이 저마다 '있다'고 세지 않는다 · 급한 주문이 먼저 쓴다", () => {
    const r = run({ demands: [demand("late", 6, { due: "2026-12-20" }), demand("soon", 6, { due: "2026-12-05" })], available: { S1: 10 } });
    expect(r.orders.get("soon")).toMatchObject({ release: null, toOrder: 0 });
    expect(r.orders.get("late")).toMatchObject({ toOrder: 2, release: arrivalIfOrderedToday(TODAY, cfg) });
    expect(r.free.S1).toBe(0);
    expect(r.toOrder).toEqual([{ skuId: "S1", materialId: "M", sheets: 2 }]);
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
    expect(usableOn(TODAY, TODAY, cfg)).toBe(TODAY); // 오늘 들어올 예정이면 오늘
    expect(usableOn("2026-12-05", TODAY, cfg)).toBe("2026-12-07"); // 토요일 → 월요일
    expect(usableOn("2026-12-07", TODAY, cfg)).toBe("2026-12-07");
    expect(run({ demands: [demand("a", 1)], incoming: [{ id: "i", skuId: "S1", qty: 1, date: "2026-11-20" }] }).orders.get("a")!.release).toBe("2026-12-01");
  });
  it("계획 부족분도 급한 순서대로 줄을 선다 (같은 급이면 이미 세운 계획이 먼저)", () => {
    const shared = { orderIds: ["a1", "a2"], skuId: "S1", sheets: 3 };
    const same = run({ demands: [demand("b", 3)], planShorts: [{ ...shared, priority: 5, due: "2026-12-10" }], available: { S1: 4 } });
    expect(same.orders.get("a1")).toMatchObject({ release: null, toOrder: 0 });
    expect(same.orders.get("b")!.toOrder).toBe(2);
    expect(same.toOrder[0].sheets).toBe(2);
    const urgent = run({ demands: [demand("b", 3, { due: "2026-12-04" })], planShorts: [{ ...shared, priority: 5, due: "2026-12-30" }], available: { S1: 3 } });
    expect(urgent.orders.get("b")!.toOrder).toBe(0);
    expect(urgent.orders.get("a1")!.toOrder).toBe(3);
    // 묶음 장수는 묶음 전체의 것임을 함께 알려준다 (주문마다 3장씩 6장으로 읽지 않게) · 살 장수에는 한 번만
    expect(urgent.orders.get("a1")!.claims[0].sharedWith).toEqual(["a2"]);
    expect(urgent.toOrder[0].sheets).toBe(3);
  });
  it("어차피 기다릴 큰 주문이 잡은 재고는 바로 만들 수 있는 작은 주문에 넘긴다 — 넘겨준 주문은 늦어지지 않는다", () => {
    const big = demand("big", 10, { due: "2026-12-03" });
    const small = demand("small", 4, { due: "2026-12-04" });
    const r = run({ demands: [big, small], available: { S1: 6 } });
    expect(r.orders.get("small")).toMatchObject({ release: null, toOrder: 0 });
    expect(r.orders.get("big")!.release).toBe(run({ demands: [big], available: { S1: 6 } }).orders.get("big")!.release);
    expect(r.toOrder[0].sheets).toBe(8);
  });
  it("재고 규격이 달라도, 그 재고로 바로 만들 수 있으면 다시 배치해서 쓴다 · 재고와 입고 예정분을 잃어버리지 않는다", () => {
    const S2 = { ...sku, id: "S2", widthMm: 3660, heightMm: 2440 };
    // 1900×2300 조각은 두 규격 모두 한 장에 하나. 큰 주문이 S2 재고 4장을 잡고도 모자라 기다린다
    const p = (n: number) => piece(n, 1900, 2300).map((x) => ({ ...x, rotatable: true }));
    const ds = [demand("big", 1, { due: "2026-12-20", pieces: p(6) }), demand("small", 1, { due: "2026-12-22", pieces: p(3) })];
    const r = run({ skus: [sku, S2], demands: ds, available: { S1: 0, S2: 4 } });
    expect(r.orders.get("small")).toMatchObject({ release: null, toOrder: 0 });
    expect(r.orders.get("big")!.release).toBe(arrivalIfOrderedToday(TODAY, cfg));
    const stock = [...r.orders.values()].flatMap((o) => o.claims).filter((c) => c.from === "STOCK").reduce((t, c) => t + c.sheets, 0);
    expect(stock + r.free.S2).toBe(4);
    expect(r.toOrder.reduce((t, x) => t + x.sheets, 0)).toBe(5);
    // 입고 예정분을 잡고 있던 주문이 재고로 바꾸면 그 예정분은 다시 남는다
    const inc = [{ id: "i", skuId: "S1", qty: 3, date: "2026-12-24" }];
    const x = run({ skus: [sku, S2], demands: ds, available: { S1: 0, S2: 4 }, incoming: inc });
    const usedInc = [...x.orders.values()].flatMap((o) => o.claims).filter((c) => c.from === "INCOMING").reduce((t, c) => t + c.sheets, 0);
    expect(usedInc + x.freeIncoming.reduce((t, i) => t + i.qty, 0)).toBe(3);
  });
  it("발주한 원판이 늦게 들어오면 그대로 기다린 날과 오늘 따로 발주한 날을 함께 준다", () => {
    const late = run({ demands: [demand("a", 2)], incoming: [{ id: "i", skuId: "S1", qty: 2, date: "2027-01-20" }] }).orders.get("a")!;
    expect(late).toMatchObject({ release: "2027-01-20", releaseIfOrdered: arrivalIfOrderedToday(TODAY, cfg), toOrder: 0 });
    expect(run({ demands: [demand("a", 2)], incoming: [{ id: "i", skuId: "S1", qty: 2, date: "2026-12-01" }] }).orders.get("a")!.releaseIfOrdered).toBeNull();
  });
  it("맞는 원판 규격이 없는 조각은 '문제 없음'이 아니라 따로 센다", () => {
    const r = run({ demands: [demand("a", 1, { pieces: piece(2, 3000, 3000) })], available: { S1: 50 } });
    expect(r.noSheet).toEqual([{ orderId: "a", materialId: "M", pieces: 2 }]);
    expect(r.orders.get("a")!.unplaced).toBe(2);
    expect(r.orders.get("a")!.release).not.toBeNull();
  });
  it("사용을 중지한 규격은 새로 배치하지 않지만, 그 규격을 기다리는 계획의 부족분은 센다", () => {
    const old = { ...sku, id: "OLD" };
    const r = run({ demands: [demand("b", 1)], planShorts: [{ orderIds: ["a"], skuId: "OLD", sheets: 2, priority: 5 }], retired: [old], available: { S1: 0, OLD: 1 } });
    expect(r.toOrder).toEqual([
      { skuId: "OLD", materialId: "M", sheets: 1 },
      { skuId: "S1", materialId: "M", sheets: 1 },
    ]);
  });
  it("한꺼번에 재단하면 살 면적이 줄어들 때만 그 구성을 보여준다 (규격이 바뀔 수 있다)", () => {
    const half = (id: string) => ({ ...demand(id, 1), pieces: piece(1) });
    const r = run({ demands: [half("a"), half("b"), half("c"), half("d")] });
    expect(r.toOrder[0].sheets).toBe(4);
    expect(r.together).toEqual([{ materialId: "M", mix: [{ skuId: "S1", sheets: 2 }] }]);
    expect(run({ demands: [demand("a", 2), demand("b", 3)] }).together).toEqual([]); // 줄어들지 않으면 말하지 않는다
    const area = new Map([["S1", 3300 * 2134], ["S2", 3660 * 2440]]);
    const sum = (xs: { skuId: string; sheets: number }[]) => xs.reduce((t, x) => t + x.sheets * area.get(x.skuId)!, 0);
    for (let n = 2; n <= 5; n++) {
      const x = run({ skus: [sku, { ...sku, id: "S2", widthMm: 3660, heightMm: 2440 }], demands: Array.from({ length: n }, (_, i) => demand(`o${i}`, 1, { pieces: piece(3 + i, 700 + i * 90, 900 + i * 110) })), available: { S1: 1 } });
      for (const t of x.together) expect(sum(t.mix)).toBeLessThan(sum(x.toOrder));
    }
  });
  it("장수 보존: 재고에서 쓴 것 + 입고 + 새 발주 = 주문마다 필요한 장수의 합", () => {
    const ds = [demand("a", 3), demand("b", 5, { due: "2026-12-03" }), demand("c", 2, { priority: 0 })];
    const r = run({ demands: ds, available: { S1: 4 }, incoming: [{ id: "i", skuId: "S1", qty: 3, date: "2026-12-07" }] });
    const claimed = [...r.orders.values()].flatMap((o) => o.claims).reduce((t, c) => t + c.sheets, 0);
    expect(claimed).toBe(10);
    expect(4 - r.free.S1 + (3 - r.freeIncoming.reduce((t, i) => t + i.qty, 0)) + r.toOrder[0].sheets).toBe(10);
  });
  it("무작위 200가지: 재고·입고 예정분은 늘지도 줄지도 않고, 재고로 다 되는 주문만 '지금 시작'이다", () => {
    const S2 = { ...sku, id: "S2", widthMm: 3660, heightMm: 2440 };
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let t = 0; t < 200; t++) {
      const available = { S1: rnd(6), S2: rnd(6) };
      const incoming = Array.from({ length: rnd(4) }, (_, i) => ({ id: `i${i}`, skuId: rnd(2) ? "S1" : "S2", qty: 1 + rnd(4), date: `2026-12-${String(1 + rnd(28)).padStart(2, "0")}` }));
      const demands = Array.from({ length: 1 + rnd(5) }, (_, i) => demand(`o${i}`, 1, { priority: rnd(3) ? 5 : 0, due: `2026-12-${String(5 + rnd(20)).padStart(2, "0")}`, pieces: piece(1 + rnd(5), 1200 + rnd(8) * 100, 1500 + rnd(8) * 100).map((x) => ({ ...x, rotatable: true })) }));
      const planShorts = rnd(3) ? [] : [{ orderIds: ["p1"], skuId: "S1", sheets: 1 + rnd(3), priority: 5, due: "2026-12-10" }];
      const r = run({ skus: [sku, S2], available, incoming, demands, planShorts });
      const sum = (f: (c: { skuId: string; from: string }) => boolean) => [...r.orders.values()].flatMap((o) => o.claims).filter(f).reduce((x, c) => x + c.sheets, 0);
      for (const id of ["S1", "S2"] as const) {
        expect(sum((c) => c.skuId === id && c.from === "STOCK") + r.free[id], `${t} 재고 ${id}`).toBe(available[id]);
        const inc = incoming.filter((i) => i.skuId === id).reduce((x, i) => x + i.qty, 0);
        expect(sum((c) => c.skuId === id && c.from === "INCOMING") + r.freeIncoming.filter((i) => i.skuId === id).reduce((x, i) => x + i.qty, 0), `${t} 입고 ${id}`).toBe(inc);
        expect(r.free[id]).toBeGreaterThanOrEqual(0);
      }
      for (const o of r.orders.values()) expect(o.release === null, `${t} ${o.orderId}`).toBe(o.claims.every((c) => c.from === "STOCK"));
      expect(r.toOrder.reduce((x, y) => x + y.sheets, 0)).toBe(sum((c) => c.from === "ORDER"));
    }
  });
  it("남은 재고나 입고 예정이 있는 규격을 새로 사라고 하지 않는다 (양보로 바뀐 몫도 남은 것부터 채운다)", () => {
    const S2 = { ...sku, id: "S2", widthMm: 3660, heightMm: 2440 };
    // 급한 주문이 6장 자리의 재고로 옮겨 가면서 원래 잡았던 입고 예정분을 돌려놓는 경우 (독립 검토에서 나온 재현)
    const r = run({
      skus: [sku, S2],
      demands: [
        demand("A", 1, { priority: 0, pieces: piece(6, 1620, 2070).map((x) => ({ ...x, rotatable: true })) }),
        demand("B", 1, { pieces: piece(5, 1920, 1890).map((x) => ({ ...x, rotatable: true })) }),
      ],
      available: { S1: 0, S2: 4 },
      incoming: [
        { id: "i1", skuId: "S2", qty: 6, date: "2026-12-24" },
        { id: "i2", skuId: "S1", qty: 5, date: "2026-12-24" },
      ],
    });
    expect(r.toOrder).toEqual([]);
    let seed = 11;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let ordered = 0;
    for (let t = 0; t < 600; t++) {
      const available = { S1: rnd(6), S2: rnd(6) };
      const incoming = Array.from({ length: rnd(5) }, (_, i) => ({ id: `i${i}`, skuId: rnd(2) ? "S1" : "S2", qty: 1 + rnd(6), date: `2026-12-${String(1 + rnd(28)).padStart(2, "0")}` }));
      const demands = Array.from({ length: 2 + rnd(4) }, (_, i) => demand(`o${i}`, 1, { priority: rnd(3) ? 5 : 0, due: `2026-12-${String(5 + rnd(20)).padStart(2, "0")}`, pieces: piece(1 + rnd(8), 1200 + rnd(9) * 100, 1500 + rnd(9) * 100).map((x) => ({ ...x, rotatable: true })) }));
      const x = run({ skus: [sku, S2], available, incoming, demands });
      for (const o of x.toOrder) {
        ordered++;
        expect(x.free[o.skuId], `${t} ${o.skuId} 재고가 남았는데 발주`).toBe(0);
        expect(x.freeIncoming.filter((i) => i.skuId === o.skuId), `${t} ${o.skuId} 입고 예정이 남았는데 발주`).toEqual([]);
      }
    }
    expect(ordered).toBeGreaterThan(50); // 시험이 실제로 발주가 필요한 경우를 충분히 지났는지
  });
  it("같은 입력이면 같은 답 (들어온 순서와 상관없이)", () => {
    const ds = [demand("a", 3), demand("b", 5), demand("c", 2)];
    const a = run({ demands: ds, available: { S1: 6 } });
    const b = run({ demands: [...ds].reverse(), available: { S1: 6 } });
    expect([...b.orders.entries()].sort()).toEqual([...a.orders.entries()].sort());
  });
});

describe("새 주문을 맨 뒤에 세워 보기 (견적)", () => {
  const rem = { id: "R1", materialId: "M", widthMm: 1600, heightMm: 2100, status: "AVAILABLE" } as never;
  const base = (p: Partial<MaterialInput>): MaterialInput => ({ demands: [], planShorts: [], skus: [sku], available: { S1: 0 }, remnants: [], incoming: [], cfg, today: TODAY, ...p });
  it("앞 주문이 쓸 잔재·재고를 새 주문이 다시 세지 않는다 · 앞 주문은 그대로", () => {
    const input = base({ demands: [demand("a", 1, { pieces: piece(1) })], remnants: [rem] });
    const plan = planMaterials(input);
    expect(plan.freeRemnants).toEqual([]);
    const r = addLast(plan, [demand("NEW", 1, { pieces: piece(1) })], input);
    expect(r.orders.get("NEW")!.toOrder).toBe(1);
    expect(r.orders.get("a")).toEqual(plan.orders.get("a"));
    expect(plan.orders.has("NEW")).toBe(false); // 원래 결과를 바꾸지 않는다
  });
  it("남은 입고 예정분으로 채우고 모자란 만큼만 새 발주", () => {
    const input = base({ incoming: [{ id: "i", skuId: "S1", qty: 2, date: "2026-12-09" }] });
    const plan = planMaterials(input);
    expect(addLast(plan, [demand("NEW", 2)], input).orders.get("NEW")).toMatchObject({ release: "2026-12-09", toOrder: 0 });
    expect(addLast(plan, [demand("NEW", 5)], input).orders.get("NEW")).toMatchObject({ toOrder: 3 });
  });
});
