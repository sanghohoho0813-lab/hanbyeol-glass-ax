import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

// 실제 Postgres로 돌릴 때: TEST_DATABASE_URL=postgres://... (테스트 파일마다 빈 DB)
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let sys: typeof import("@/server/context").asSystem;
const NOW = new Date("2026-11-30T11:00:00+09:00");

function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = (key: string, name: string, args: unknown = {}) => K.executeQuery(R.queryByName(name)!, actor(key), args, NOW);
let seq = 0;
const c = (key: string, name: string, args: unknown, idem?: string) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: idem ?? `t-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now: NOW });

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  sys = (await import("@/server/context")).asSystem;
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("모든 내부 조회가 실행된다", () => {
  for (const [role, names] of [
    ["ceo", ["ax.shell", "ax.dashboard", "rfq.list", "prod.board", "inventory.overview", "quality.overview", "finance.overview", "admin.overview", "audit.list", "settings.get", "profit.overview", "customer.list", "evidence.kpis", "evidence.overview", "coach.today", "coach.report", "inquiry.list", "form.options"]],
    ["office", ["ax.dashboard", "rfq.list", "finance.overview", "customer.list", "evidence.overview"]],
    ["production", ["ax.dashboard", "prod.board", "rfq.list", "finance.overview"]],
  ] as const)
    for (const n of names)
      it(`${role}: ${n}`, async () => {
        const r = await q(role, n);
        expect(r).toBeTruthy();
      });
  it("기술 비교시험 (프리셋·무작위·현재 주문)", async () => {
    for (const mode of ["preset", "random", "pending"] as const) {
      const r = (await q("production", "lab.compare", { mode, materialId: "CL8" })) as { empty?: boolean; baseline?: { issues: string[] }; optimized?: { issues: string[]; result: { metrics: { newSheets: number } } } };
      if (r.empty) continue;
      expect(r.baseline!.issues).toEqual([]);
      expect(r.optimized!.issues).toEqual([]);
    }
  });
});

describe("역할별 서버 권한", () => {
  it("거래처는 내부 조회를 실행할 수 없다", async () => {
    for (const n of ["ax.dashboard", "rfq.list", "prod.board", "profit.overview", "customer.list", "evidence.overview", "admin.overview", "lab.compare"]) await expect(q("custA", n)).rejects.toThrow(/권한/);
  });
  it("생산 담당은 판매가·마진을 받지 않는다", async () => {
    const list = (await q("production", "rfq.list")) as { supply_amount: unknown; margin_grade: unknown }[];
    // 판매가·마진 등급은 null, 마진율 키는 아예 없다 (원가가 필요한 값은 대표 응답에만)
    expect(list.every((r) => r.supply_amount === null && r.margin_grade === null && !("est_margin_rate" in r))).toBe(true);
    const rfq = list[0] as unknown as { id: string };
    const d = (await q("production", "rfq.detail", { rfqId: rfq.id })) as { costing: unknown; quoteLines: unknown[] };
    expect(d.costing).toBeNull();
    expect(d.quoteLines).toEqual([]);
    await expect(q("production", "profit.overview")).rejects.toThrow(/권한/);
  });
  it("생산 담당은 견적 승인·청구를 할 수 없다", async () => {
    await expect(c("production", "quote.approve", { quoteId: "quo_xxxxxxxxxxxx", expectedVersion: 1 })).rejects.toThrow(/권한/);
    await expect(c("production", "invoice.issue", { orderId: "ord_xxxxxxxxxxxx", issuedOn: "2026-11-30" })).rejects.toThrow(/권한/);
  });
});

describe("거래처 데이터 격리", () => {
  it("거래처 A의 포털에는 A 사건만", async () => {
    const homeA = (await q("custA", "portal.home")) as { rfqs: { case_no: string }[]; orders: { case_no: string; id: string }[]; quotes: unknown[] };
    const homeB = (await q("custB", "portal.home")) as { orders: { id: string }[]; rfqs: { id: string }[] };
    const aOrders = new Set(homeA.orders.map((o) => o.id));
    expect(homeB.orders.some((o) => aOrders.has(o.id))).toBe(false);
    // B의 주문 id로 A가 조회 → 없음
    await expect(q("custA", "portal.order", { orderId: homeB.orders[0].id })).rejects.toThrow(/찾을 수 없/);
    await expect(q("custA", "portal.rfq", { rfqId: homeB.rfqs[0]?.id ?? "rfq_none000000" })).rejects.toThrow(/찾을 수 없/);
  });
  it("거래처 DTO에 내부 원가 필드가 없다", async () => {
    const home = (await q("custA", "portal.home")) as { orders: { id: string }[] };
    const d = await q("custA", "portal.order", { orderId: home.orders[0].id });
    const text = JSON.stringify(d);
    for (const k of ["est_cost", "estCost", "margin", "floor_price", "priority", "unit_cost", "costing", "quote_costings", "delivery_cost"]) expect(text).not.toContain(k);
  });
  it("거래처가 다른 거래처 견적을 수락하려 하면 거부", async () => {
    const homeB = (await q("custB", "portal.home")) as { quotes: { id: string; version: number }[] };
    const qb = homeB.quotes[0];
    expect(qb).toBeTruthy();
    await expect(c("custA", "quote.accept", { quoteId: qb.id, expectedVersion: qb.version })).rejects.toThrow(/찾을 수 없/);
  });
  it("거래처가 다른 거래처 명의로 견적 요청 → 거부", async () => {
    await expect(c("custA", "rfq.submit", { customerId: ids.members.custB.customerId, clientKey: "testkey-cross-001", lines: [{ kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 500, heightMm: 500, qty: 1, edge: "SEAMED" }] })).rejects.toThrow(/다른 거래처/);
  });
});

describe("중복 저장 방지 · 동시 수정", () => {
  const line = { kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 800, heightMm: 600, qty: 4, edge: "SEAMED" };
  it("같은 멱등키 재전송 → 같은 결과, 1건만 저장", async () => {
    const a = await c("custA", "rfq.submit", { clientKey: "dup-test-0001", lines: [line] }, "idem-dup-1");
    const b = await c("custA", "rfq.submit", { clientKey: "dup-test-0001", lines: [line] }, "idem-dup-1");
    expect(b.replayed).toBe(true);
    expect(b.result).toEqual(a.result);
    const n = await sys((tx) => tx.query<{ n: number }>(`select count(*)::int as n from rfqs where client_key = 'dup-test-0001'`));
    expect(n[0].n).toBe(1);
  });
  it("다른 멱등키지만 같은 요청 키(clientKey) → 기존 요청 반환 (두 번 누름·새로고침 재전송)", async () => {
    const r = await c("custA", "rfq.submit", { clientKey: "dup-test-0001", lines: [line] }, "idem-dup-2");
    expect((r.result as { duplicate: boolean }).duplicate).toBe(true);
  });
  it("같은 멱등키로 다른 내용 → 거부", async () => {
    await expect(c("custA", "rfq.submit", { clientKey: "dup-test-0002", lines: [line] }, "idem-dup-1")).rejects.toThrow(/다른 내용/);
  });
  it("제조 불가 판정 견적은 가격 조정·승인 모두 거부 (우회 불가)", async () => {
    const list = (await q("office", "rfq.list", { status: "IN_REVIEW" })) as { id: string; verdict: string }[];
    const blocked = list.find((x) => x.verdict === "BLOCKED")!;
    const d = (await q("office", "rfq.detail", { rfqId: blocked.id })) as { quotes: { id: string; version: number }[] };
    await expect(c("ceo", "quote.adjust", { quoteId: d.quotes[0].id, expectedVersion: d.quotes[0].version, reason: "강제 조정 시도" })).rejects.toThrow(/제조 불가/);
    await expect(c("ceo", "quote.approve", { quoteId: d.quotes[0].id, expectedVersion: d.quotes[0].version })).rejects.toThrow(/우회 불가/);
  });
  it("두 기기 동시 수정: 같은 버전으로 두 번 수정 → 두 번째는 충돌", async () => {
    const list = (await q("office", "rfq.list", { status: "IN_REVIEW" })) as { id: string; quote_id: string; verdict: string }[];
    const target = list.find((x) => x.verdict !== "BLOCKED")!;
    const d = (await q("office", "rfq.detail", { rfqId: target.id })) as { quotes: { id: string; version: number; status: string }[] };
    const qt = d.quotes[0];
    await c("office", "quote.adjust", { quoteId: qt.id, expectedVersion: qt.version, shipDate: "2026-12-10", reason: "PC에서 수정" });
    await expect(c("ceo", "quote.adjust", { quoteId: qt.id, expectedVersion: qt.version, shipDate: "2026-12-11", reason: "휴대폰에서 수정" })).rejects.toThrow(/먼저 수정/);
  });
});
