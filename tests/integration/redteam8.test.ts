/**
 * 8차 독립 검토(대안 사양 회신 · 일정 다시 계산)에서 나온 결함의 재발 방지 — 지적마다 하나씩
 * 기준: 모르는 값을 지어내지 않는다 · 가설로 계산한 답을 확정처럼 보내지 않는다 · 남은 경고를 숨기지 않는다 · 내부 날짜를 거래처 응답에 싣지 않는다
 */
import { beforeAll, describe, expect, it } from "vitest";
import { dueSavedText } from "@/components/DueChange";
import type { ShipOutlook } from "@/lib/shared/quoteDates";
import type { Actor } from "@/server/context";
import { LOCK_BUSY, lockInventory } from "@/server/domain/lock";
import type { OfferedFix } from "@/server/domain/sales";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let ctx: typeof import("@/server/context");
let seq = 0;
const TODAY = "2026-11-30";
const at = (d: string) => new Date(`${d}T11:00:00+09:00`);
const SKU = "CL6-3660x2440";
function actor(key: string, dataClass: "DEMO" | "LIVE" = "DEMO"): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass, mustChangePassword: false };
}
const q = async <T>(key: string, name: string, args: unknown = {}) => (await K.executeQuery(R.queryByName(name)!, actor(key), args, at(TODAY))) as T;
const c = async <T>(key: string, name: string, args: unknown, dataClass: "DEMO" | "LIVE" = "DEMO") => (await K.executeCommand(R.commandByName(name)!, actor(key, dataClass), args, { idemKey: `r8-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now: at(TODAY) })).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => ctx.asSystem((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;
const version = async (table: "rfqs" | "orders", id: string) => (await rows<{ version: number }>(`select version from ${table} where id = $1`, [id]))[0].version;

const PLAIN = { kind: "TEMPERED", plies: [{ materialId: "CL6", process: "TEMPER" }], widthMm: 1900, heightMm: 2300, qty: 2, edge: "SEAMED" };
const DOOR = { label: "문", kind: "TEMPERED", plies: [{ materialId: "CL10", process: "TEMPER" }], widthMm: 900, heightMm: 2000, qty: 2, edge: "SEAMED", holes: [{ diameterMm: 8, xMm: 15, yMm: 1000 }] };
interface Portal {
  offer: OfferedFix | null;
  source: { id: string; changed: boolean } | null;
  files: { name: string; from_source: boolean }[];
}
interface Fix {
  solved: boolean;
  changes: { text: string }[];
  hints: { text: string }[];
  cautions?: { text: string }[];
}
interface Detail extends Portal {
  costing: { verdict: string; result: { fix?: Fix } };
}
async function submit(who: string, lines: unknown[], more: Record<string, unknown> = {}) {
  const r = await c<{ rfqId: string }>(who, "rfq.submit", { clientKey: `r8-key-${++seq}`, siteName: "현장", lines, ...more });
  await c("office", "quote.compute", { rfqId: r.rfqId });
  return r.rfqId;
}
const decline = async (rfqId: string, who = "office", dataClass: "DEMO" | "LIVE" = "DEMO", more: Record<string, unknown> = {}) => c<{ offered: boolean }>(who, "rfq.decline", { rfqId, expectedVersion: await version("rfqs", rfqId), reason: "이 사양은 어렵습니다", offerFix: true, ...more }, dataClass);
const detail = (rfqId: string) => q<Detail>("office", "rfq.detail", { rfqId });
const portal = (rfqId: string, who = "custA") => q<Portal>(who, "portal.rfq", { rfqId });
async function order(o: { qty?: number; due?: string } = {}): Promise<string> {
  const id = await submit("custA", [{ ...PLAIN, qty: o.qty ?? 2 }]);
  const quote = (await rows<{ id: string; version: number }>(`select id, version from quotes where rfq_id = $1 order by revision desc limit 1`, [id]))[0];
  await c("ceo", "quote.approve", { quoteId: quote.id, expectedVersion: quote.version, send: true, hypothesisAck: true });
  const { orderId } = await c<{ orderId: string }>("custA", "order.confirm", { quoteId: quote.id });
  if (o.due) await rows(`update orders set promised_date = $2 where id = $1`, [orderId, o.due]);
  return orderId;
}
const stockOf = async (sku: string) => (await rows<{ a: number }>(`select coalesce(sum(d_on_hand - d_reserved),0)::int as a from inventory_moves where sku_id = $1`, [sku]))[0].a;
const setStock = async (n: number, sku = SKU) => {
  const have = await stockOf(sku);
  if (have !== n) await c("production", "inventory.adjust", { skuId: sku, delta: n - have, reason: "시험: 재고 맞추기" });
};
const row = async (id: string) => (await rows<{ status: string; ship_unknown: boolean; planned_ship_date: string | null }>(`select status, ship_unknown, planned_ship_date from orders where id = $1`, [id]))[0];
const drop = (...o: string[]) => rows(`update orders set status = 'CANCELLED' where id = any($1)`, [o]);
const sizes = (active: boolean, material = "CL6") => rows(`update sheet_skus set active = $1 where material_id = $2`, [active, material]);

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  ctx = await import("@/server/context");
  ids = await seedDemo(new Date(`${TODAY}T09:00:00+09:00`));
  await rows(`update orders set status_before_hold = status, status = 'ON_HOLD' where status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION','READY_TO_SHIP','PARTIALLY_SHIPPED')`);
  await rows(`update sheet_orders set status = 'CANCELLED' where status = 'ORDERED'`);
  await rows(`update remnants set status = 'SCRAPPED' where status = 'AVAILABLE'`);
  await rows(`update cut_plans set status = 'CANCELLED' where status = 'PLANNED'`);
}, 600_000);

describe("대안 사양 회신", () => {
  it("P1-1 구멍 좌표가 판 밖이면 위치를 지어내지 않고, 도면을 확인하라고만 한다", async () => {
    const id = await submit("custA", [{ ...DOOR, holes: [{ diameterMm: 12, xMm: 1000, yMm: 1000 }] }]);
    const fix = (await detail(id)).costing.result.fix!;
    expect(fix.solved).toBe(false);
    expect(fix.changes).toEqual([]);
    expect(fix.hints.map((h) => h.text).join()).toContain("도면");
    await expect(decline(id)).rejects.toMatchObject({ code: "STATE" });
  });

  it("P1-2 운영에서 제조조건이 가설이면 사무실은 대안을 보낼 수 없고, 대표는 확인해야 보내며, 거래처는 확인 전 값임을 안다", async () => {
    const id = await submit("custA", [DOOR]);
    await expect(decline(id, "office", "LIVE")).rejects.toMatchObject({ code: "STATE", details: { needsCeoAck: true } });
    await expect(decline(id, "office", "LIVE", { hypothesisAck: true })).rejects.toMatchObject({ code: "STATE" });
    await expect(decline(id, "ceo", "LIVE")).rejects.toMatchObject({ code: "STATE" });
    expect((await portal(id)).offer).toBeNull();
    expect(await decline(id, "ceo", "LIVE", { hypothesisAck: true })).toMatchObject({ offered: true });
    expect((await portal(id)).offer!.hypothesis).toBe(true);
    const log = await rows<{ after: { hypothesisAck?: boolean } }>(`select after from audit_log where entity_id = $1 and after::text like '%hypothesisAck%'`, [id]);
    expect(log).toHaveLength(1);
    // 대안 없이 이유만 적는 회신은 막지 않는다
    const other = await submit("custA", [DOOR]);
    expect(await decline(other, "office", "LIVE", { offerFix: false })).toMatchObject({ offered: false });
  });

  it("P2-3 계산한 뒤 원판 규격이 꺼졌으면 '만들 수 있습니다'를 보내지 않는다", async () => {
    const id = await submit("custA", [DOOR]);
    await sizes(false, "CL10");
    await expect(decline(id)).rejects.toMatchObject({ code: "STATE" });
    await sizes(true, "CL10");
    expect(await decline(id)).toMatchObject({ offered: true });
  });

  it("P2-4 대안에 남은 경고(꼭짓점에 가까움)를 직원과 거래처가 모두 본다", async () => {
    const id = await submit("custA", [{ ...DOOR, holes: [{ diameterMm: 10, xMm: 12, yMm: 12 }] }]);
    const fix = (await detail(id)).costing.result.fix!;
    expect(fix.solved).toBe(true);
    expect(fix.cautions!.map((x) => x.text).join()).toContain("꼭짓점");
    await decline(id);
    expect((await portal(id)).offer!.cautions!.join()).toContain("꼭짓점");
  });

  it("P2-6 두 번 다시 요청해도 처음 도면이 따라오고, 다른 거래처에는 보이지 않는다", async () => {
    const a = await submit("custA", [DOOR]);
    await rows(`insert into files (id, company_id, customer_id, owner_type, owner_id, name, mime, size, sha256, data) select 'fil_rt8a', company_id, customer_id, 'RFQ', id, '도면.pdf', 'application/pdf', 3, 'x', 'abc'::bytea from rfqs where id = $1`, [a]);
    await decline(a);
    const b = await submit("custA", [DOOR], { sourceRfqId: a });
    await decline(b);
    const third = await submit("custA", (await portal(b)).offer!.lines, { sourceRfqId: b });
    for (const files of [(await detail(third)).files, (await portal(third)).files]) expect(files).toMatchObject([{ name: "도면.pdf", from_source: true }]);
    expect((await portal(a)).files).toMatchObject([{ name: "도면.pdf", from_source: false }]);
    await expect(portal(third, "custB")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("P2-7 받은 대안을 고쳐서 다시 보냈으면 '대안 사양으로'라고 하지 않는다", async () => {
    const a = await submit("custA", [DOOR]);
    await decline(a);
    const lines = (await portal(a)).offer!.lines;
    const title = async (id: string) => (await rows<{ title: string }>(`select title from notifications where kind = 'RFQ_SUBMITTED' and href = $1`, [`/ax/quotes/${id}`]))[0].title;
    // 이름·메모만 바꾼 것은 같은 사양이다
    const same = await submit("custA", lines.map((l) => ({ ...l, label: "현관문", note: "빨리" })), { sourceRfqId: a });
    expect(await title(same)).toContain("대안 사양으로 다시 요청");
    expect((await portal(same)).source!.changed).toBe(false);
    const other = await submit("custA", lines.map((l) => ({ ...l, qty: l.qty + 1 })), { sourceRfqId: a });
    expect(await title(other)).toContain("사양을 고쳐 다시 요청");
    expect((await portal(other)).source!.changed).toBe(true);
    expect((await detail(other)).source!.changed).toBe(true);
  });
});

describe("일정과 거래처 날짜", () => {
  type PO = { order: Record<string, unknown> & { when: ShipOutlook; promised_date: string } };
  const seen = async (id: string) => (await q<PO>("custA", "portal.order", { orderId: id })).order;

  it("P2-8 규격이 없어 '확인 중'이던 주문도 다 만들어 검사까지 끝나면 바로 풀린다", async () => {
    await setStock(10);
    const o = await order({ due: "2026-12-20" });
    await sizes(false);
    await c("production", "schedule.recompute", {});
    expect((await seen(o)).when.kind).toBe("CHECKING");
    const line = (await rows<{ id: string }>(`select id from order_lines where order_id = $1`, [o]))[0].id;
    for (const stage of ["CUT", "TEMPER"]) await c("production", "result.record", { orderId: o, stage, lines: [{ orderLineId: line, good: 2, defect: 0 }] });
    await c("production", "inspection.record", { orderId: o, lines: [{ orderLineId: line, passed: 2, failed: 0, defects: [] }] });
    expect(await row(o)).toMatchObject({ status: "READY_TO_SHIP", ship_unknown: false });
    expect((await seen(o)).when.kind).toBe("OK");
    await sizes(true);
    await drop(o);
  });

  it("P2-9 규격이 없는 주문의 약속일을 바꾸면 '지킬 수 있다'처럼 말하지 않고, 나중에 날짜가 나왔는데 늦으면 그 날짜를 알린다", async () => {
    await setStock(10);
    const o = await order({ due: "2026-12-20" });
    await sizes(false);
    await c("production", "schedule.recompute", {});
    const r = await c<Parameters<typeof dueSavedText>[0]>("office", "order.changeDue", { orderId: o, expectedVersion: await version("orders", o), newDate: "2026-12-22", cause: "US", agreed: true, reason: "합의", note: "" });
    expect(r.noSheet).toBeGreaterThan(0);
    expect(dueSavedText(r)).toMatchObject({ tone: "warn" });
    expect(dueSavedText(r).text).toContain("맞는 원판 규격이 없는");

    // 규격은 다시 생겼지만 재고가 없어 약속일을 넘긴다 → '날짜를 모름'과는 다른 소식이므로 한 번 더, 한 번만 알린다
    const notes = async () => (await rows<{ body: string }>(`select body from notifications where kind = 'ORDER_LATE_RISK' and href = $1`, [`/ax/orders/${o}`])).map((x) => x.body);
    const before = (await notes()).length;
    for (const s of await rows<{ id: string }>(`select id from sheet_skus where material_id = 'CL6'`)) await setStock(0, s.id);
    await sizes(true);
    await rows(`update orders set promised_date = '2026-12-01' where id = $1`, [o]);
    await c("production", "schedule.recompute", {});
    await c("production", "schedule.recompute", {});
    const after = await notes();
    expect(after).toHaveLength(before + 1);
    expect(after.some((x) => /지금 기준|예상|12\/\d/.test(x))).toBe(true);
    await drop(o);
  });

  it("P2-10 거래처 응답에는 화면에 쓰는 날짜 판정만 있고, 저장된 내부 계획일은 없다", async () => {
    await setStock(30);
    const o = await order({ due: "2026-12-20" });
    await c("production", "schedule.recompute", {});
    const planned = (await row(o)).planned_ship_date!;
    expect(planned < "2026-12-20").toBe(true);
    const order1 = await seen(o);
    expect(order1.when).toEqual({ kind: "OK", date: "2026-12-20" });
    for (const [name, args] of [["portal.order", { orderId: o }], ["portal.home", {}], ["portal.history", {}]] as const) {
      const text = JSON.stringify(await q("custA", name, args));
      expect(text, name).not.toMatch(/planned_ship_date|ship_unknown/);
      const mine = name === "portal.order" ? text : JSON.stringify((await q<{ orders: { id: string }[] }>("custA", name, args)).orders.find((x) => x.id === o));
      expect(mine, name).not.toContain(planned);
    }
    await drop(o);
  });

  it("P2-11 수주 확정 알림은 방금 다시 계산한 예상으로 약속을 지킬 수 있는지 말한다", async () => {
    await setStock(0);
    const id = await submit("custA", [{ ...PLAIN, qty: 6 }]);
    const quote = (await rows<{ id: string; version: number }>(`select id, version from quotes where rfq_id = $1 order by revision desc limit 1`, [id]))[0];
    await c("ceo", "quote.approve", { quoteId: quote.id, expectedVersion: quote.version, send: true, hypothesisAck: true });
    await rows(`update quotes set ship_date = '2026-12-01' where id = $1`, [quote.id]);
    const { orderId } = await c<{ orderId: string }>("custA", "order.confirm", { quoteId: quote.id });
    const n = (await rows<{ title: string; body: string }>(`select title, body from notifications where kind = 'ORDER_CONFIRMED' and audience = 'STAFF' and href = $1`, [`/ax/orders/${orderId}`]))[0];
    const f = (await q<{ forecast: { ship: string } }>("office", "order.detail", { orderId })).forecast.ship;
    expect(n.title).toContain("약속일 지키기 어려움");
    expect(n.body).toContain(`${Number(f.slice(5, 7))}/${Number(f.slice(8))}`);
    await drop(orderId);
  });
});

describe("보류한 주문의 작업", () => {
  it("공정별 부하에 남아 있지 않는다 — 생산계획과 오늘의 업무 모두", async () => {
    type Board = { loadByStage: Record<string, { sec: number }[]> };
    const total = async () => Object.values((await q<Board>("production", "prod.board")).loadByStage).flat().reduce((s, x) => s + x.sec, 0);
    await setStock(30);
    const before = await total();
    const o = await order({ due: "2026-12-20" });
    expect(await total()).toBeGreaterThan(before);
    await c("office", "order.hold", { orderId: o, expectedVersion: await version("orders", o), hold: true, reason: "현장 중단" });
    expect(await total()).toBeCloseTo(before, 5);
    await drop(o);
  });
});

describe("9차 검토", () => {
  it("RT9-4 직원이 창에서 보지 못한 '확인할 점'이 생겼으면 보내지 않고 다시 계산하게 한다", async () => {
    // 구멍을 옮기면 만들 수 있지만 꼭짓점과 가까워 경고가 남는 요청
    const id = await submit("custA", [{ ...DOOR, holes: [{ diameterMm: 10, xMm: 12, yMm: 12 }] }]);
    const fix = (await detail(id)).costing.result.fix!;
    expect(fix.solved).toBe(true);
    expect(fix.cautions?.length, "남은 경고가 있는 대안").toBeGreaterThan(0);
    // 경고 항목이 생기기 전에 계산해 둔 견적을 흉내 낸다 → 직원 창에는 경고가 없다
    const saved = (await rows<{ id: string; result: unknown }>(`select qc.id, qc.result from quote_costings qc join quotes q on q.id = qc.quote_id where q.rfq_id = $1 and q.status = 'DRAFT'`, [id]))[0];
    await rows(`update quote_costings set result = result #- '{fix,cautions}' where id = $1`, [saved.id]);
    await expect(decline(id)).rejects.toMatchObject({ code: "STATE", message: expect.stringContaining("다시 계산") });
    await rows(`update quote_costings set result = $2::jsonb where id = $1`, [saved.id, JSON.stringify(saved.result)]);
    expect((await decline(id)).offered).toBe(true);
    expect((await portal(id)).offer!.cautions!.length).toBe(fix.cautions!.length);
  });

  it("RT9-7 잠금 안내는 거래처도 볼 수 있으므로 내부 업무 이름을 넣지 않는다", () => {
    expect(LOCK_BUSY).not.toMatch(/생산|재고|원판|일정/);
    expect(LOCK_BUSY).toContain("저장되지 않았습니다");
  });
});

describe("생산·재고 잠금", () => {
  it("P2-11 너무 오래 기다리면 저장되지 않았다고 알리고, 다른 DB 오류는 그대로 올린다", async () => {
    const fake = (code: string) => ({ query: async (sql: string) => (sql.includes("advisory") ? Promise.reject(Object.assign(new Error("x"), { code })) : []) }) as never;
    await expect(lockInventory(fake("55P03"), "c")).rejects.toMatchObject({ code: "STATE", message: LOCK_BUSY });
    await expect(lockInventory(fake("57014"), "c")).rejects.toMatchObject({ code: "57014" });
  });

  it.skipIf(!process.env.TEST_DATABASE_URL)("P2-11 실제 Postgres: 앞사람이 잡고 있으면 정해진 시간만 기다린다", async () => {
    let release = () => {};
    let locked = () => {};
    const held = new Promise<void>((r) => (release = r));
    const ready = new Promise<void>((r) => (locked = r));
    const first = ctx.asSystem(async (tx) => {
      await lockInventory(tx, "rt8");
      locked();
      await held;
    });
    await ready;
    const t = Date.now();
    await expect(ctx.asSystem((tx) => lockInventory(tx, "rt8", 300))).rejects.toMatchObject({ code: "STATE" });
    expect(Date.now() - t).toBeLessThan(5_000);
    release();
    await first;
    // 풀린 뒤에는 바로 잡힌다
    await ctx.asSystem((tx) => lockInventory(tx, "rt8", 300));
  });
});
