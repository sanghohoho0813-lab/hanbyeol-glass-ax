/**
 * 7차 독립 검토(원판 배분 재검토)에서 나온 결함의 재발 방지 — 지적마다 하나씩
 * 기준: 쓰던 DB를 올려도 화면이 막히지 않는다 · 엉뚱한 일을 탓하지 않는다 · 다른 주문의 날짜를 조용히 바꾸지 않는다 · 모르는 날짜를 안다고 하지 않는다
 */
import { beforeAll, describe, expect, it } from "vitest";
import { shipOutlook } from "@/lib/shared/quoteDates";
import { movedText } from "@/lib/client/moved";
import type { Actor } from "@/server/context";
import type { AiResult } from "@/lib/shared/aiRegistry";
import type { NeedSku } from "@/server/queries/material";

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
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = async <T>(key: string, name: string, args: unknown = {}, day = TODAY) => (await K.executeQuery(R.queryByName(name)!, actor(key), args, at(day))) as T;
const exec = (key: string, name: string, args: unknown, day = TODAY) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `r7-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now: at(day) });
const c = async <T>(key: string, name: string, args: unknown, day = TODAY) => (await exec(key, name, args, day)).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => ctx.asSystem((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;

type Late = { orderId: string; caseNo: string; due: string; ship: string | null; caused: boolean }[];
interface Needs {
  skus: NeedSku[];
  waiting: { id: string }[];
  noSheet: { id: string; case_no: string }[];
  toOrderSheets: number;
}
const needs = (day = TODAY) => q<Needs>("production", "material.needs", {}, day);
const stockOf = async () => (await needs()).skus.find((s) => s.skuId === SKU)!.available;
const row = async (id: string) => (await rows<{ case_no: string; version: number; planned_ship_date: string | null; promised_date: string; ship_unknown: boolean }>(`select case_no, version, planned_ship_date, promised_date, ship_unknown from orders where id = $1`, [id]))[0];
const forecast = async (id: string, day = TODAY) => (await q<{ forecast: { ship: string | null } }>("office", "order.detail", { orderId: id }, day)).forecast.ship;

async function sent(o: { qty: number; widthMm?: number; heightMm?: number }): Promise<string> {
  const line = { kind: "TEMPERED", plies: [{ materialId: "CL6", process: "TEMPER" }], widthMm: o.widthMm ?? 1900, heightMm: o.heightMm ?? 2300, qty: o.qty, edge: "SEAMED" };
  const r = await c<{ rfqId: string }>("office", "rfq.submit", { customerId: ids.members.custA.customerId!, channel: "PHONE", clientKey: `r7-order-${++seq}`, lines: [line] });
  const v = (await rows<{ version: number }>(`select version from rfqs where id = $1`, [r.rfqId]))[0].version;
  await c("office", "quote.compute", { rfqId: r.rfqId, expectedVersion: v });
  const a = (await rows<{ id: string; version: number }>(`select id, version from quotes where rfq_id = $1 order by revision desc limit 1`, [r.rfqId]))[0];
  await c("ceo", "quote.approve", { quoteId: a.id, expectedVersion: a.version, send: true, hypothesisAck: true });
  return a.id;
}
async function order(o: { qty: number; due?: string; widthMm?: number }): Promise<string> {
  const { orderId } = await c<{ orderId: string }>("custA", "order.confirm", { quoteId: await sent(o) });
  if (o.due) await rows(`update orders set promised_date = $2 where id = $1`, [orderId, o.due]);
  return orderId;
}
const setStock = async (n: number) => {
  const have = await stockOf();
  if (have !== n) await c("production", "inventory.adjust", { skuId: SKU, delta: n - have, reason: "시험: 재고 맞추기" });
};
const drop = (...os: string[]) => rows(`update orders set status = 'CANCELLED' where id = any($1)`, [os]);

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  ctx = await import("@/server/context");
  ids = await seedDemo(new Date(`${TODAY}T09:00:00+09:00`));
  // 이 시험은 투명 6mm만 본다 — 시드의 주문·발주는 멈춰 두고 조건을 직접 만든다
  await rows(`update orders set status_before_hold = status, status = 'ON_HOLD' where status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION','READY_TO_SHIP','PARTIALLY_SHIPPED')`);
  await rows(`update sheet_orders set status = 'CANCELLED' where status = 'ORDERED'`);
  await rows(`update remnants set status = 'SCRAPPED' where status = 'AVAILABLE'`);
  await rows(`update cut_plans set status = 'CANCELLED' where status = 'PLANNED'`);
}, 600_000);

describe("쓰던 DB를 새 버전으로 올려도 직원 화면이 막히지 않는다", () => {
  it.skipIf(!!process.env.TEST_DATABASE_URL)("열 단위로 권한을 준 표에 열이 늘어나면, 보안 버전 값을 안 올려도 권한이 다시 적용된다", async () => {
    const { open } = await import("@/server/sql");
    const M = await import("@/server/migrations");
    const db = await open("pglite:memory");
    try {
      await M.runMigrations(db); // 지금 버전으로 쓰던 DB
      // 다음 버전에서 열이 하나씩 늘었는데, 보안 버전 값을 올리는 것을 잊었다
      M.MIGRATIONS.push({ name: "999_probe", sql: Object.keys(M.STAFF_HIDDEN_COLUMNS).map((t) => `alter table ${t} add column if not exists probe_new text`).join(";\n") });
      await M.runMigrations(db);
      for (const [t, hidden] of Object.entries(M.STAFF_HIDDEN_COLUMNS)) {
        const cols = (await db.query<{ c: string }>(`select column_name as c from information_schema.columns where table_schema = 'public' and table_name = $1`, [t])).map((x) => x.c).filter((x) => !hidden.includes(x));
        expect(cols).toContain("probe_new");
        await db.transaction(async (tx) => {
          await tx.query(`set local role hb_staff`);
          await tx.query(`select ${cols.map((x) => `"${x}"`).join(", ")} from ${t} limit 1`);
        });
        await expect(
          db.transaction(async (tx) => {
            await tx.query(`set local role hb_staff`);
            await tx.query(`select ${hidden[0]} from ${t} limit 1`);
          }),
          `${t}.${hidden[0]}은 여전히 막혀 있어야 한다`,
        ).rejects.toThrow(/permission denied/);
      }
    } finally {
      M.MIGRATIONS.splice(M.MIGRATIONS.findIndex((m) => m.name === "999_probe"), 1);
      await db.close();
    }
  }, 60_000);
});

describe("일정을 다시 계산하는 명령", () => {
  it("rescheduleAll을 부르는 명령은 모두 시작할 때 잠금을 잡고 바뀌기 전 날짜를 적어 둔다", () => {
    const bad = Object.values(R.COMMANDS).filter((d) => /rescheduleAll/.test(d.run.toString()) && d.planning !== "RESCHEDULE").map((d) => d.name);
    expect(bad).toEqual([]);
    expect(Object.values(R.COMMANDS).filter((d) => d.planning === "RESCHEDULE").length).toBeGreaterThan(15);
  });

  it("날이 지나 늦어진 주문을, 그때 마침 한 상관없는 일 탓으로 돌리지 않는다", async () => {
    await setStock(30);
    const o = await order({ qty: 2, due: "2026-12-08" });
    await c("production", "schedule.recompute", {});
    expect((await row(o)).planned_ship_date! <= "2026-12-08").toBe(true);
    // 며칠 뒤, 아무 상관 없는 다른 재질의 잔재를 등록했다
    const r = await c<{ late: Late }>("production", "remnant.add", { materialId: "CL10", widthMm: 900, heightMm: 900 }, "2026-12-08");
    expect(r.late.find((x) => x.orderId === o)).toMatchObject({ caused: false });
    const t = movedText("잔재를 등록했습니다.", r).text;
    expect(t).not.toContain("이 일로");
    expect(t).toContain("이 일과 별개로");
    const note = (await rows<{ body: string }>(`select body from notifications where kind = 'ORDER_LATE_RISK' and href = $1 order by created_at desc limit 1`, [`/ax/orders/${o}`]))[0];
    expect(note.body).toContain("오늘 기준으로 다시 계산한 결과");
    expect(note.body).not.toContain("잔재 등록");
    await drop(o);
  });

  it("새 주문이 확정되면 다른 주문의 날짜가 그 자리에서 다시 계산되고 담당자가 안다 — 발주한 거래처에는 아무 말도 하지 않는다", async () => {
    await setStock(4);
    const slow = await order({ qty: 4, widthMm: 1860 });
    // 약속일 = 지금 계산으로 딱 지킬 수 있는 날
    const due = (await forecast(slow))!;
    await rows(`update orders set promised_date = $2 where id = $1`, [slow, due]);
    await c("production", "schedule.recompute", {});
    expect((await row(slow)).planned_ship_date).toBe(due);
    const quoteId = await sent({ qty: 4, widthMm: 1870 });
    // 더 급한 약속 → 재고를 먼저 쓴다
    await rows(`update quotes set ship_date = '2026-12-01' where id = $1`, [quoteId]);
    const r = await exec("custA", "order.confirm", { quoteId });
    const mine = (r.result as { orderId: string }).orderId;
    expect(r.result).toEqual({ orderId: mine, caseNo: expect.any(String), duplicate: false });
    expect(r.events).toContain("ORDER_CONFIRMED");
    expect(r.events).not.toContain("ORDER_LATE_RISK");
    const after = await row(slow);
    expect(after.planned_ship_date! > due).toBe(true);
    expect(after.planned_ship_date).toBe(await forecast(slow));
    const note = (await rows<{ body: string; audience: string }>(`select body, audience from notifications where kind = 'ORDER_LATE_RISK' and href = $1 order by created_at desc limit 1`, [`/ax/orders/${slow}`]))[0];
    expect(note.audience).toBe("STAFF");
    expect(note.body).toContain("새 주문 확정");
    expect(JSON.stringify(await q("custB", "portal.notifications", {}))).not.toContain("약속일을 넘기게");
    await drop(slow, mine);
  });

  it("제조조건을 바꾸면 모든 주문의 출하 예정일이 함께 바뀌고, 늦어진 주문을 바로 알려준다", async () => {
    await setStock(0);
    const lead = (await rows<{ d: number }>(`select (config->>'purchaseLeadDays')::int as d from factory_configs where active`))[0].d;
    const o = await order({ qty: 2, due: "2026-12-14" });
    await c("production", "schedule.recompute", {});
    const was = (await row(o)).planned_ship_date!;
    const r = await c<{ version: number; moved: number; late: Late }>("ceo", "config.factory", { patch: { schedule: { purchaseLeadDays: lead + 10 } }, status: "HYPOTHESIS", note: "시험" });
    expect(r.moved).toBeGreaterThan(0);
    const now = await row(o);
    expect(now.planned_ship_date! > was).toBe(true);
    expect(now.planned_ship_date).toBe(await forecast(o));
    expect(r.late.find((x) => x.orderId === o)).toMatchObject({ caused: true });
    await rows(`update factory_configs set config = jsonb_set(config, '{purchaseLeadDays}', to_jsonb($1::int)) where active`, [lead]);
    await drop(o);
  });
});

describe("날짜를 말할 수 없는 주문 (맞는 원판 규격이 없음)", () => {
  it("모든 화면이 같은 말을 한다 — 거래처에는 '확인 중', 안에서는 '계산 불가', 어디에도 지어낸 날짜가 없다", async () => {
    await setStock(10);
    const o = await order({ qty: 2, due: "2026-12-20" });
    const no = (await row(o)).case_no;
    await rows(`update sheet_skus set active = false where material_id = 'CL6'`);
    await c("production", "schedule.recompute", {});
    expect(await row(o)).toMatchObject({ planned_ship_date: null, ship_unknown: true });
    // 거래처: 약속일을 '출하 예정일'로 계속 보여 주지 않는다
    type P = { today: string; order: Parameters<typeof shipOutlook>[0] };
    const p = await q<P>("custA", "portal.order", { orderId: o });
    expect(shipOutlook(p.order, p.today)).toEqual({ kind: "CHECKING", date: null });
    const home = await q<{ orders: ({ id: string } & P["order"])[] }>("custA", "portal.home");
    expect(shipOutlook(home.orders.find((x) => x.id === o)!, TODAY).kind).toBe("CHECKING");
    const hist = await q<{ orders: ({ id: string } & P["order"])[] }>("custA", "portal.history");
    expect(shipOutlook(hist.orders.find((x) => x.id === o)!, TODAY).kind).toBe("CHECKING");
    expect(JSON.stringify(p)).not.toMatch(/규격이? 없/);
    // 문의 회신 초안도 날짜를 약속하지 않는다
    const inq = await c<{ inquiryId: string }>("custA", "inquiry.create", { subject: "출하 문의", body: "언제 출하되나요?", caseNo: no });
    const ai = await q<AiResult>("office", "ai.run", { actionId: "INQUIRY_REPLY_DRAFT", targetId: inq.inquiryId });
    expect(JSON.stringify(ai)).not.toMatch(/12월 20일|12\/20/);
    expect(JSON.stringify(ai)).toContain("확인");
    // 내부: 원판 소요 · 긴급 미리보기 · 대시보드 · 생산 AI
    const n = await needs();
    expect(n.noSheet.map((x) => x.id)).toContain(o);
    expect(n.waiting.map((x) => x.id)).not.toContain(o);
    expect(await q("production", "schedule.rushPreview", { orderId: o })).toMatchObject({ noSheet: 2, impacts: [] });
    expect(await q<{ after?: unknown }>("production", "schedule.rushPreview", { orderId: o })).not.toHaveProperty("after.shipDate");
    const dash = await q<{ lateSum: { count: number }; lateRisk: { id: string; forecast_ship: string | null; no_sheet: number; late_fee?: number | null }[] }>("ceo", "ax.dashboard");
    const board = await q<{ orders: { id: string; late: boolean }[] }>("ceo", "prod.board");
    expect(dash.lateSum.count).toBe(board.orders.filter((x) => x.late).length);
    expect(dash.lateRisk.find((x) => x.id === o)).toMatchObject({ forecast_ship: null, no_sheet: 2 });
    expect(dash.lateRisk.find((x) => x.id === o)!.late_fee).toBeUndefined();
    expect(JSON.stringify(await q("production", "ai.run", { actionId: "PRODUCTION_MERGE_ANALYSIS" }))).not.toContain("미정(보류)");
    await rows(`update sheet_skus set active = true where id = $1`, [SKU]);
    await c("production", "schedule.recompute", {});
    expect(await row(o)).toMatchObject({ ship_unknown: false, planned_ship_date: expect.any(String) });
    await drop(o);
  });
  it("생산계획을 세우기 전에는 더 일찍 끝날 것 같아도 약속일로 안내한다 · 늦어질 것 같으면 알린다", () => {
    const o = { status: "CONFIRMED", customer_stage: "ORDER_CONFIRMED", promised_date: "2026-12-10", planned_ship_date: "2026-12-04" };
    expect(shipOutlook(o, TODAY)).toEqual({ kind: "OK", date: "2026-12-10" });
    expect(shipOutlook({ ...o, planned_ship_date: "2026-12-15" }, TODAY)).toEqual({ kind: "LATER", date: "2026-12-15" });
    expect(shipOutlook({ ...o, status: "SCHEDULED" }, TODAY)).toEqual({ kind: "OK", date: "2026-12-04" });
    expect(shipOutlook({ ...o, status: "ON_HOLD", ship_unknown: true }, TODAY).kind).toBe("HOLD");
  });
});

describe("원판 재고를 되돌릴 때", () => {
  const commit = async (a: number, b: number) => {
    const I = await import("@/lib/shared/importer");
    const [header, ...body] = I.parseCsv(["재질,가로,세로,재고수량,매입단가,LOT번호,입고일", `CL6,3660,2440,${a},41000,R7-A,${TODAY}`, `CL6,3660,2440,${b},41000,R7-B,${TODAY}`].join("\n"));
    return c<{ batchId: string }>("ceo", "import.commit", { kind: "SHEET_STOCK", fileName: "재고.csv", rows: I.applyMapping(body, I.guessMapping(header, "SHEET_STOCK")) });
  };
  const batch = async (id: string) => (await rows<{ version: number; entity_ids: string[] }>(`select version, entity_ids from import_batches where id = $1`, [id]))[0];

  it("이관을 되돌리면 같은 LOT 번호로 바로잡아 다시 넣을 수 있다 · 먼저 하나를 취소했어도 나머지를 되돌린다", async () => {
    const before = await stockOf();
    const a = await commit(3, 5);
    expect(await stockOf()).toBe(before + 8);
    const b = await batch(a.batchId);
    const one = (await rows<{ id: string }>(`select id from sheet_lots where lot_no = 'R7-A' and cancelled_at is null`))[0].id;
    await c("production", "inventory.cancelReceipt", { lotId: one, reason: "수량 오타" });
    await c("ceo", "import.revert", { batchId: a.batchId, expectedVersion: b.version, reason: "잘못된 파일" });
    expect(await stockOf()).toBe(before);
    const again = await commit(4, 4);
    expect(await stockOf()).toBe(before + 8);
    await c("ceo", "import.revert", { batchId: again.batchId, expectedVersion: (await batch(again.batchId)).version, reason: "시험 정리" });
  });

  it("되돌릴 수 없는 이유를 사실대로 말한다 — 조정으로 줄었는데 '생산계획이 잡고 있다'고 하지 않는다", async () => {
    await setStock(0);
    const r = await c<{ lotId: string }>("production", "inventory.receive", { skuId: SKU, lotNo: "R7-C", receivedOn: TODAY, qty: 50, noPurchase: true });
    await c("production", "inventory.adjust", { skuId: SKU, delta: -45, reason: "실사 차이" });
    await expect(c("production", "inventory.cancelReceipt", { lotId: r.lotId, reason: "잘못 입력" })).rejects.toThrow(/재고 조정이나 재단으로 이미 줄었습니다/);
  });

  it("모자란 계획이 둘이면 같은 재고를 계획마다 '있다'고 세지 않는다", async () => {
    await setStock(0);
    const [a, b] = [await order({ qty: 3, due: "2026-12-10", widthMm: 1880 }), await order({ qty: 3, due: "2026-12-12", widthMm: 1880 })];
    const pa = await c<{ plans: { planId: string }[] }>("production", "plan.build", { orderIds: [a] });
    const pb = await c<{ plans: { planId: string }[] }>("production", "plan.build", { orderIds: [b] });
    await setStock(0);
    await c("production", "inventory.receive", { skuId: SKU, lotNo: "R7-D", receivedOn: TODAY, qty: 3, noPurchase: true });
    const plans = (await q<{ plans: { id: string; short_now: number; order_ids: string[] }[] }>("ceo", "prod.board")).plans;
    const short = (id: string) => plans.find((p) => p.order_ids.includes(id))!;
    expect(short(a).short_now).toBe(0);
    expect(short(b).short_now).toBe(3);
    const d = await q<{ plan: { short_now: number; short_alone: number } }>("production", "plan.detail", { planId: short(b).id });
    expect(d.plan).toMatchObject({ short_now: 3, short_alone: 0 }); // 이 계획부터 지시할 수는 있다 — 그러면 급한 계획이 모자란다
    expect([pa, pb]).toHaveLength(2);
    for (const id of [a, b]) await c("production", "plan.cancel", { planId: short(id).id, expectedVersion: (await rows<{ version: number }>(`select version from cut_plans where id = $1`, [short(id).id]))[0].version, reason: "시험 정리" });
    await drop(a, b);
  });
});

describe("여러 사람이 한꺼번에 일해도", () => {
  it("서로 기다리다 멈추지 않고, 마지막에 저장된 출하 예정일이 지금 계산과 같다", async () => {
    await setStock(12);
    const os: string[] = [];
    for (let i = 0; i < 5; i++) os.push(await order({ qty: 2 + i, due: `2026-12-${String(8 + i).padStart(2, "0")}`, widthMm: 1800 + i * 10 }));
    const v = async (id: string) => (await row(id)).version;
    const vs = await Promise.all(os.map(v));
    const jobs: Promise<unknown>[] = [];
    os.forEach((id, i) => {
      jobs.push(i % 2 ? c("office", "order.hold", { orderId: id, expectedVersion: vs[i], hold: true, reason: "동시 시험" }) : c("production", "order.setPriority", { orderId: id, expectedVersion: vs[i], priority: i, reason: "동시 시험" }));
      jobs.push(c("production", "inventory.adjust", { skuId: SKU, delta: i % 2 ? -1 : 2, reason: "동시 시험" }));
      jobs.push(c("production", "remnant.add", { materialId: "CL6", widthMm: 1000 + i, heightMm: 1200 }));
      jobs.push(c("production", "schedule.recompute", {}));
    });
    const res = await Promise.allSettled(jobs);
    expect(res.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason))).toEqual([]);
    const open = await rows<{ id: string; planned_ship_date: string | null }>(`select id, planned_ship_date from orders where id = any($1) and status <> 'ON_HOLD'`, [os]);
    expect(open.length).toBe(3);
    for (const o of open) expect(o.planned_ship_date, o.id).toBe(await forecast(o.id));
    await drop(...os);
  }, 60_000);
});
