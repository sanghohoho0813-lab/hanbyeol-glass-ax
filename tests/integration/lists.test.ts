/**
 * 긴 목록 — 합계·건수는 목록 길이와 상관없이 전체 기록과 같다 · 나눠 받아도 빠지거나 겹치지 않는다 · 권한은 목록과 내보내기가 같다
 * (예전에는 화면이 최근 100~300건만으로 미수·미청구·수익성 합계를 내서, 거래가 쌓이면 오래된 금액이 조용히 빠졌다)
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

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
const q = async <T>(key: string, name: string, args: unknown = {}) => (await K.executeQuery(R.queryByName(name)!, actor(key), args, NOW)) as T;
const c = async <T>(key: string, name: string, args: unknown) => (await K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `lists-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now: NOW })).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => sys((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;
const num = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
type Row = Record<string, unknown> & { id: string };
type Fin = { unbilled: Row[]; shipments: Row[]; invoices: (Row & { status: string; due_on: string; outstanding: number })[]; payments: Row[]; aging: { notDue: number; d1_30: number; d31_60: number; d61: number; total: number } | null; counts: Record<string, number> };

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  sys = (await import("@/server/context")).asSystem;
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("합계는 목록 길이와 상관없다", () => {
  it("출하·매출: 1건만 받아도 미수·미청구·건수가 전체 기록과 같다", async () => {
    const one = await q<Fin>("ceo", "finance.overview", { limit: 1 });
    const all = await q<Fin>("ceo", "finance.overview", { limit: 1000 });
    expect(one.shipments.length).toBe(1);
    expect(one.aging).toEqual(all.aging);
    expect(one.counts).toEqual(all.counts);
    expect(one.unbilled.map((x) => x.id)).toEqual(all.unbilled.map((x) => x.id));
    const ar = await num(`select coalesce(sum(i.total - coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id and p.status = 'ACTIVE'),0)),0)::float as n from invoices i where i.status in ('ISSUED','PARTIALLY_PAID')`);
    expect(one.aging!.total).toBe(ar);
    const a = one.aging!;
    expect(a.notDue + a.d1_30 + a.d31_60 + a.d61).toBe(a.total);
    expect(all.counts).toMatchObject({ shipments: await num(`select count(*)::int as n from shipments`), invoices: await num(`select count(*)::int as n from invoices`), payments: await num(`select count(*)::int as n from payments`) });
  });
  it("원가·수익성 요약과 업종별 마진은 1건만 받아도 같다", async () => {
    type P = { orders: Row[]; total: number; summary: { closed: number; open: number; revenue: number; actual: number }; segments: { revenue: number }[] };
    const one = await q<P>("ceo", "profit.overview", { limit: 1 });
    const all = await q<P>("ceo", "profit.overview", { limit: 1000 });
    expect(one.orders.length).toBe(1);
    expect(one.summary).toEqual(all.summary);
    expect(one.segments).toEqual(all.segments);
    expect(one.summary.closed + one.summary.open).toBe(one.total);
    expect(all.orders.length).toBe(one.total);
    expect(one.segments.reduce((s, x) => s + x.revenue, 0)).toBe(await num(`select sum(supply_amount)::float as n from orders where status <> 'CANCELLED'`));
  });
  it("거래처 상세: 매출·미수·전환 건수가 거래처 목록·원 기록과 같다", async () => {
    const list = await q<{ id: string; revenue: number; receivable: number; orders: number; closed_revenue: number; actual_cost: number }[]>("ceo", "customer.list");
    for (const x of list) {
      const d = await q<{ totals: { revenue: number; receivable: number; activeOrders: number }; settled: { revenue: number; actual: number } | null }>("ceo", "customer.detail", { customerId: x.id });
      expect(d.totals).toMatchObject({ revenue: x.revenue, receivable: x.receivable, activeOrders: x.orders });
      expect({ revenue: d.settled?.revenue ?? 0, actual: d.settled?.actual ?? 0 }).toEqual({ revenue: x.closed_revenue, actual: x.actual_cost });
    }
    const office = await q<{ settled: unknown }>("office", "customer.detail", { customerId: list[0].id });
    expect(office.settled).toBeNull();
  });
  it("견적·수주: 탭 건수 = 상태별 전체 건수", async () => {
    const d = await q<{ rows: Row[]; counts: Record<string, number>; total: number }>("office", "rfq.page", { tab: "all", limit: 3 });
    expect(d.rows.length).toBe(3);
    expect(d.counts.all).toBe(await num(`select count(*)::int as n from rfqs`));
    expect(d.counts.open + d.counts.QUOTED + d.counts.CONVERTED + d.counts.closed).toBe(d.counts.all);
    expect(d.total).toBe(d.counts.all);
  });
  it("거래처 포털: 끝난 거래를 1건만 받아도 진행 중 거래는 전부 · 건수는 전체", async () => {
    type H = { counts: { open: number; done: number }; orders: { id: string; status: string }[]; rfqs: { open: boolean }[] };
    for (const who of ["custA", "custB"]) {
      const one = await q<H>(who, "portal.history", { limit: 1 });
      const all = await q<H>(who, "portal.history", { limit: 1000 });
      const isDone = (o: { status: string }) => ["CLOSED", "SHIPPED"].includes(o.status);
      expect(one.counts).toEqual(all.counts);
      expect(all.counts.open).toBe(all.orders.filter((o) => !isDone(o)).length + all.rfqs.filter((r) => r.open).length);
      expect(all.counts.done).toBe(all.orders.filter(isDone).length + all.rfqs.filter((r) => !r.open).length);
      expect(one.orders.filter((o) => !isDone(o)).length).toBe(all.orders.filter((o) => !isDone(o)).length);
      expect(one.orders.filter(isDone).length).toBeLessThanOrEqual(1);
    }
  });
});

describe("할 일이 먼저 · 검색", () => {
  it("청구서는 미수(기한 빠른 순)부터 · 출하는 끝나지 않은 것부터", async () => {
    const d = await q<Fin>("office", "finance.overview", { limit: 1000 });
    const open = (s: string) => ["ISSUED", "PARTIALLY_PAID"].includes(s);
    const lastOpen = d.invoices.findLastIndex((i) => open(i.status));
    expect(d.invoices.slice(0, lastOpen + 1).every((i) => open(i.status))).toBe(true);
    const dues = d.invoices.slice(0, lastOpen + 1).map((i) => i.due_on);
    expect(dues).toEqual([...dues].sort());
    const moving = d.shipments.map((s) => ["PLANNED", "DISPATCHED"].includes(s.status as string));
    expect(moving).toEqual([...moving].sort((x, y) => Number(y) - Number(x)));
  });
  it("검색: 번호·거래처·초성·여러 단어 · % 는 글자 그대로 · 합계는 검색에 흔들리지 않는다", async () => {
    const all = await q<Fin>("office", "finance.overview", { limit: 1000 });
    const inv = all.invoices[0] as unknown as Row & { invoice_no: string; customer_name: string };
    const hit = await q<Fin>("office", "finance.overview", { q: inv.invoice_no });
    expect(hit.invoices.map((i) => i.id)).toEqual([inv.id]);
    expect(hit.aging).toEqual(all.aging);
    expect(hit.counts.unbilled).toBe(all.counts.unbilled);
    const { choseong } = await import("@/lib/shared/searchText");
    const key = choseong(inv.customer_name.replace(/\s*\(가상\)/, "").replace(/\s/g, "")).slice(0, 3);
    const byCho = await q<Fin>("office", "finance.overview", { q: key, limit: 1000 });
    expect(byCho.invoices.some((i) => i.id === inv.id)).toBe(true);
    expect(byCho.invoices.length).toBeLessThan(all.invoices.length);
    const page = await q<{ rows: Row[]; counts: { all: number } }>("office", "rfq.page", { tab: "all", q: "%", limit: 10 });
    expect(page.counts.all).toBe(0);
  });
});

describe("청구 여부는 어느 화면에서나 같다", () => {
  it("대시보드·출하·매출·월 마감의 미청구 건수가 같다 · 선금만 청구한 주문의 출하는 미청구로 남는다", async () => {
    const same = async () => {
      const f = await q<Fin>("ceo", "finance.overview");
      const dash = await q<{ queue: { unbilled: number } }>("ceo", "ax.dashboard");
      const close = await q<{ checks: { key: string; count: number }[] }>("ceo", "close.check", { month: "2026-11" });
      expect(dash.queue.unbilled).toBe(f.counts.unbilled);
      expect(close.checks.find((x) => x.key === "UNBILLED")!.count).toBe(f.counts.unbilled);
      expect(f.unbilled.length).toBe(f.counts.unbilled);
      return f;
    };
    const before = await same();
    expect(before.counts.unbilled, "데모에 미청구 출하가 있어야 의미 있는 시험").toBeGreaterThan(0);
    const target = before.unbilled[0] as Row & { order_id: string };
    // 선금 1,000원만 청구 → 그 출하는 아직 미청구
    await c("office", "invoice.issue", { orderId: target.order_id, issuedOn: "2026-11-30", supplyAmount: 1000 });
    const mid = await same();
    expect(mid.unbilled.map((x) => x.id)).toContain(target.id);
    // 주문 단위로 나머지를 모두 청구 → 출하 금액을 덮으므로 청구된 것
    await c("office", "invoice.issue", { orderId: target.order_id, issuedOn: "2026-11-30" });
    const after = await same();
    expect(after.unbilled.map((x) => x.id)).not.toContain(target.id);
  });
});

describe("내보내기", () => {
  type E = { rows: Row[]; total: number; next: number | null };
  it("전체 건수와 같고 겹치지 않는다", async () => {
    for (const [kind, table] of [["quotes", "rfqs"], ["invoices", "invoices"], ["payments", "payments"], ["closeouts", "orders where status <> 'CANCELLED'"]] as const) {
      const d = await q<E>("ceo", "export.rows", { kind });
      expect(d.total, kind).toBe(await num(`select count(*)::int as n from ${table}`));
      expect(new Set(d.rows.map((r) => r.id)).size, kind).toBe(d.total);
      expect(d.next).toBeNull();
    }
    const p1 = await q<E>("ceo", "export.rows", { kind: "quotes", offset: 2 });
    const all = await q<E>("ceo", "export.rows", { kind: "quotes" });
    expect(p1.rows.map((r) => r.id)).toEqual(all.rows.slice(2).map((r) => r.id));
  });
  it("권한: 생산은 청구·입금·정산 불가, 영업은 정산 불가, 거래처는 모두 불가 · 생산의 견적 목록에는 금액이 없다", async () => {
    for (const kind of ["invoices", "payments", "closeouts"]) await expect(q("production", "export.rows", { kind }), kind).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(q("office", "export.rows", { kind: "closeouts" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const name of ["export.rows", "evidence.export", "rfq.page"]) await expect(q("custA", name, name === "export.rows" ? { kind: "quotes" } : {}), name).rejects.toMatchObject({ code: "FORBIDDEN" });
    const p = await q<E>("production", "export.rows", { kind: "quotes" });
    expect(p.rows.every((r) => r.supply_amount === null && r.margin_grade === null && !("est_margin_rate" in r))).toBe(true);
    const o = await q<E>("office", "export.rows", { kind: "quotes" });
    expect(o.rows.some((r) => "est_margin_rate" in r)).toBe(false);
    const fin = await q<Fin>("production", "finance.overview");
    expect(fin.aging).toBeNull();
    expect([fin.invoices.length, fin.payments.length, fin.unbilled.length]).toEqual([0, 0, 0]);
    expect(fin.shipments.some((s) => "delivery_cost" in s)).toBe(false);
  });
  it("실증 기록: 영업·생산에게는 금액 중심 증거·요청 번호가 없다 · 필터와 건수가 맞는다", async () => {
    const all = await q<E>("ceo", "evidence.export");
    expect(all.total).toBe(await num(`select count(*)::int as n from proof_events`));
    const ov = await q<{ proofs: Row[]; proofTotal: number }>("ceo", "evidence.overview", { limit: 1 });
    expect([ov.proofs.length, ov.proofTotal]).toEqual([1, all.total]);
    const { PRICE_PROOF_TYPES } = await import("@/server/queries/redact");
    for (const who of ["office", "production"]) {
      const d = await q<E>(who, "evidence.export");
      expect(d.rows.some((r) => [...PRICE_PROOF_TYPES].includes(r.event_type as never)), who).toBe(false);
      expect(d.rows.every((r) => r.command_id === null), who).toBe(true);
      expect(d.total).toBe(d.rows.length);
    }
  });
});
