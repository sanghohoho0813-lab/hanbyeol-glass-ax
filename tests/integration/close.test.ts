/**
 * 월 마감 점검 · 역할×명령 전수 권한 · 원자성 · 같은 요청 재전송(재시도) · 동시 수정
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
const NOW = new Date("2026-11-30T15:00:00+09:00");
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = <T = unknown>(key: string, name: string, args: unknown = {}) => K.executeQuery(R.queryByName(name)!, actor(key), args, NOW) as Promise<T>;
let seq = 0;
const c = <T = unknown>(key: string, name: string, args: unknown, idemKey?: string) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: idemKey ?? `cl-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now: NOW });
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

type Close = { ready: boolean; checks: { key: string; ok: boolean; count: number; advisory?: boolean }[]; totals: Record<string, number> };
const check = (d: Close, k: string) => d.checks.find((x) => x.key === k)!;

describe("월 마감 점검", () => {
  it("데모 11월: 미수 대사·수량·재고는 일치, 출하 후 미청구 1건은 '확인 필요'로 잡힌다", async () => {
    const d = await q<Close>("ceo", "close.check", { month: "2026-11" });
    for (const k of ["AR_ROLL", "AR_DETAIL", "OVERPAID", "LINE_QTY", "STOCK", "RESERVATION", "CLOSEOUT"]) expect(check(d, k).ok, k).toBe(true);
    expect(check(d, "UNBILLED").ok).toBe(false);
    expect(check(d, "UNBILLED").count).toBeGreaterThan(0);
    expect(d.ready).toBe(false);
    expect(d.totals.arEnd).toBeCloseTo(d.totals.arStart + d.totals.invoicedTotal - d.totals.collected, 0);
  });
  it("미청구 출하를 청구하면 그 항목이 일치로 바뀐다", async () => {
    const s = (await sys<{ id: string; order_id: string }>(`select s.id, s.order_id from shipments s where s.status in ('DISPATCHED','DELIVERED') and not exists (select 1 from invoices i where i.shipment_id = s.id and i.status <> 'VOID')`))[0];
    await c("office", "invoice.issue", { orderId: s.order_id, shipmentId: s.id, issuedOn: "2026-11-30" });
    const d = await q<Close>("ceo", "close.check", { month: "2026-11" });
    expect(check(d, "UNBILLED").ok).toBe(true);
    expect(check(d, "AR_ROLL").ok).toBe(true);
  });
  it("기록을 직접 어긋나게 하면 잡아낸다 (과다 입금 · 재고 음수 · 저장 수량 불일치)", async () => {
    const inv = (await sys<{ id: string; customer_id: string; total: number }>(`select id, customer_id, total from invoices where status <> 'VOID' limit 1`))[0];
    await sys(`insert into payments (id, company_id, invoice_id, customer_id, amount, paid_on, status) values ('pay_close_test1', $1, $2, $3, $4, '2026-11-30', 'ACTIVE')`, [ids.companyId, inv.id, inv.customer_id, inv.total + 1]);
    await sys(`insert into inventory_moves (id, company_id, sku_id, kind, d_on_hand, d_reserved) values ('mov_close_test1', $1, 'CL12-3660x2440', 'ADJUST', -999, 0)`, [ids.companyId]);
    const ol = (await sys<{ id: string; cut_qty: number }>(`select ol.id, ol.cut_qty from order_lines ol join orders o on o.id = ol.order_id where o.status <> 'CANCELLED' and o.updated_at > now() - interval '400 days' and ol.cut_qty > 0 limit 1`))[0];
    await sys(`update order_lines set cut_qty = cut_qty + 5 where id = $1`, [ol.id]);
    await sys(`update orders set updated_at = '2026-11-15T00:00:00+09:00' where id = (select order_id from order_lines where id = $1)`, [ol.id]);
    const d = await q<Close>("ceo", "close.check", { month: "2026-11" });
    expect(check(d, "OVERPAID").ok).toBe(false);
    expect(check(d, "STOCK").ok).toBe(false);
    expect(check(d, "LINE_QTY").ok).toBe(false);
    expect(d.ready).toBe(false);
    // 원상 복구 (뒤 시험용)
    await sys(`delete from payments where id = 'pay_close_test1'`);
    await sys(`delete from inventory_moves where id = 'mov_close_test1'`);
    await sys(`update order_lines set cut_qty = $2 where id = $1`, [ol.id, ol.cut_qty]);
  });
  it("영업은 마감 점검을 보되 원가 정산 항목은 없다 · 생산·거래처는 볼 수 없다", async () => {
    const d = await q<Close>("office", "close.check", { month: "2026-11" });
    expect(d.checks.some((x) => x.key === "CLOSEOUT")).toBe(false);
    await expect(q("production", "close.check", { month: "2026-11" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(q("custA", "close.check", { month: "2026-11" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(q("ceo", "close.check", { month: "2026-13" })).rejects.toMatchObject({ code: "VALIDATION" });
  });
});

describe("역할 × 명령·조회 전수: 허용되지 않은 역할은 인자와 상관없이 서버가 거부", () => {
  const ROLES = ["ceo", "office", "production", "custA"] as const;
  const roleOf = (k: string) => (k === "custA" ? "customer" : k);
  it("모든 명령", async () => {
    let checked = 0;
    for (const def of Object.values(R.COMMANDS)) {
      for (const k of ROLES) {
        if ((def.roles as string[]).includes(roleOf(k))) continue;
        if (def.demoOnly) continue;
        await expect(K.executeCommand(def, actor(k), {}, { idemKey: `perm-${def.name}-${k}-x`, requestId: "t", isDemo: true }), `${def.name} as ${k}`).rejects.toMatchObject({ code: "FORBIDDEN" });
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(60);
  });
  it("모든 조회", async () => {
    let checked = 0;
    for (const def of Object.values((await import("@/server/queries")).QUERIES)) {
      for (const k of ROLES) {
        if ((def.roles as string[]).includes(roleOf(k))) continue;
        await expect(K.executeQuery(def, actor(k), {}), `${def.name} as ${k}`).rejects.toMatchObject({ code: "FORBIDDEN" });
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(30);
  });
  it("거래처 전용 조회는 내부 직원이 직접 부를 수 없다 (미리보기는 별도 경로 · 읽기 전용)", async () => {
    for (const name of ["portal.home", "portal.rfq", "portal.order", "portal.history", "portal.inquiries", "portal.account", "portal.orderFiles"]) await expect(q("office", name, {}), name).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("원자성 · 재시도 · 동시 수정", () => {
  it("명령 중간에 실패하면 앞에서 쓴 것까지 모두 되돌아간다 (부분 저장 없음)", async () => {
    const def = K.command({ name: "test.partialFail", roles: ["office"], args: (x: unknown) => x as Record<string, never> }).run(async (cx) => {
      await cx.tx.query(`update customers set note = '중간 저장' where id = $1`, [ids.members.custA.customerId]);
      await cx.emit({ type: "TEST_EVENT", entityType: "customer", entityId: ids.members.custA.customerId! });
      await cx.audit("customer", ids.members.custA.customerId!, null, { x: 1 });
      throw new Error("일부러 실패");
    });
    await expect(K.executeCommand(def, actor("office"), {}, { idemKey: "atomic-test-0001", requestId: "t", isDemo: true })).rejects.toThrow(/일부러/);
    expect((await sys<{ note: string }>(`select note from customers where id = $1`, [ids.members.custA.customerId]))[0].note).not.toBe("중간 저장");
    expect((await sys(`select 1 from domain_events where type = 'TEST_EVENT'`)).length).toBe(0);
    expect((await sys(`select 1 from command_log where idem_key = 'atomic-test-0001'`)).length).toBe(0);
  });
  it("네트워크 끊김 뒤 같은 요청 번호로 재전송 → 한 번만 처리하고 같은 응답 · 같은 번호 다른 내용은 거부", async () => {
    const args = { orderId: "", plannedDate: "2026-11-30", lines: [] as { orderLineId: string; qty: number }[] };
    const o = (await sys<{ id: string }>(`select o.id from orders o join order_lines ol on ol.order_id = o.id where o.status = 'READY_TO_SHIP' limit 1`))[0];
    const lines = await sys<{ id: string; passed_qty: number; shipped_qty: number }>(`select id, passed_qty, shipped_qty from order_lines where order_id = $1`, [o.id]);
    args.orderId = o.id;
    args.lines = lines.filter((l) => l.passed_qty > l.shipped_qty).map((l) => ({ orderLineId: l.id, qty: 1 }));
    const first = await c<{ shipmentId: string }>("office", "shipment.create", args, "retry-ship-0001");
    const again = await c<{ shipmentId: string }>("office", "shipment.create", args, "retry-ship-0001");
    expect(again.replayed).toBe(true);
    expect((again.result as { shipmentId: string }).shipmentId).toBe((first.result as { shipmentId: string }).shipmentId);
    expect((await sys(`select 1 from shipments where order_id = $1 and status = 'PLANNED'`, [o.id])).length).toBe(1);
    await expect(c("office", "shipment.create", { ...args, plannedDate: "2026-12-01" }, "retry-ship-0001")).rejects.toMatchObject({ code: "IDEMPOTENCY_MISMATCH" });
  });
  it("두 기기가 같은 버전으로 동시에 처리 → 하나만 성공, 다른 하나는 충돌 (덮어쓰기 없음)", async () => {
    const sh = (await sys<{ id: string; version: number }>(`select id, version from shipments where status = 'PLANNED' limit 1`))[0];
    const results = await Promise.allSettled([
      c("office", "shipment.dispatch", { shipmentId: sh.id, expectedVersion: sh.version, vehicle: "기기A", driver: "A", deliveryCost: 10000 }),
      c("ceo", "shipment.dispatch", { shipmentId: sh.id, expectedVersion: sh.version, vehicle: "기기B", driver: "B", deliveryCost: 20000 }),
    ]);
    const ok = results.filter((r) => r.status === "fulfilled");
    const bad = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok.length).toBe(1);
    expect(bad.length).toBe(1);
    expect(["VERSION_CONFLICT", "STATE"]).toContain((bad[0].reason as { code: string }).code);
    const row = (await sys<{ vehicle: string; delivery_cost: number; status: string }>(`select vehicle, delivery_cost, status from shipments where id = $1`, [sh.id]))[0];
    expect(row.status).toBe("DISPATCHED");
    expect([["기기A", 10000], ["기기B", 20000]]).toContainEqual([row.vehicle, row.delivery_cost]);
  });
});
