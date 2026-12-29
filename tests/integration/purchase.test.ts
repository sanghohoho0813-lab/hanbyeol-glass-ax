/**
 * 원판 소요·발주
 * ① 발주를 기록하면 출하 예상이 입고 예정일로 바뀐다 ② 입고하면 풀린다(일부 입고 포함) ③ 새 견적은 확정 주문 몫을 뺀 재고로 판단한다
 * ④ 거래처는 볼 수 없고, 영업·생산에는 단가를 보내지 않는다 ⑤ 백업에 들어간다
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import type { NeedSku } from "@/server/queries/material";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let ctx: typeof import("@/server/context");
let seq = 0;
const NOW = new Date("2026-11-30T11:00:00+09:00");
const SKU = "CL6-3660x2440";
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = async <T>(key: string, name: string, args: unknown = {}) => (await K.executeQuery(R.queryByName(name)!, actor(key), args, NOW)) as T;
const c = async <T>(key: string, name: string, args: unknown) => (await K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `pu-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now: NOW })).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => ctx.asSystem((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;
interface Needs {
  skus: NeedSku[];
  waiting: { id: string; material_on: string; sheets: number; from_incoming: number; forecast_ship: string; late_days: number }[];
  purchases: { id: string; sku_id: string; version: number; left: number; overdue: boolean; expected_on: string }[];
  toOrderSheets: number;
  overdue: number;
  arrivalIfToday: string;
}
const needs = (who = "production") => q<Needs>(who, "material.needs");
const skuOf = (n: Needs) => n.skus.find((s) => s.skuId === SKU)!;
const shipOf = async (id: string) => (await rows<{ d: string }>(`select planned_ship_date as d from orders where id = $1`, [id]))[0].d;

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  ctx = await import("@/server/context");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("원판 소요", () => {
  it("모자란 원판·주문·발주 기한을 알려주고, 대시보드·생산·주문 화면이 같은 말을 한다", async () => {
    const n = await needs();
    const s = skuOf(n);
    expect(s.toOrder).toBe(2);
    expect(s.fromStock).toBe(s.available);
    expect(s.orders).toHaveLength(1);
    const o = s.orders[0];
    expect(n.waiting.map((w) => w.id)).toEqual([o.id]);
    expect(n.waiting[0].material_on).toBe(n.arrivalIfToday);
    const board = await q<{ orders: { id: string; material_on: string | null; sheets_to_order: number; forecast_ship: string }[] }>("office", "prod.board");
    expect(board.orders.find((x) => x.id === o.id)).toMatchObject({ material_on: n.arrivalIfToday, sheets_to_order: 2, forecast_ship: o.forecast_ship });
    expect(board.orders.filter((x) => x.material_on).map((x) => x.id)).toEqual([o.id]);
    const d = await q<{ forecast: { ship: string; materialOn: string; sheetsToOrder: number } }>("office", "order.detail", { orderId: o.id });
    expect(d.forecast).toMatchObject({ ship: o.forecast_ship, materialOn: n.arrivalIfToday, sheetsToOrder: 2 });
    const dash = await q<{ insights: { title: string; route: string }[] }>("ceo", "ax.dashboard");
    expect(dash.insights.find((x) => x.route === "/ax/optimize?tab=needs")!.title).toBe("원판 2장 발주 필요");
  });

  it("발주 → 예정일 변경 → 일부 입고 → 전부 입고: 출하 예정일이 매번 따라간다", async () => {
    const id = (await needs()).waiting[0].id;
    const before = await shipOf(id);
    const p = await c<{ purchaseId: string }>("office", "purchase.order", { skuId: SKU, qty: 5, expectedOn: "2026-12-01", supplier: "공급사 (가상)" });
    const a = await needs();
    expect(skuOf(a)).toMatchObject({ toOrder: 0, incoming: 5, fromIncoming: 2 });
    expect(a.waiting[0]).toMatchObject({ id, material_on: "2026-12-01", sheets: 0, from_incoming: 2 });
    const early = await shipOf(id);
    expect(early < before, `${early} < ${before}`).toBe(true);

    const row = async () => (await needs()).purchases.find((x) => x.id === p.purchaseId);
    await c("production", "purchase.update", { purchaseId: p.purchaseId, expectedVersion: (await row())!.version, expectedOn: "2026-12-09", reason: "공급사 출고 지연" });
    expect((await needs()).waiting[0].material_on).toBe("2026-12-09");
    expect((await shipOf(id)) > early).toBe(true);

    const r1 = await c<{ purchaseLeft: number }>("production", "inventory.receive", { skuId: SKU, lotNo: "PU-1", receivedOn: "2026-11-30", qty: 1, purchaseId: p.purchaseId });
    expect(r1.purchaseLeft).toBe(4);
    const half = await needs();
    expect(skuOf(half)).toMatchObject({ incoming: 4, fromIncoming: 1, toOrder: 0 });
    expect(half.waiting).toHaveLength(1);
    const r2 = await c<{ purchaseLeft: number }>("production", "inventory.receive", { skuId: SKU, lotNo: "PU-2", receivedOn: "2026-11-30", qty: 4, purchaseId: p.purchaseId });
    expect(r2.purchaseLeft).toBe(0);
    const done = await needs();
    expect(done.waiting).toEqual([]);
    expect(done.purchases.some((x) => x.id === p.purchaseId)).toBe(false);
    expect((await shipOf(id)) <= early).toBe(true);
    expect((await rows<{ n: string }>(`select status as n from sheet_orders where id = $1`, [p.purchaseId]))[0].n).toBe("RECEIVED");
    expect((await rows<{ n: number }>(`select count(*)::int as n from sheet_lots where sheet_order_id = $1`, [p.purchaseId]))[0].n).toBe(2);
    await expect(c("production", "inventory.receive", { skuId: SKU, lotNo: "PU-3", receivedOn: "2026-11-30", qty: 1, purchaseId: p.purchaseId })).rejects.toThrow(/이미 끝난/);
  });

  it("취소하면 다시 '발주 필요'로 돌아가고, 일부만 받은 발주는 받은 수량이 남는다", async () => {
    await c("production", "inventory.adjust", { skuId: SKU, delta: -skuOf(await needs()).onHand, reason: "시험: 재고 비우기" });
    const need = skuOf(await needs()).toOrder;
    expect(need).toBeGreaterThan(1);
    const p = await c<{ purchaseId: string }>("production", "purchase.order", { skuId: SKU, qty: need, expectedOn: "2026-12-02" });
    expect(skuOf(await needs()).toOrder).toBe(0);
    await c("production", "inventory.receive", { skuId: SKU, lotNo: "PU-4", receivedOn: "2026-11-30", qty: 1, purchaseId: p.purchaseId });
    const v = (await needs()).purchases.find((x) => x.id === p.purchaseId)!.version;
    const r = await c<{ left: number }>("production", "purchase.cancel", { purchaseId: p.purchaseId, expectedVersion: v, reason: "공급사 품절" });
    expect(r.left).toBe(need - 1);
    expect(skuOf(await needs())).toMatchObject({ toOrder: need - 1, onHand: 1 });
    await expect(c("production", "purchase.cancel", { purchaseId: p.purchaseId, expectedVersion: v + 1, reason: "다시 취소" })).rejects.toThrow(/이미 끝난/);
  });

  it("예정일이 지났는데 안 들어온 원판은 다음 근무일로 계산하고 알려준다", async () => {
    const need = skuOf(await needs()).toOrder;
    const p = await c<{ purchaseId: string }>("production", "purchase.order", { skuId: SKU, qty: need, expectedOn: "2026-12-02" });
    await rows(`update sheet_orders set expected_on = '2026-11-25' where id = $1`, [p.purchaseId]);
    const n = await needs();
    expect(n.overdue).toBe(1);
    expect(n.waiting[0].material_on).toBe("2026-12-01");
    const dash = await q<{ insights: { title: string }[] }>("production", "ax.dashboard");
    expect(dash.insights.some((x) => x.title === "입고 예정일이 지난 원판 발주 1건")).toBe(true);
    await rows(`update sheet_orders set status = 'CANCELLED' where id = $1`, [p.purchaseId]);
  });

  it("잘못된 입력을 거절한다", async () => {
    const base = { skuId: SKU, qty: 3, expectedOn: "2026-12-05" };
    await expect(c("office", "purchase.order", { ...base, expectedOn: "2026-11-29" })).rejects.toThrow(/입고 예정일/);
    await expect(c("office", "purchase.order", { ...base, expectedOn: "2062-12-05" })).rejects.toThrow(/연도/);
    await expect(c("office", "purchase.order", { ...base, orderedOn: "2026-12-01" })).rejects.toThrow(/발주일/);
    await expect(c("office", "purchase.order", { ...base, qty: 0 })).rejects.toThrow();
    await expect(c("office", "purchase.order", { ...base, skuId: "NOPE" })).rejects.toThrow(/원판 규격/);
    const p = await c<{ purchaseId: string }>("office", "purchase.order", base);
    await expect(c("office", "inventory.receive", { skuId: "CL8-3660x2440", lotNo: "PU-9", receivedOn: TODAY, qty: 1, purchaseId: p.purchaseId })).rejects.toThrow(/규격이 다릅니다/);
    await expect(c("office", "purchase.update", { purchaseId: p.purchaseId, expectedVersion: 1, expectedOn: "2026-12-05", reason: "같은 날" })).rejects.toThrow(/같습니다/);
    await expect(c("office", "purchase.update", { purchaseId: p.purchaseId, expectedVersion: 7, expectedOn: "2026-12-06", reason: "옛 화면" })).rejects.toThrow();
    await c("office", "purchase.cancel", { purchaseId: p.purchaseId, expectedVersion: 1, reason: "시험 정리" });
  });
});
const TODAY = "2026-11-30";

describe("새 견적", () => {
  it("확정 주문이 쓸 원판은 새 견적에서 '있다'고 하지 않는다 · 들어올 원판이 있으면 그 날짜부터", async () => {
    // 투명 6mm: 재고를 확정 주문 몫과 똑같이 맞춘다 → 재고는 있지만 여유는 0
    const n0 = skuOf(await needs());
    await c("production", "inventory.adjust", { skuId: SKU, delta: n0.toOrder, reason: "시험: 확정 주문 몫만 남기기" });
    const n = skuOf(await needs());
    expect(n.toOrder).toBe(0);
    expect(n.available).toBe(n.fromStock);
    expect(n.available).toBeGreaterThan(0);
    const cid = ids.members.custA.customerId!;
    const line = { kind: "TEMPERED", plies: [{ materialId: "CL6", process: "TEMPER" }], widthMm: 1500, heightMm: 2200, qty: 2, edge: "SEAMED" };
    const quote = async () => {
      const r = await c<{ rfqId: string }>("office", "rfq.submit", { customerId: cid, channel: "PHONE", clientKey: `pu-quote-${++seq}`, lines: [line] });
      await c("office", "quote.compute", { rfqId: r.rfqId, expectedVersion: (await rows<{ version: number }>(`select version from rfqs where id = $1`, [r.rfqId]))[0].version });
      const x = (await rows<{ result: { schedule: { shortage: { short: number; available: number; fromIncoming: number; label: string }[]; releaseDate: string }; decision: { reasons: { code: string; text: string }[] } } }>(`select qc.result from quote_costings qc join quotes q on q.id = qc.quote_id where q.rfq_id = $1`, [r.rfqId]))[0];
      return x.result;
    };
    const a = await quote();
    expect(a.schedule.shortage[0]).toMatchObject({ available: 0, short: 1, fromIncoming: 0, label: "투명 6mm 3660×2440" });
    expect(a.schedule.releaseDate).toBe("2026-12-03");
    expect(a.decision.reasons.find((x) => x.code === "SHORTAGE")!.text).toContain("확정된 다른 주문 몫을 뺀 재고");
    await c("office", "purchase.order", { skuId: SKU, qty: 3, expectedOn: "2026-12-07" });
    const b = await quote();
    expect(b.schedule.shortage[0]).toMatchObject({ short: 1, fromIncoming: 1 });
    expect(b.schedule.releaseDate).toBe("2026-12-07");
  });
});

describe("권한·보존", () => {
  it("거래처는 원판 소요·발주를 부를 수도, DB에서 읽을 수도 없다", async () => {
    await expect(q("custA", "material.needs")).rejects.toThrow(/권한/);
    for (const name of ["purchase.order", "purchase.update", "purchase.cancel"]) await expect(c("custA", name, {})).rejects.toThrow(/권한/);
    await expect(ctx.withActor(actor("custA"), (tx) => tx.query(`select * from sheet_orders`))).rejects.toThrow(/permission denied/);
    const h = JSON.stringify([await q("custE", "portal.home"), await q("custE", "portal.history")]);
    expect(h).not.toMatch(/sheet|material_on|to_order|발주 필요/i);
  });
  it("영업·생산·대표 모두 이 화면에서 단가를 받지 않는다", async () => {
    for (const k of ["office", "production", "ceo"]) expect(JSON.stringify(await needs(k))).not.toMatch(/cost|price|amount/i);
  });
  it("발주 기록은 백업에 들어간다", async () => {
    const B = await import("@/server/backup");
    const d = await B.dumpCompany(ids.companyId);
    expect(d.counts.sheet_orders).toBeGreaterThan(3);
    expect(B.isLaterTable("sheet_orders")).toBe(true);
  });
});
