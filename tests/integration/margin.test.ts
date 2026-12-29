/**
 * 거래처별 실제 마진 — 거래처를 모두 더하면 전체 요약과 같다 · 세 화면(원가·수익성, 거래처 목록·상세, 견적 상세)이 같은 숫자를 쓴다
 * 원판 원가가 빠진 정산은 '실제 마진'에 넣지 않는다 · 대표에게만 보낸다 · 정산이 적거나 원가 설정이 바뀌었으면 이번 견적에 대 보지 않는다
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import type { CustomerMargin, QuoteOutlook } from "@/lib/engine/margin";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
let seq = 0;
const NOW = new Date("2026-11-30T11:00:00+09:00");
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = async <T>(key: string, name: string, args: unknown = {}) => (await K.executeQuery(R.queryByName(name)!, actor(key), args, NOW)) as T;
const c = async <T>(key: string, name: string, args: unknown) => (await K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `margin-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now: NOW })).result as T;
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;

type Profit = { summary: { usable: number; revenue: number; est: number; actual: number }; customers: CustomerMargin[] };
type Rfq = { history: { dataClass: string; past: CustomerMargin | null; outlook: QuoteOutlook } | null; costing: { est_cost: number; floor_price: number } | null; quotes: { supply_amount: number }[] };
const profit = () => q<Profit>("ceo", "profit.overview");
let custId = "";
/** 이 거래처의 새 견적 (원가 설정 v1로 계산) */
let rfqId = "";

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
  custId = (await profit()).customers[0].customerId;
  rfqId = (
    await c<{ rfqId: string }>("office", "rfq.submit", {
      customerId: custId,
      channel: "PHONE",
      clientKey: "margin-test-0001",
      siteName: "마진 이력 확인",
      includeDelivery: true,
      lines: [{ label: "샤워부스", kind: "TEMPERED", plies: [{ materialId: "CL10", process: "TEMPER" }], widthMm: 900, heightMm: 1900, qty: 4, edge: "FLAT_POLISH", holes: [], notches: 0, cutouts: 0, rotationAllowed: true }],
    })
  ).rfqId;
  await c("office", "quote.compute", { rfqId });
}, 600_000);

describe("거래처별 합계", () => {
  it("모두 더하면 원가·수익성 상단 요약과 같다", async () => {
    const d = await profit();
    const sum = (k: "n" | "revenue" | "est" | "actual") => d.customers.reduce((s, x) => s + x[k], 0);
    expect(d.customers.length).toBeGreaterThan(1);
    expect(sum("n")).toBe(d.summary.usable);
    expect(sum("revenue")).toBe(d.summary.revenue);
    expect(sum("est")).toBe(d.summary.est);
    expect(sum("actual")).toBe(d.summary.actual);
    expect(d.customers.map((x) => x.revenue)).toEqual([...d.customers.map((x) => x.revenue)].sort((a, b) => b - a));
    // 원인으로 적는 항목은 전체 차이와 같은 방향이다
    for (const x of d.customers) if (x.top) expect(Math.sign(x.top.diff)).toBe(Math.sign(x.actual - x.est));
  });

  it("거래처 목록·상세·원가·수익성이 같은 숫자다 — 원판 원가가 빠진 정산은 세 곳 모두에서 뺀다", async () => {
    const before = (await profit()).customers.find((x) => x.customerId === custId)!;
    const one = (await sys<{ order_id: string; actual_cost: number; supply_amount: number }>(`select oc.order_id, oc.actual_cost, o.supply_amount from order_closeouts oc join orders o on o.id = oc.order_id where o.customer_id = $1 limit 1`, [custId]))[0];
    const saved = (await sys<{ actual: unknown }>(`select actual from order_closeouts where order_id = $1`, [one.order_id]))[0].actual;
    await sys(`update order_closeouts set actual = jsonb_set(actual, '{missing}', '["재단 계획 기록 없음"]'::jsonb) where order_id = $1`, [one.order_id]);
    try {
      const row = (await profit()).customers.find((x) => x.customerId === custId)!;
      expect(row).toMatchObject({ n: before.n - 1, excluded: before.excluded + 1, revenue: before.revenue - one.supply_amount, actual: before.actual - one.actual_cost });
      const list = (await q<{ id: string; closed_revenue: number; actual_cost: number }[]>("ceo", "customer.list")).find((x) => x.id === custId)!;
      expect(list).toMatchObject({ closed_revenue: row.revenue, actual_cost: row.actual });
      expect((await q<{ settled: CustomerMargin }>("ceo", "customer.detail", { customerId: custId })).settled).toEqual(row);
    } finally {
      await sys(`update order_closeouts set actual = $2::jsonb where order_id = $1`, [one.order_id, JSON.stringify(saved)]);
    }
    expect((await profit()).customers.find((x) => x.customerId === custId)).toEqual(before);
  });
});

describe("견적 상세의 지난 정산", () => {
  it("대표에게만 보낸다 (사무실·생산은 응답에 없음)", async () => {
    expect((await q<Rfq>("ceo", "rfq.detail", { rfqId })).history?.past?.customerId).toBe(custId);
    for (const who of ["office", "production"]) expect((await q<Rfq>(who, "rfq.detail", { rfqId })).history ?? null, who).toBeNull();
    expect((await q<{ settled: unknown }>("office", "customer.detail", { customerId: custId })).settled).toBeNull();
  });

  it("정산 5건 미만이면 이번 견적에 대 보지 않는다", async () => {
    const h = (await q<Rfq>("ceo", "rfq.detail", { rfqId })).history!;
    expect(h.past!.n).toBeLessThan(5);
    expect(h.outlook).toEqual({ state: "SHORT", minN: 5 });
  });

  it("같은 원가 설정의 정산 5건부터 같은 만큼 벌어질 때의 마진을 계산하고, 원가 설정이 바뀌면 멈춘다", async () => {
    // 정산을 7건으로: 다른 거래처의 정산 주문을 이 거래처로 (시험용) · 실제 원가를 모두 예상의 1.2배로
    const others = await sys<{ id: string; customer_id: string }>(`select o.id, o.customer_id from orders o join order_closeouts oc on oc.order_id = o.id where o.customer_id <> $1 order by o.id limit 4`, [custId]);
    const costs = await sys<{ order_id: string; actual_cost: number }>(`select order_id, actual_cost from order_closeouts`);
    await sys(`update orders set customer_id = $1 where id = any($2::text[])`, [custId, others.map((o) => o.id)]);
    await sys(`update order_closeouts oc set actual_cost = round(qc.est_cost * 1.2) from orders o join quote_costings qc on qc.quote_id = o.quote_id where o.id = oc.order_id`);
    try {
      const d = await q<Rfq>("ceo", "rfq.detail", { rfqId });
      const o = d.history!.outlook;
      expect(o.state).toBe("OK");
      if (o.state !== "OK") return;
      expect(o.same).toBe(d.history!.past!.n);
      expect(o.ratio).toBeCloseTo(1.2, 3);
      const price = d.quotes[0].supply_amount;
      expect(o.margin).toBeCloseTo((price - d.costing!.est_cost * 1.2) / price, 3);
      // 최저 마진과 비교한 결과를 함께 준다
      expect(o.floorMargin).toBeCloseTo((d.costing!.floor_price - d.costing!.est_cost) / d.costing!.floor_price, 6);
      expect(o.below).toBe(o.margin < o.floorMargin!);

      // 정책값(목표 마진)만 다른 설정으로 견적했던 정산은 같은 원가로 본다 · 원가 값이 다르면 비교하지 않는다
      const v1 = (await sys<{ id: string; params: Record<string, unknown> }>(`select id, params from cost_params where version_no = 1`))[0];
      const mk = (no: number, patch: Record<string, unknown>) => sys(`insert into cost_params (id, company_id, version_no, params, source, active, note) select 'cost_test_' || $1::text, company_id, $1::int, params || $2::jsonb, source, false, '시험' from cost_params where id = $3`, [no, JSON.stringify(patch), v1.id]);
      await mk(91, { targetMarginRate: 0.33 });
      await mk(92, { overheadRate: 0.31 });
      const setVersion = (no: number) => sys(`update quote_costings set cost_params_version = $2 where quote_id in (select quote_id from orders where customer_id = $1)`, [custId, no]);
      await setVersion(91);
      expect((await q<Rfq>("ceo", "rfq.detail", { rfqId })).history!.outlook.state).toBe("OK");
      await setVersion(92);
      expect((await q<Rfq>("ceo", "rfq.detail", { rfqId })).history!.outlook).toEqual({ state: "COST_CHANGED", same: 0, minN: 5 });
      await setVersion(1);
      await sys(`delete from cost_params where version_no in (91, 92)`);

      // RT9-2: 원판 단가는 원가 설정 버전과 따로 바뀐다 — 단가를 고쳐 다시 계산한 견적에 옛 오차를 또 더하지 않는다
      const prices = await sys<{ id: string; unit_cost: number }>(`select id, unit_cost from sheet_skus`);
      const outlook = async () => (await q<Rfq>("ceo", "rfq.detail", { rfqId })).history!.outlook;
      try {
        await sys(`update sheet_skus set unit_cost = round(unit_cost * 1.4)`);
        await c("office", "quote.compute", { rfqId });
        expect(await outlook()).toEqual({ state: "COST_CHANGED", same: 0, minN: 5 });
      } finally {
        for (const x of prices) await sys(`update sheet_skus set unit_cost = $2 where id = $1`, [x.id, x.unit_cost]);
      }
      await c("office", "quote.compute", { rfqId });
      expect((await outlook()).state).toBe("OK");
      // 대표가 원재료 단가를 직접 넣은 견적도 기준이 다르다
      await c("ceo", "quote.compute", { rfqId, rawPricePerM2: { CL10: 60_000 } });
      expect((await outlook()).state).toBe("COST_CHANGED");
      await sys(`update rfqs set raw_price = '{}'::jsonb where id = $1`, [rfqId]);
      await c("office", "quote.compute", { rfqId });

      // RT9-1: 정산이 끝난 견적을 열면 그 정산은 '지난 정산'이 아니고, 짐작 대신 실제 마진을 말한다
      const own = (await sys<{ rfq_id: string; supply_amount: number; actual_cost: number }>(`select o.rfq_id, o.supply_amount, oc.actual_cost from orders o join order_closeouts oc on oc.order_id = o.id join rfqs r on r.id = o.rfq_id where r.customer_id = $1 order by o.id limit 1`, [custId]))[0];
      const all = (await profit()).customers.find((x) => x.customerId === custId)!;
      const mine = (await q<Rfq>("ceo", "rfq.detail", { rfqId: own.rfq_id })).history!;
      expect(mine.past).toMatchObject({ n: all.n - 1, revenue: all.revenue - own.supply_amount });
      expect(mine.outlook).toEqual({ state: "SETTLED", margin: (own.supply_amount - own.actual_cost) / own.supply_amount });
    } finally {
      for (const x of others) await sys(`update orders set customer_id = $2 where id = $1`, [x.id, x.customer_id]);
      for (const x of costs) await sys(`update order_closeouts set actual_cost = $2 where order_id = $1`, [x.order_id, x.actual_cost]);
    }
  });
});
