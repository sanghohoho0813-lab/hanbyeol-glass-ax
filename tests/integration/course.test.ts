/** 시연 코스: 실제 명령으로 요청 → 정산까지 (각 단계는 그 일을 하는 역할 권한으로) · 같은 사건번호 · 재실행 안전 */
import { beforeAll, describe, expect, it } from "vitest";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let D: typeof import("@/server/demoCourse");
let C: typeof import("@/server/context");
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  D = await import("@/server/demoCourse");
  C = await import("@/server/context");
  await seedDemo(new Date());
}, 600_000);

describe("시연 코스", () => {
  it("10단계를 끝까지 — 제조 불가 없이 수주 → 생산 → 검사 → 출하 → 인수 → 원가 정산", async () => {
    let ctx: import("@/server/demoCourse").CourseCtx = {};
    const t0 = Date.now();
    for (const step of D.COURSE_STEPS) ctx = await D.runCourseStep(step, ctx);
    const ms = Date.now() - t0;
    expect(ctx.caseNo).toMatch(/^HB-\d{4}-\d{4}$/);
    const verdict = (await sys<{ verdict: string }>(`select verdict from quote_costings where quote_id = $1`, [ctx.quoteId]))[0].verdict;
    expect(verdict).not.toBe("BLOCKED");
    const o = (await sys<{ status: string; case_no: string }>(`select status, case_no from orders where id = $1`, [ctx.orderId]))[0];
    expect(o).toEqual({ status: "CLOSED", case_no: ctx.caseNo });
    expect((await sys(`select 1 from order_closeouts where order_id = $1`, [ctx.orderId])).length).toBe(1);
    // 로이+투명 접합 줄도 정확히 주문 수량만큼
    const lines = await sys<{ qty: number; passed_qty: number; shipped_qty: number }>(`select qty, passed_qty, shipped_qty from order_lines where order_id = $1`, [ctx.orderId]);
    for (const l of lines) expect([l.passed_qty, l.shipped_qty]).toEqual([l.qty, l.qty]);
    // 같은 사건번호로 이어진 이벤트: 요청 → 접수 배정 → 견적 → 발주 → 계획 → 검사 → 출하 → 인수 → 종료
    const types = (await sys<{ type: string }>(`select type from domain_events where case_no = $1 order by seq`, [ctx.caseNo])).map((r) => r.type);
    for (const t of ["RFQ_SUBMITTED", "REQUEST_ROUTED", "QUOTE_COMPUTED", "QUOTE_SENT", "ORDER_CONFIRMED", "INSPECTION_RECORDED", "SHIPMENT_DISPATCHED", "ORDER_CLOSED"]) expect(types, t).toContain(t);
    // 실행자: 거래처 요청·인수, 영업 승인, 생산 실적 — 역할별 권한으로 실제 실행
    const roles = await sys<{ type: string; actor_role: string }>(`select type, actor_role from domain_events where case_no = $1 and type in ('RFQ_SUBMITTED','QUOTE_SENT','INSPECTION_RECORDED','SHIPMENT_DELIVERED')`, [ctx.caseNo]);
    const by = Object.fromEntries(roles.map((r) => [r.type, r.actor_role]));
    expect(by).toMatchObject({ RFQ_SUBMITTED: "customer", QUOTE_SENT: "office", INSPECTION_RECORDED: "production" });
    console.log("course server time ms", ms);
  }, 300_000);
  it("앞 단계 없이 실행하거나 이상한 값이면 거부 · 같은 단계 재실행은 안전", async () => {
    await expect(D.runCourseStep("approve", {})).rejects.toThrow(/앞 단계/);
    await expect(D.runCourseStep("approve", { rfqId: "rfq_bad id'" })).rejects.toThrow(/올바르지/);
    let ctx = await D.runCourseStep("request", {});
    ctx = await D.runCourseStep("approve", ctx);
    const again = await D.runCourseStep("approve", ctx);
    expect(again.quoteId).toBe(ctx.quoteId);
    ctx = await D.runCourseStep("order", ctx);
    const o2 = await D.runCourseStep("order", ctx);
    expect(o2.orderId).toBe(ctx.orderId);
  }, 300_000);
});
