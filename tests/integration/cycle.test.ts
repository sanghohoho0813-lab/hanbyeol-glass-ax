import { beforeAll, describe, expect, it } from "vitest";

// 실제 Postgres로 돌릴 때: TEST_DATABASE_URL=postgres://... (테스트 파일마다 빈 DB)
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

describe("데모 시드 = 실제 업무 사이클 전체 실행", () => {
  let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
  let sys: typeof import("@/server/context").asSystem;
  beforeAll(async () => {
    const { seedDemo } = await import("@/server/seed/demo");
    sys = (await import("@/server/context")).asSystem;
    const t0 = Date.now();
    ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
    console.log("seed ms", Date.now() - t0);
  }, 600_000);

  it("주문 상태가 단계별로 분포한다", async () => {
    const rows = await sys((tx) => tx.query<{ status: string; n: number }>(`select status, count(*)::int as n from orders group by status order by status`));
    console.log(rows);
    const by = Object.fromEntries(rows.map((r) => [r.status, r.n]));
    expect(by.CLOSED).toBeGreaterThanOrEqual(8);
    expect(by.CONFIRMED).toBeGreaterThanOrEqual(2);
  });

  it("견적 상태·판정 분포", async () => {
    const rows = await sys((tx) => tx.query<{ status: string; verdict: string; n: number }>(`select q.status, qc.verdict, count(*)::int as n from quotes q join quote_costings qc on qc.quote_id = q.id group by 1,2 order by 1,2`));
    console.log(rows);
    expect(rows.some((r) => r.verdict === "BLOCKED")).toBe(true);
  });

  it("재고 원장 정합성: 보유 ≥ 0, 예약 ≥ 0, 가용 ≥ 0", async () => {
    const rows = await sys((tx) => tx.query<{ sku_id: string; on_hand: number; reserved: number }>(`select sku_id, sum(d_on_hand)::int as on_hand, sum(d_reserved)::int as reserved from inventory_moves group by sku_id`));
    for (const r of rows) {
      expect(r.on_hand).toBeGreaterThanOrEqual(0);
      expect(r.reserved).toBeGreaterThanOrEqual(0);
      expect(r.on_hand - r.reserved).toBeGreaterThanOrEqual(0);
    }
  });

  it("종료 주문마다 예상-실제 원가 정산 + Proof Event", async () => {
    const c = await sys((tx) => tx.query<{ order_id: string; est_cost: number; actual_cost: number }>(`select order_id, est_cost, actual_cost from order_closeouts`));
    console.log(c);
    expect(c.length).toBeGreaterThanOrEqual(8);
    const p = await sys((tx) => tx.query<{ event_type: string; evidence_class: string; status: string; n: number }>(`select event_type, evidence_class, status, count(*)::int as n from proof_events group by 1,2,3 order by 1`));
    console.log(p);
    expect(p.every((x) => x.evidence_class === "DEMO" || x.evidence_class === "CANCELLED")).toBe(true);
  });

  it("잔재는 두 계획에 동시에 예약되지 않는다", async () => {
    const r = await sys((tx) => tx.query<{ n: number }>(`select count(*)::int as n from remnants where status = 'RESERVED' and reserved_plan_id is null`));
    expect(r[0].n).toBe(0);
  });
});
