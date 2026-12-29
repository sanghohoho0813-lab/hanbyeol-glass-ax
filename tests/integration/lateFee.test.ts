/** 지체상금: 거래처별 조건 저장·비우기 · 대시보드 전체 합계(목록 8건과 별개) · 긴급 미리보기 · 생산·거래처에게 금액 미제공 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import type { FeeChange } from "@/lib/engine/lateFee";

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
const c = async <T>(key: string, name: string, args: unknown) => (await K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `fee-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now: NOW })).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => sys((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;
type Dash = { lateRisk: { id: string; late_days: number; late_fee?: number | null; supply_amount?: number }[]; lateSum: { count: number; fee?: number; feeUnknown?: number }; insights: { title: string }[] };

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  sys = (await import("@/server/context")).asSystem;
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

const form = async (id: string) => {
  const r = (await rows<Record<string, unknown>>(`select * from customers where id = $1`, [id]))[0];
  return { customerId: id, expectedVersion: r.version as number, name: r.name, segment: r.segment, grade: r.grade, status: r.status, paymentTermsDays: r.payment_terms_days, phone: r.phone, region: r.region };
};

describe("지체상금", () => {
  it("거래처별 조건: 넣고, 비우면 다시 '모름'(null), 범위를 벗어나면 거절", async () => {
    const id = ids.members.custD.customerId!;
    await c("office", "customer.update", { ...(await form(id)), lateFeePct: 0.15 });
    expect((await rows<{ late_fee_pct: number }>(`select late_fee_pct from customers where id = $1`, [id]))[0].late_fee_pct).toBe(0.15);
    await c("office", "customer.update", { ...(await form(id)) });
    expect((await rows<{ late_fee_pct: number | null }>(`select late_fee_pct from customers where id = $1`, [id]))[0].late_fee_pct).toBeNull();
    await expect(form(id).then((f) => c("office", "customer.update", { ...f, lateFeePct: 12 }))).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("대시보드: 건수·합계는 목록 8건이 아니라 늦는 주문 전체, 조건 미입력은 합계에서 빼고 건수로", async () => {
    // 진행 중 주문을 복제해 늦는 주문 12건을 만든다 (조건 있음 5 · 모름 7)
    const src = (await rows<{ id: string }>(`select id from orders where status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION') limit 1`))[0];
    const cols = (await rows<{ column_name: string }>(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'orders' and is_generated = 'NEVER'`)).map((x) => x.column_name);
    await sys((tx) => tx.query(`update orders set promised_date = null where status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION')`));
    for (let i = 0; i < 12; i++) {
      const set: Record<string, string> = { id: `'ord_late${i}'`, case_no: `'HB-LATE-${i}'`, quote_id: `'quo_late${i}'`, rfq_id: `'rfq_late${i}'`, customer_id: `'${ids.members[i < 5 ? "custB" : "custC"].customerId}'`, status: `'CONFIRMED'`, supply_amount: "1000000", promised_date: `'2026-11-27'`, planned_ship_date: "null" };
      await sys(async (tx) => {
        await tx.query(`insert into rfqs (id, company_id, case_no, customer_id, channel, status) select 'rfq_late${i}', company_id, 'HB-LATE-${i}', ${set.customer_id}, channel, 'CONVERTED' from rfqs limit 1`);
        await tx.query(`insert into quotes (id, company_id, rfq_id, case_no, customer_id, revision, status) select 'quo_late${i}', company_id, 'rfq_late${i}', 'HB-LATE-${i}', ${set.customer_id}, 1, 'ACCEPTED' from quotes limit 1`);
        await tx.query(`insert into orders (${cols.join(",")}) select ${cols.map((x) => set[x] ?? x).join(",")} from orders where id = $1`, [src.id]);
      });
    }
    const d = await q<Dash>("office", "ax.dashboard");
    expect(d.lateRisk).toHaveLength(8);
    // 만들 것이 없는 주문(품목 줄 없음) → 오늘(11/30) 출하 가능 = 약속일 +3일: 1,000,000 × 0.1% × 3일 = 3,000원 × 5건
    expect(d.lateSum).toEqual({ count: 12, fee: 15_000, feeUnknown: 7 });
    expect(d.insights.some((x) => x.title === "납기 지연 위험 12건")).toBe(true);
    const ai = await q<{ risks: string[] }>("office", "ai.run", { actionId: "AX_TODAY_BRIEFING" });
    expect(ai.risks.join()).toContain("납기 지연 위험 12건");
    // 생산 담당: 늦은 날수만, 금액은 없음
    const p = await q<Dash>("production", "ax.dashboard");
    expect(p.lateSum).toEqual({ count: 12 });
    for (const r of p.lateRisk) expect(Object.keys(r)).not.toEqual(expect.arrayContaining(["late_fee"]));
    expect(JSON.stringify(p.lateRisk)).not.toContain("supply_amount");
    expect(JSON.stringify(p.lateRisk)).not.toContain("late_fee");
  });

  it("긴급 처리 미리보기: 영업·대표만 금액, 생산은 일정만", async () => {
    const o = (await rows<{ id: string }>(`select o.id from orders o where o.status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION') and exists (select 1 from order_lines l where l.order_id = o.id and l.passed_qty < l.qty) limit 1`))[0];
    const a = await q<{ impacts: unknown[]; fee?: FeeChange }>("office", "schedule.rushPreview", { orderId: o.id });
    expect(a.fee).toMatchObject({ added: expect.any(Number), saved: expect.any(Number), unknown: expect.any(Number) });
    const p = await q<{ impacts: unknown[]; fee?: FeeChange }>("production", "schedule.rushPreview", { orderId: o.id });
    expect(p.fee).toBeUndefined();
  });

  it("거래처는 자기 지체상금률(내부 기록)을 읽을 수 없다", async () => {
    const { withActor } = await import("@/server/context");
    await expect(withActor(actor("custB"), (tx) => tx.query(`select late_fee_pct from customers`))).rejects.toThrow(/permission denied/);
    for (const n of ["portal.home", "portal.account"]) expect(JSON.stringify(await q("custB", n))).not.toMatch(/late_?fee/i);
  });
});
