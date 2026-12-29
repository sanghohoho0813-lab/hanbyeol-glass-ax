/** 약속 출하일: 견적의 약속일 계산 · 발주 확정 때 재확인 · 거래처와 합의한 변경 기록 · 납기 준수율은 처음 약속으로 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import { promiseDateOf } from "@/lib/engine/calendar";
import { DEMO_FACTORY_CONFIG } from "@/lib/engine/config";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let sys: typeof import("@/server/context").asSystem;
let seq = 0;
const NOW = new Date("2026-11-30T11:00:00+09:00");
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = async <T>(key: string, name: string, args: unknown = {}, now = NOW) => (await K.executeQuery(R.queryByName(name)!, actor(key), args, now)) as T;
const c = async <T>(key: string, name: string, args: unknown, now = NOW) => (await K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `dc-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now })).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => sys((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;
type Row = { id: string; case_no: string; customer_id: string; version: number; promised_date: string; kpi_due_date: string | null; due_prev: string | null; due_note: string; due_change_cause: string | null };
const order = async (id: string) => (await rows<Row>(`select id, case_no, customer_id, version, promised_date, kpi_due_date, due_prev, due_note, due_change_cause from orders where id = $1`, [id]))[0];
const custOf = (customerId: string) => Object.entries(ids.members).find(([, m]) => m.customerId === customerId)![0];

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  sys = (await import("@/server/context")).asSystem;
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("견적이 약속하는 출하일", () => {
  const cfg = DEMO_FACTORY_CONFIG;
  it("희망일이 가능하면 희망일 · 휴무일이면 그 앞 근무일 (쉬는 날을 약속하지 않는다)", () => {
    expect(promiseDateOf("2026-12-02", "2026-12-08", cfg)).toBe("2026-12-08");
    expect(promiseDateOf("2026-12-02", "2026-12-12", cfg), "토요일 희망 → 금요일").toBe("2026-12-11");
    expect(promiseDateOf("2026-12-24", "2026-12-25", cfg), "성탄절 희망 → 전날").toBe("2026-12-24");
  });
  it("희망일이 없거나 맞출 수 없으면 가장 빠른 날 + 회사가 정한 여유 (기본 0)", () => {
    expect(promiseDateOf("2026-12-02", null, cfg)).toBe("2026-12-02");
    expect(promiseDateOf("2026-12-02", "2026-12-01", cfg)).toBe("2026-12-02");
    expect(promiseDateOf("2026-12-03", null, { ...cfg, promiseBufferDays: 2 }), "목 + 2근무일 = 월").toBe("2026-12-07");
    // 여유를 두더라도 거래처가 원한 가능한 날짜는 그대로 지킨다
    expect(promiseDateOf("2026-12-02", "2026-12-03", { ...cfg, promiseBufferDays: 2 })).toBe("2026-12-03");
  });
  it("여유 근무일은 대표가 설정에서 바꾸고, 새 견적부터 반영된다", async () => {
    const lines = [{ kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 900, heightMm: 1200, qty: 4, edge: "FLAT_POLISH", holes: [], label: "", notches: 0, cutouts: 0, rotationAllowed: true }];
    const rfq = await c<{ rfqId: string }>("custA", "rfq.submit", { siteName: "여유일 시험", lines, clientKey: "bufferkey-000001" });
    const ship = async () => (await rows<{ ship_date: string }>(`select ship_date from quotes where rfq_id = $1 order by revision desc limit 1`, [rfq.rfqId]))[0]?.ship_date;
    const ver = async () => (await rows<{ version: number }>(`select version from rfqs where id = $1`, [rfq.rfqId]))[0].version;
    await c("office", "quote.compute", { rfqId: rfq.rfqId, expectedVersion: await ver() });
    const a = await ship();
    await expect(c("office", "config.factory", { patch: { schedule: { promiseBufferDays: 2 } }, status: "HYPOTHESIS", note: "권한 확인" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c("ceo", "config.factory", { patch: { schedule: { promiseBufferDays: 1.5 } }, status: "HYPOTHESIS", note: "정수 아님" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(c("ceo", "config.factory", { patch: { schedule: { version: 9 } }, status: "HYPOTHESIS", note: "다른 항목" })).rejects.toMatchObject({ code: "VALIDATION" });
    await c("ceo", "config.factory", { patch: { schedule: { promiseBufferDays: 2 } }, status: "HYPOTHESIS", note: "약속 여유 2일" });
    await c("office", "quote.compute", { rfqId: rfq.rfqId, expectedVersion: await ver() });
    expect(await ship()).toBe(promiseDateOf(a, null, { ...DEMO_FACTORY_CONFIG, promiseBufferDays: 2 }));
    await c("ceo", "config.factory", { patch: { schedule: { promiseBufferDays: 0 } }, status: "HYPOTHESIS", note: "되돌림" });
  });
});

describe("약속 출하일 변경", () => {
  const args = (o: Row, over: Record<string, unknown> = {}) => ({ orderId: o.id, expectedVersion: o.version, newDate: "2026-12-10", cause: "US", agreed: true, reason: "현장 소장과 통화 — 10일 오전 도착으로 합의", note: "강화 공정 일정으로 10일에 출하합니다", ...over });
  const pick = async (n = 0) => order((await rows<{ id: string }>(`select id from orders where status in ('SCHEDULED','IN_PRODUCTION','CONFIRMED') and promised_date < '2026-12-09' order by id offset $1 limit 1`, [n]))[0].id);

  it("합의 확인·날짜·권한을 서버가 확인한다", async () => {
    const o = await pick();
    await expect(c("office", "order.changeDue", args(o, { agreed: false }))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(c("office", "order.changeDue", args(o, { newDate: "2026-11-27" }))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(c("office", "order.changeDue", args(o, { newDate: "2026-12-12" })), "토요일").rejects.toMatchObject({ code: "VALIDATION" });
    await expect(c("office", "order.changeDue", args(o, { newDate: o.promised_date }))).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(c("production", "order.changeDue", args(o))).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c(custOf(o.customer_id), "order.changeDue", args(o))).rejects.toMatchObject({ code: "FORBIDDEN" });
    const done = (await rows<{ id: string }>(`select id from orders where status in ('SHIPPED','CLOSED') limit 1`))[0];
    await expect(c("office", "order.changeDue", args(await order(done.id)))).rejects.toMatchObject({ code: "STATE" });
  });

  it("우리 사정으로 미루면 처음 약속일을 기준으로 남기고 · 거래처에는 안내문만 보인다", async () => {
    const o = await pick();
    const r = await c<{ promised: string; stillLate: number }>("office", "order.changeDue", args(o));
    expect(r).toMatchObject({ promised: "2026-12-10", stillLate: 0 });
    let n = await order(o.id);
    expect(n).toMatchObject({ promised_date: "2026-12-10", kpi_due_date: o.promised_date, due_prev: o.promised_date, due_change_cause: "US" });
    // 한 번 더 미뤄도 처음 약속일은 그대로
    await c("office", "order.changeDue", args(n, { newDate: "2026-12-14" }));
    n = await order(o.id);
    expect(n).toMatchObject({ promised_date: "2026-12-14", kpi_due_date: o.promised_date, due_prev: "2026-12-10" });
    const key = custOf(o.customer_id);
    const po = await q<{ order: Record<string, unknown> }>(key, "portal.order", { orderId: o.id });
    expect(po.order).toMatchObject({ promised_date: "2026-12-14", due_prev: "2026-12-10", due_note: "강화 공정 일정으로 10일에 출하합니다" });
    const all = JSON.stringify([po, await q(key, "portal.notifications", {})]);
    expect(all).toContain("출하일이 바뀌었습니다");
    expect(all, "내부 합의 기록·기준일·사정은 보내지 않는다").not.toMatch(/현장 소장|kpi_due|due_change_cause/);
    // 다른 거래처에는 알림도 가지 않는다
    const other = Object.entries(ids.members).find(([, m]) => m.customerId && m.customerId !== o.customer_id)![0];
    expect(JSON.stringify(await q(other, "portal.notifications", {}))).not.toContain(o.case_no);
  });

  it("거래처 요청으로 바꾸면 새 날짜가 기준이 된다 · 지연 위험도 새 약속일로 다시 판정", async () => {
    const o = await pick(1);
    await c("ceo", "order.changeDue", args(o, { cause: "CUSTOMER", note: "" }));
    expect(await order(o.id)).toMatchObject({ promised_date: "2026-12-10", kpi_due_date: null, due_change_cause: "CUSTOMER" });
    const b = await q<{ orders: { id: string; late: boolean }[] }>("ceo", "prod.board");
    expect(b.orders.find((x) => x.id === o.id)!.late).toBe(false);
  });

  it("납기 준수율: 미뤄서 맞춘 주문은 '지킴'으로 세지 않는다", async () => {
    const { computeKpis } = await import("@/server/queries/evidence");
    const kpi = async () => (await sys((tx) => computeKpis(tx, "2026-09-01", "2026-11-30"))).find((k) => k.key === "KPI3B_ON_TIME")!;
    const before = await kpi();
    // 약속일 안에 출하된 주문 하나를 골라 '우리 사정으로 미룬 주문'으로 만든다 (처음 약속은 출하 전날)
    const o = (await rows<{ id: string; ship: string }>(`select o.id, to_char(max(s.dispatched_at) at time zone 'Asia/Seoul', 'YYYY-MM-DD') as ship from orders o join shipments s on s.order_id = o.id where o.status in ('SHIPPED','CLOSED') group by o.id having to_char(max(s.dispatched_at) at time zone 'Asia/Seoul', 'YYYY-MM-DD') <= max(o.promised_date) limit 1`))[0];
    await rows(`update orders set kpi_due_date = to_char($2::date - 1, 'YYYY-MM-DD'), due_change_cause = 'US' where id = $1`, [o.id, o.ship]);
    const after = await kpi();
    expect(after.sample).toBe(before.sample);
    expect(Math.round((before.value! / 100) * before.sample) - Math.round((after.value! / 100) * after.sample)).toBe(1);
    expect(after.note).toContain("우리 사정으로 미뤘거나 약속일을 넘긴 1건은 처음 약속일로");
    expect(before.note).toBeUndefined();
  });

  it("발주가 확정될 때 약속일을 지키기 어려우면 담당자에게 바로 알린다 (거래처에는 보내지 않음)", async () => {
    const s = (await rows<{ id: string; customer_id: string; case_no: string }>(`select id, customer_id, case_no from quotes where status = 'SENT' and ship_date >= '2026-11-30' limit 1`))[0];
    expect(s, "발주할 수 있는 견적").toBeTruthy();
    await rows(`update quotes set ship_date = '2026-11-30' where id = $1`, [s.id]);
    const key = custOf(s.customer_id);
    const r = await c<{ orderId: string }>(key, "order.confirm", { quoteId: s.id, poNo: "PO-LATE" });
    const list = JSON.stringify(await q("office", "ax.notifications", {}));
    expect(list).toContain("수주 확정 · 약속일 지키기 어려움");
    expect(JSON.stringify(await q(key, "portal.notifications", {}))).not.toContain("지키기 어려움");
    const d = await q<{ lateRisk: { id: string }[] }>("office", "ax.dashboard");
    expect(d.lateRisk.map((x) => x.id)).toContain(r.orderId);
  });
});
