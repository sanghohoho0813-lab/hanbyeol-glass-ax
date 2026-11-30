/**
 * 독립 검토(악마의 변호인 3명: 보안 · 데이터 정합성 · 정직성)가 재현한 결함의 재발 방지 시험
 * 각 시험 이름 앞의 기호는 QA_REPORT.md의 검토 표 번호와 같다.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
let CM: typeof import("@/server/domain/common");
const NOW = new Date("2026-11-30T15:00:00+09:00");
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
let seq = 0;
const c = <T = unknown>(key: string, name: string, args: unknown, now: Date = NOW, idemKey?: string) =>
  K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: idemKey ?? `rt-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now }).then((r) => r.result as T);
const q = <T = unknown>(key: string, name: string, args: unknown = {}, now: Date = NOW) => K.executeQuery(R.queryByName(name)!, actor(key), args, now) as Promise<T>;
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));
const ver = async (t: string, id: string) => (await sys<{ version: number }>(`select version from ${t} where id = $1`, [id]))[0].version;

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  CM = await import("@/server/domain/common");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

const TEMPERED = { kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 600, heightMm: 900, qty: 6, edge: "FLAT_POLISH", label: "rt" };

async function newOrder(tag: string, lines: unknown[]): Promise<string> {
  const r = await c<{ rfqId: string }>("custA", "rfq.submit", { clientKey: `rt-${tag}-${Date.now()}-${seq}`, siteName: `rt ${tag}`, lines });
  await c("office", "quote.compute", { rfqId: r.rfqId });
  const qq = (await sys<{ id: string; version: number }>(`select id, version from quotes where rfq_id = $1 order by revision desc limit 1`, [r.rfqId]))[0];
  await c("ceo", "quote.approve", { quoteId: qq.id, expectedVersion: qq.version, send: true });
  await c("custA", "quote.accept", { quoteId: qq.id, expectedVersion: await ver("quotes", qq.id) });
  return (await c<{ orderId: string }>("custA", "order.confirm", { quoteId: qq.id })).orderId;
}
const lines = (orderId: string) => sys<import("@/server/domain/common").OrderLineRow>(`select * from order_lines where order_id = $1 order by line_no`, [orderId]);
const results = (orderId: string) => sys<{ stage: string; lines: { orderLineId: string; good: number; defect: number; materialId?: string | null; plies?: boolean }[] }>(`select stage, lines from production_results where order_id = $1 and status = 'ACTIVE'`, [orderId]);
async function produceAll(orderId: string) {
  const r = await c<{ plans: { planId: string }[] }>("production", "plan.build", { orderIds: [orderId] });
  for (const p of r.plans) {
    await c("production", "plan.release", { planId: p.planId, expectedVersion: await ver("cut_plans", p.planId) });
    await c("production", "plan.cutDone", { planId: p.planId, expectedVersion: await ver("cut_plans", p.planId) });
    for (const l of await sys<{ id: string; version: number }>(`select id, version from furnace_loads where cut_plan_id = $1 and status = 'PLANNED' order by load_no`, [p.planId])) await c("production", "load.done", { loadId: l.id, expectedVersion: l.version });
  }
  const ls = await lines(orderId);
  const res = await results(orderId);
  const lam = ls.map((l) => ({ l, qq: CM.lineQtyOf(l, res, []) })).filter((x) => x.qq.laminated && x.qq.lamCap > 0);
  if (lam.length) await c("production", "result.record", { orderId, stage: "LAMINATE", lines: lam.map((x) => ({ orderLineId: x.l.id, good: x.qq.lamCap, defect: 0 })) });
}
async function inspectAll(orderId: string) {
  const ls = await sys<{ id: string; progress: { inspectable?: number } }>(`select id, progress from order_lines where order_id = $1`, [orderId]);
  const x = ls.filter((l) => (l.progress?.inspectable ?? 0) > 0).map((l) => ({ orderLineId: l.id, passed: l.progress.inspectable!, failed: 0 }));
  if (x.length) await c("production", "inspection.record", { orderId, lines: x });
}
async function shipDeliver(orderId: string, deliveryCost: number | undefined = 50000) {
  const ls = await lines(orderId);
  const x = ls.filter((l) => l.passed_qty > l.shipped_qty).map((l) => ({ orderLineId: l.id, qty: l.passed_qty - l.shipped_qty }));
  const sh = await c<{ shipmentId: string }>("office", "shipment.create", { orderId, plannedDate: "2026-11-30", lines: x });
  await c("office", "shipment.dispatch", { shipmentId: sh.shipmentId, expectedVersion: await ver("shipments", sh.shipmentId), ...(deliveryCost === undefined ? {} : { deliveryCost }) });
  await c("office", "shipment.deliver", { shipmentId: sh.shipmentId, expectedVersion: await ver("shipments", sh.shipmentId) });
  return sh.shipmentId;
}
type Closeout = { actual: { material: number; processing: number; rework: number; delivery: number; total: number; missing: string[]; remakeIncluded?: number } };
const closeout = async (orderId: string) => (await sys<Closeout>(`select actual from order_closeouts where order_id = $1`, [orderId]))[0];
async function mission(kind: string, targetType: string, targetId: string, caseNo: string | null, verify: string, extra: { day?: string; status?: string; verifiedAt?: string } = {}) {
  const id = `msn_rt${++seq}${Math.random().toString(36).slice(2, 8)}`;
  await sys(
    `insert into coach_missions (id, company_id, member_id, day, kind, target_type, target_id, case_no, title, reason, expected_effect, route, verify_event, status, data_class, shown_at, verified_at, result_status) values ($1,$2,$3,$4,$5,$6,$7,$8,'t','t','t','/ax',$9,$10,'DEMO',$11,$12,$13)`,
    [id, ids.companyId, ids.members.office.id, extra.day ?? "2026-11-30", kind, targetType, targetId, caseNo, verify, extra.status ?? "SHOWN", `${extra.day ?? "2026-11-30"}T10:00:00+09:00`, extra.verifiedAt ?? null, extra.status === "VERIFIED" ? "PENDING" : null],
  );
  return id;
}
const mrow = async (id: string) => (await sys<{ status: string; result_status: string | null; result_note: string }>(`select status, result_status, result_note from coach_missions where id = $1`, [id]))[0];

describe("데이터 정합성 (P0)", () => {
  it("D1 수기 재단 + 계획 재단 완료로 같은 판을 두 번 셀 수 없다 · 재제작 계획은 가능", async () => {
    const orderId = await newOrder("d1", [TEMPERED]);
    const r = await c<{ plans: { planId: string }[] }>("production", "plan.build", { orderIds: [orderId] });
    const p = r.plans[0].planId;
    await c("production", "plan.release", { planId: p, expectedVersion: await ver("cut_plans", p) });
    const [l] = await lines(orderId);
    // 열린 계획에 6장이 잡혀 있으므로 수기 재단은 0장까지
    await expect(c("production", "result.record", { orderId, stage: "CUT", lines: [{ orderLineId: l.id, good: 6, defect: 0 }] })).rejects.toMatchObject({ code: "VALIDATION" });
    await c("production", "plan.cutDone", { planId: p, expectedVersion: await ver("cut_plans", p) });
    expect((await lines(orderId))[0].cut_qty).toBe(6);
    // 재단이 끝난 뒤 수기 재단을 더 넣어도 필요 수량을 넘을 수 없다
    await expect(c("production", "result.record", { orderId, stage: "CUT", lines: [{ orderLineId: l.id, good: 1, defect: 0 }] })).rejects.toMatchObject({ code: "VALIDATION" });
    for (const ld of await sys<{ id: string; version: number }>(`select id, version from furnace_loads where cut_plan_id = $1 and status = 'PLANNED'`, [p])) await c("production", "load.done", { loadId: ld.id, expectedVersion: ld.version });
    await c("production", "inspection.record", { orderId, lines: [{ orderLineId: l.id, passed: 4, failed: 2, defects: [{ type: "BREAKAGE", cause: "TEMPERING", qty: 2 }] }] });
    const remake = await c<{ plans: { planId: string }[] }>("production", "plan.build", { orderIds: [orderId] });
    expect(remake.plans.length).toBeGreaterThan(0);
  });

  it("D11 합격 누계는 주문 수량을 넘을 수 없다 (정정 뒤 재제작분 검사)", async () => {
    const orderId = await newOrder("d11", [TEMPERED]);
    await produceAll(orderId);
    const [l] = await lines(orderId);
    const ins = await c<{ inspectionId: string }>("production", "inspection.record", { orderId, lines: [{ orderLineId: l.id, passed: 4, failed: 2, defects: [{ type: "BREAKAGE", cause: "TEMPERING", qty: 2 }] }] });
    await produceAll(orderId); // 재제작 2장
    await c("production", "inspection.correct", { inspectionId: ins.inspectionId, lines: [{ orderLineId: l.id, passed: 6, failed: 0 }], reason: "오판정 정정" });
    await expect(c("production", "inspection.record", { orderId, lines: [{ orderLineId: l.id, passed: 2, failed: 0 }] })).rejects.toMatchObject({ code: "STATE" });
    const [l2] = await lines(orderId);
    expect(l2.passed_qty).toBeLessThanOrEqual(l2.qty);
  });

  it("D2 로이+투명(재질이 다른) 접합 유리의 가공비가 같은 재질 접합과 같다", async () => {
    const base = { kind: "LAMINATED", interlayer: "PVB_076", widthMm: 800, heightMm: 1000, qty: 4, edge: "FLAT_POLISH" };
    const same = await newOrder("d2s", [{ ...base, label: "same", plies: [{ materialId: "CL6", process: "TEMPER" }, { materialId: "CL6", process: "TEMPER" }] }]);
    const mixed = await newOrder("d2m", [{ ...base, label: "mixed", plies: [{ materialId: "LE6", process: "TEMPER" }, { materialId: "CL6", process: "TEMPER" }] }]);
    for (const o of [same, mixed]) {
      await produceAll(o);
      await inspectAll(o);
      await shipDeliver(o);
    }
    const a = await closeout(same);
    const b = await closeout(mixed);
    expect(Math.abs(a.actual.processing - b.actual.processing)).toBeLessThan(1);
  });

  it("D3·D10 재제작은 원판·가공에만 한 번 · 유형만 고친 검사 정정은 재작업을 다시 만들지 않는다", async () => {
    const clean = await newOrder("d3a", [TEMPERED]);
    const remade = await newOrder("d3b", [TEMPERED]);
    await produceAll(clean);
    await inspectAll(clean);
    await shipDeliver(clean);
    await produceAll(remade);
    const [l] = await lines(remade);
    const ins = await c<{ inspectionId: string }>("production", "inspection.record", { orderId: remade, lines: [{ orderLineId: l.id, passed: 4, failed: 2, defects: [{ type: "BREAKAGE", cause: "TEMPERING", qty: 2 }] }] });
    await produceAll(remade);
    await inspectAll(remade);
    const rw = (await sys<{ id: string; version: number; est_cost: number }>(`select id, version, est_cost from rework_orders where order_id = $1 and status = 'OPEN'`, [remade]))[0];
    expect(rw.est_cost).toBeGreaterThan(0);
    await c("production", "rework.update", { reworkId: rw.id, expectedVersion: rw.version, status: "DONE" });
    await shipDeliver(remade);
    const co = await closeout(remade);
    expect(co.actual.rework).toBe(0);
    expect(co.actual.remakeIncluded).toBe(rw.est_cost);
    expect(co.actual.material).toBeGreaterThan((await closeout(clean)).actual.material);
    // 종료된 주문의 유형만 정정 → 새 재작업 없음
    await c("production", "inspection.correct", { inspectionId: ins.inspectionId, lines: [{ orderLineId: l.id, passed: 4, failed: 2, defects: [{ type: "SCRATCH", cause: "HANDLING", qty: 2 }] }], reason: "불량 유형 정정" });
    expect((await sys(`select 1 from rework_orders where order_id = $1 and status in ('OPEN','IN_PROGRESS')`, [remade])).length).toBe(0);
  });

  it("D4 잔재로만 자른 계획도 원판 원가가 0원이 되지 않는다 (만든 쪽 공제와 같은 기준)", async () => {
    // 잔재를 확실히 쓰게: 큰 잔재 하나를 가진 계획에서 나온 것으로 등록
    const src = (await sys<{ id: string }>(`select id from cut_plans where status = 'CUT' and material_id = 'CL8' and exists (select 1 from inventory_moves m where m.ref_id = cut_plans.id and m.kind = 'CONSUME') limit 1`))[0];
    expect(src, "원판을 소비한 CL8 재단 계획(데모)").toBeTruthy();
    await sys(`update remnants set status = 'SCRAPPED' where material_id = 'CL8' and status = 'AVAILABLE'`);
    await sys(`insert into remnants (id, company_id, material_id, width_mm, height_mm, status, source_plan_id, location, data_class, created_at, updated_at) values ('rem_rt_d4_big', $1, 'CL8', 2400, 2000, 'AVAILABLE', $2, '시험', 'DEMO', now(), now())`, [ids.companyId, src.id]);
    const orderId = await newOrder("d4", [{ ...TEMPERED, qty: 2, widthMm: 500, heightMm: 700 }]);
    await produceAll(orderId);
    await inspectAll(orderId);
    await shipDeliver(orderId);
    const used = await sys(`select 1 from remnants where id = 'rem_rt_d4_big' and status = 'CONSUMED'`);
    expect(used.length, "큰 잔재를 실제로 썼는가").toBe(1);
    const sheets = await sys(`select 1 from inventory_moves m join cut_plans p on p.id = m.ref_id join cut_plan_items i on i.cut_plan_id = p.id join order_lines ol on ol.id = i.order_line_id where ol.order_id = $1 and m.kind = 'CONSUME'`, [orderId]);
    expect(sheets.length, "원판 없이 잔재만으로 자른 계획").toBe(0);
    const co = await closeout(orderId);
    expect(co.actual.material).toBeGreaterThan(0);
  });

  it("D18 운송비가 빠진 출하만 추정한다 (기록된 출하 무게까지 더하지 않음)", async () => {
    const orderId = await newOrder("d18", [TEMPERED]);
    await produceAll(orderId);
    await inspectAll(orderId);
    const [l] = await lines(orderId);
    const s1 = await c<{ shipmentId: string }>("office", "shipment.create", { orderId, plannedDate: "2026-11-30", lines: [{ orderLineId: l.id, qty: 3 }] });
    await c("office", "shipment.dispatch", { shipmentId: s1.shipmentId, expectedVersion: await ver("shipments", s1.shipmentId), deliveryCost: 50000 });
    const s2 = await c<{ shipmentId: string }>("office", "shipment.create", { orderId, plannedDate: "2026-11-30", lines: [{ orderLineId: l.id, qty: 3 }] });
    await c("office", "shipment.dispatch", { shipmentId: s2.shipmentId, expectedVersion: await ver("shipments", s2.shipmentId) });
    await c("office", "shipment.deliver", { shipmentId: s1.shipmentId, expectedVersion: await ver("shipments", s1.shipmentId) });
    await c("office", "shipment.deliver", { shipmentId: s2.shipmentId, expectedVersion: await ver("shipments", s2.shipmentId) });
    const co = await closeout(orderId);
    const cp = (await sys<{ params: { deliveryBase: number; deliveryPerKg: number } }>(`select params from cost_params where active`))[0].params;
    const kg3 = 0.6 * 0.9 * 3 * 8 * 2.5; // 3장 · 8mm · 유리 2.5kg/㎡·mm
    expect(co.actual.delivery).toBeCloseTo(50000 + cp.deliveryBase + cp.deliveryPerKg * kg3, -1);
  });
});

describe("AX 코치 · 실증 (P1)", () => {
  it("D5 같은 대상의 추천이 여러 날 남아 있어도 한 번의 처리로는 최신 1건만 실행", async () => {
    const rr = await c<{ rfqId: string; caseNo: string }>("custA", "rfq.submit", { clientKey: `rt-d5-${Date.now()}`, siteName: "d5", lines: [{ ...TEMPERED, qty: 2 }] });
    await c("office", "quote.compute", { rfqId: rr.rfqId });
    const a = await mission("QUOTE_PENDING", "rfq", rr.rfqId, rr.caseNo, "QUOTE_SENT", { day: "2026-11-29" });
    const b = await mission("QUOTE_PENDING", "rfq", rr.rfqId, rr.caseNo, "QUOTE_SENT", { day: "2026-11-30" });
    const qq = (await sys<{ id: string; version: number }>(`select id, version from quotes where rfq_id = $1 order by revision desc limit 1`, [rr.rfqId]))[0];
    await c("office", "quote.approve", { quoteId: qq.id, expectedVersion: qq.version, send: true });
    expect((await mrow(b)).status).toBe("VERIFIED");
    expect((await mrow(a)).status).toBe("EXPIRED");
  });

  it("D6 청구 누락 추천은 청구서 발행으로 실행 · 같은 사건 입금으로 결과 성공", async () => {
    const orderId = await newOrder("d6", [TEMPERED]);
    await produceAll(orderId);
    await inspectAll(orderId);
    const shp = await shipDeliver(orderId);
    const caseNo = (await sys<{ case_no: string }>(`select case_no from orders where id = $1`, [orderId]))[0].case_no;
    const m = await mission("INVOICE_MISSING", "order", orderId, caseNo, "INVOICE_ISSUED");
    const inv = await c<{ invoiceId: string; total: number }>("office", "invoice.issue", { orderId, shipmentId: shp, issuedOn: "2026-11-30" });
    expect((await mrow(m)).status).toBe("VERIFIED");
    await c("office", "payment.record", { invoiceId: inv.invoiceId, amount: inv.total, paidOn: "2026-11-30" });
    expect((await mrow(m)).result_status).toBe("SUCCESS");
  });

  it("D7 미수 확인 추천은 다른 사건 청구의 입금으로 성공 처리되지 않는다 · 다른 사건 연락으로 실행되지 않는다", async () => {
    const A = await newOrder("d7a", [TEMPERED]);
    const B = await newOrder("d7b", [TEMPERED]);
    const invs: { invoiceId: string; total: number }[] = [];
    for (const o of [A, B]) {
      await produceAll(o);
      await inspectAll(o);
      const s = await shipDeliver(o);
      invs.push(await c<{ invoiceId: string; total: number }>("office", "invoice.issue", { orderId: o, shipmentId: s, issuedOn: "2026-11-30" }));
    }
    const caseA = (await sys<{ case_no: string; customer_id: string }>(`select case_no, customer_id from orders where id = $1`, [A]))[0];
    const caseB = (await sys<{ case_no: string }>(`select case_no from orders where id = $1`, [B]))[0].case_no;
    const m = await mission("OVERDUE", "customer", caseA.customer_id, caseA.case_no, "PAYMENT_RECORDED|CRM_ACTIVITY_LOGGED", { status: "VERIFIED", verifiedAt: "2026-11-30T05:00:00Z" });
    await c("office", "payment.record", { invoiceId: invs[1].invoiceId, amount: 1000, paidOn: "2026-11-30" });
    expect((await mrow(m)).result_status).toBe("PENDING");
    const f = await mission("QUOTE_FOLLOWUP", "customer", caseA.customer_id, caseA.case_no, "CRM_ACTIVITY_LOGGED");
    await c("office", "crm.log", { customerId: caseA.customer_id, kind: "CALL", summary: "다른 사건 통화", caseNo: caseB, done: true });
    expect((await mrow(f)).status).toBe("SHOWN");
    await c("office", "crm.log", { customerId: caseA.customer_id, kind: "CALL", summary: "할 일만 등록", caseNo: caseA.case_no, done: false });
    expect((await mrow(f)).status).toBe("SHOWN");
  });

  it("D15 대표가 승인만 해도(발송 전) 하한가 미만 승인 추천이 실행된다", async () => {
    const rr = await c<{ rfqId: string; caseNo: string }>("custA", "rfq.submit", { clientKey: `rt-d15-${Date.now()}`, siteName: "d15", lines: [{ ...TEMPERED, qty: 2 }] });
    await c("office", "quote.compute", { rfqId: rr.rfqId });
    const id = `msn_rt${++seq}ceo`;
    await sys(`insert into coach_missions (id, company_id, member_id, day, kind, target_type, target_id, case_no, title, reason, expected_effect, route, verify_event, status, data_class) values ($1,$2,$3,'2026-11-30','APPROVE_BELOW_FLOOR','rfq',$4,$5,'t','t','t','/ax','QUOTE_APPROVED|QUOTE_SENT','SHOWN','DEMO')`, [id, ids.companyId, ids.members.ceo.id, rr.rfqId, rr.caseNo]);
    const qq = (await sys<{ id: string; version: number }>(`select id, version from quotes where rfq_id = $1 order by revision desc limit 1`, [rr.rfqId]))[0];
    await c("ceo", "quote.approve", { quoteId: qq.id, expectedVersion: qq.version, send: false });
    expect((await mrow(id)).status).toBe("VERIFIED");
  });

  it("D12 취소된 생산계획의 배치 증거는 닫힌다", async () => {
    const F = await newOrder("d12", [TEMPERED]);
    const r = await c<{ plans: { planId: string; planNo: string }[] }>("production", "plan.build", { orderIds: [F] });
    const planNo = (await sys<{ plan_no: string }>(`select plan_no from cut_plans where id = $1`, [r.plans[0].planId]))[0].plan_no;
    await c("production", "plan.cancel", { planId: r.plans[0].planId, expectedVersion: await ver("cut_plans", r.plans[0].planId), reason: "계획 변경" });
    const pp = await sys<{ status: string; outcome: string }>(`select status, outcome from proof_events where case_no = $1 and event_type = 'NESTING_PLAN'`, [planNo]);
    expect(pp.length).toBe(1);
    expect(pp[0]).toMatchObject({ status: "CANCELLED", outcome: "CANCELLED" });
  });

  it("S4 같은 업무 이벤트를 두 번 처리하지 않는다 (행 단위 처리 기록)", async () => {
    const before = (await sys<{ n: number }>(`select count(*)::int as n from proof_events`))[0].n;
    await c("office", "evidence.sync", {});
    await c("office", "evidence.sync", {});
    expect((await sys<{ n: number }>(`select count(*)::int as n from proof_events`))[0].n).toBe(before);
    const unprocessed = (await sys<{ n: number }>(`select count(*)::int as n from domain_events e where not exists (select 1 from evidence_processed p where p.company_id = e.company_id and p.seq = e.seq)`))[0].n;
    expect(unprocessed).toBe(0);
  });
});

describe("권한 · 보안", () => {
  it("S2 영업·생산 DB 역할은 요청 번호 기록(대표 명령의 원가 결과 포함)을 읽지도 고치지도 못한다", async () => {
    for (const k of ["office", "production"]) {
      await expect(C.withActor(actor(k), (tx) => tx.query(`select response from command_log limit 1`))).rejects.toThrow(/permission|권한/i);
      await expect(C.withActor(actor(k), (tx) => tx.query(`update command_log set response = '{}'::jsonb`))).rejects.toThrow(/permission|권한/i);
    }
    await expect(C.withActor(actor("custA"), (tx) => tx.query(`select response from command_log limit 1`))).rejects.toThrow(/permission|권한/i);
  });

  it("S3 다른 사람의 요청 번호로 보내면 저장된 응답을 돌려주지 않는다", async () => {
    const rfq = (await sys<{ id: string }>(`select id from rfqs where status in ('SUBMITTED','IN_REVIEW') limit 1`))[0];
    const key = `rt-s3-shared-key-${Date.now()}`;
    await c("ceo", "evidence.sync", {}, NOW, key);
    await expect(c("office", "evidence.sync", {}, NOW, key)).rejects.toMatchObject({ code: "IDEMPOTENCY_MISMATCH" });
    void rfq;
    // 영업·생산에게 가는 증거에는 요청 번호가 없다
    const ev = await q<{ proofs: { command_id: string | null }[] }>("office", "evidence.overview");
    expect(ev.proofs.every((p) => p.command_id === null)).toBe(true);
  });

  it("S6 거래처 DB 역할은 회사 설정(파일럿 조건·접수 담당 등)을 읽지 못한다", async () => {
    await expect(C.withActor(actor("custA"), (tx) => tx.query(`select settings from companies`))).rejects.toThrow(/permission|권한/i);
  });

  it("S18 앱 역할로는 자기 계정의 역할을 바꿀 수 없다 · 거래처는 청구·입금을 쓸 수 없다", async () => {
    const r = await C.withActor(actor("office"), (tx) => tx.query(`update members set role = 'ceo' where id = $1 returning id`, [ids.members.office.id]));
    expect(r.length).toBe(0);
    await expect(C.withActor(actor("custA"), (tx) => tx.query(`update invoices set total = 1`))).rejects.toThrow(/permission|권한/i);
    await expect(C.withActor(actor("custA"), (tx) => tx.query(`delete from payments`))).rejects.toThrow(/permission|권한/i);
  });

  it("S7 다른 대상 번호로 위장한 첨부는 주문 첨부 목록에 나오지 않는다", async () => {
    const o = (await sys<{ id: string }>(`select id from orders limit 1`))[0];
    await sys(`insert into files (id, company_id, customer_id, owner_type, owner_id, name, mime, size, sha256, data, visibility, internal_only, uploaded_by) values ('fil_rt_spoof', $1, null, 'RFQ', $2, 'spoof.pdf', 'application/pdf', 3, 'x', '\\x255044'::bytea, 'CUSTOMER', false, null)`, [ids.companyId, o.id]);
    const fs = await q<{ files: { id: string }[] }>("office", "file.forOrder", { orderId: o.id });
    expect(Array.isArray(fs.files)).toBe(true);
    expect(fs.files.some((f) => f.id === "fil_rt_spoof")).toBe(false);
    // 같은 파일을 올바른 대상(주문)으로 두면 보인다 — 거르는 조건이 모든 파일을 숨기는 것이 아님을 확인
    await sys(`update files set owner_type = 'ORDER' where id = 'fil_rt_spoof'`);
    expect((await q<{ files: { id: string }[] }>("office", "file.forOrder", { orderId: o.id })).files.some((f) => f.id === "fil_rt_spoof")).toBe(true);
  });

  it("S1 매일 점검이 끝까지 돈다 (만료 · 실증 동기화)", async () => {
    process.env.CRON_SECRET = "rt-cron-secret-123";
    const { GET } = await import("@/app/api/cron/daily/route");
    const { NextRequest } = await import("next/server");
    const res = await GET(new NextRequest("http://localhost/api/cron/daily", { headers: { authorization: "Bearer rt-cron-secret-123" } }));
    const body = (await res.json()) as { ok: boolean; companies: Record<string, { error?: string; expired?: number }> };
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(Object.values(body.companies).every((x) => !x.error)).toBe(true);
  });
});

describe("정직한 지표", () => {
  it("C1 데모 배포에서는 KPI 개선율이 없다 (데모 기준값으로 계산하지 않음) · 이유를 함께 보낸다", async () => {
    for (const name of ["evidence.overview", "ax.dashboard"]) {
      const d = await q<{ kpis?: { delta: number | null; deltaNote?: string }[] }>("ceo", name);
      for (const k of d.kpis ?? []) {
        expect(k.delta, name).toBeNull();
        expect(k.deltaNote, name).toBeTruthy();
      }
    }
  });
  it("C3 데모 기록으로는 실증 준비 항목이 충족되지 않는다", async () => {
    const d = await q<{ readiness: { key: string; ok: boolean }[] }>("ceo", "evidence.overview");
    for (const k of ["CLOSEOUT", "DELIVERY_COST", "INSPECTION", "BASELINE", "SAMPLE", "LIVE_DATA"]) expect(d.readiness.find((r) => r.key === k)?.ok, k).toBe(false);
  });
  it("D17 주문 단위로 청구했으면 그 출하는 미청구로 잡지 않는다", async () => {
    const orderId = await newOrder("d17", [TEMPERED]);
    await produceAll(orderId);
    await inspectAll(orderId);
    await shipDeliver(orderId);
    await c("office", "invoice.issue", { orderId, issuedOn: "2026-11-30" });
    const d = await q<{ checks: { key: string; detail: string }[] }>("ceo", "close.check", { month: "2026-11" });
    const caseNo = (await sys<{ case_no: string }>(`select case_no from orders where id = $1`, [orderId]))[0].case_no;
    expect(d.checks.find((x) => x.key === "UNBILLED")!.detail).not.toContain(caseNo);
  });
});

describe("비교 범위 (C4)", () => {
  it("범위가 나뉘는 KPI는 범위 Baseline만 받는다 · 잘못된 범위는 거부", async () => {
    const base = { periodFrom: "2026-08-01", periodTo: "2026-10-31", value: 10, sampleN: 20, method: "시험 측정", source: "시험" };
    await expect(c("ceo", "kpi.baseline", { ...base, kpiKey: "KPI1_SHEET_COST_PER_M2", scope: "NOPE" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(c("ceo", "kpi.baseline", { ...base, kpiKey: "KPI2_QUOTE_CONVERSION", scope: "PORTAL" })).rejects.toMatchObject({ code: "VALIDATION" });
    await c("ceo", "kpi.baseline", { ...base, kpiKey: "KPI3_QUOTE_LEAD_HOURS", scope: "PORTAL" });
    expect((await sys<{ scope: string }>(`select scope from kpi_baselines where kpi_key = 'KPI3_QUOTE_LEAD_HOURS' order by created_at desc limit 1`))[0].scope).toBe("PORTAL");
  });
});
