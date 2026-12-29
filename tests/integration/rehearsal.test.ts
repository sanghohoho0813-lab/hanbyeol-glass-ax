/**
 * v5.0 Q11 운영 리허설 — 빈 운영(LIVE) DB에서 시작
 * 최초 설정 → 직원 가입(임시 비밀번호 → 변경) → 자료 이관(오류 시 전체 취소 · 중복 건너뜀 · 되돌리기) → 첫날 업무 1사이클
 * → 대표 확인 → 정정·취소 → 월 마감 대사(매출=청구, 미수=청구-입금, 재고=입고-소비) → 백업 → 격리 DB 복원·대조 → 데이터량 증가·응답 시간
 * 테스트 데이터는 가상이며, 운영 DB에 대해 실행하지 않는다 (TEST_DATABASE_URL 또는 메모리 DB).
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "live";

let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
let A: typeof import("@/server/auth");
let companyId = "";
const who: Record<string, Actor> = {};
let seq = 0;
const T = (s: string) => new Date(`${s}+09:00`);
let clock = T("2026-12-01T08:30:00");
const tick = (min = 7) => (clock = new Date(clock.getTime() + min * 60_000));
const c = <X = Record<string, unknown>>(k: string, name: string, args: unknown) => K.executeCommand(R.commandByName(name)!, who[k], args, { idemKey: `rh-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "rehearsal", isDemo: false, now: tick() }).then((r) => r.result as X);
const q = <X = unknown>(k: string, name: string, args: unknown = {}) => K.executeQuery(R.queryByName(name)!, who[k], args, clock) as Promise<X>;
const sys = <X>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<X>(sql, p));
const one = async <X>(sql: string, p: unknown[] = []) => (await sys<X>(sql, p))[0];
const ver = async (t: string, id: string) => (await one<{ version: number }>(`select version from ${t} where id = $1`, [id])).version;
const toActor = (a: Actor): Actor => ({ ...a, mustChangePassword: false });

const CUSTOMER_CSV_BAD = [
  "상호,사업자등록번호,대표 전화,업종,결제조건,담당자,담당자 연락처",
  "㈜가람창호,214-81-11111,043-111-1111,창호,30,김구매,010-1111-0001",
  "누리건설 주식회사,214-81-22222,043-222-2222,건설,45일,이현장,010-2222-0002",
  "다온인테리어,,02-333-3333,인테리어,abc,박실장,010-3333-0003",
  "(주)가람창호,,043-999-0000,창호,30,,",
].join("\r\n");
const CUSTOMER_CSV_FIXED = CUSTOMER_CSV_BAD.replace(",abc,", ",30,");
const STOCK_CSV_BAD = ["재질,가로,세로,재고수량,매입단가,LOT번호,입고일", "CL8,3660,2440,40,52000,MIG-CL8-01,2026-11-20", "CL6,2440,3660,30,41000,MIG-CL6-01,2026.11.20", "XX9,3660,2440,5,1000,,"].join("\n");
const STOCK_CSV = STOCK_CSV_BAD.split("\n").slice(0, 3).join("\n");

async function mapped(kind: "CUSTOMERS" | "SHEET_STOCK" | "REMNANTS", csv: string) {
  const I = await import("@/lib/shared/importer");
  const [header, ...body] = I.parseCsv(csv);
  return I.applyMapping(body, I.guessMapping(header, kind));
}

beforeAll(async () => {
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  A = await import("@/server/auth");
}, 120_000);

describe("Q11 운영 리허설 (빈 운영 DB → 첫 달 마감 → 백업 복원)", () => {
  it("1. 최초 설정: 운영 DB로 기록되고 데모 자료가 없다", async () => {
    const S = await import("@/server/system");
    const r = await S.setupCompany({ companyName: "리허설 유리 (가상)", ceoName: "대표 (가상)", email: "ceo@rehearsal.test", password: "Rehearsal-Ceo-2026!" });
    companyId = r.companyId;
    expect((await one<{ value: string }>(`select value from system_meta where key = 'deployment_kind'`)).value).toBe("live");
    expect((await one<{ data_class: string }>(`select data_class from companies`)).data_class).toBe("LIVE");
    for (const t of ["customers", "rfqs", "orders", "sheet_lots", "proof_events"]) expect((await one<{ n: number }>(`select count(*)::int as n from ${t}`)).n, t).toBe(0);
    // 두 번째 최초 설정은 거부
    await expect(S.setupCompany({ companyName: "x", ceoName: "x", email: "x@x.test", password: "Rehearsal-Ceo-2026!" })).rejects.toThrow(/이미 설정/);
    const login = await A.login("ceo@rehearsal.test", "Rehearsal-Ceo-2026!", "test");
    who.ceo = login.actor;
    expect(who.ceo.dataClass).toBe("LIVE");
  });

  it("2. 직원 가입: 대표가 계정 생성 → 임시 비밀번호로는 업무 불가 → 비밀번호 변경 후 사용", async () => {
    const office = await c<{ memberId: string; tempPassword: string }>("ceo", "member.create", { email: "office@rehearsal.test", name: "사무 담당 (가상)", role: "office" });
    const prod = await c<{ memberId: string; tempPassword: string }>("ceo", "member.create", { email: "prod@rehearsal.test", name: "생산 담당 (가상)", role: "production" });
    for (const [k, m, email] of [["office", office, "office@rehearsal.test"], ["production", prod, "prod@rehearsal.test"]] as const) {
      const first = await A.login(email, m.tempPassword, "test");
      expect(first.actor.mustChangePassword).toBe(true);
      await expect(K.executeCommand(R.commandByName("coach.refresh")!, first.actor, {}, { idemKey: `rh-mcp-${k}-0001`, requestId: "t", isDemo: false })).rejects.toMatchObject({ code: "MUST_CHANGE_PASSWORD" });
      await A.changePassword(first.actor, m.tempPassword, `Rehearsal-${k}-2026!`);
      who[k] = (await A.login(email, `Rehearsal-${k}-2026!`, "test")).actor;
      expect(who[k].mustChangePassword).toBe(false);
    }
    // 사무실 직원은 내부 계정을 만들 수 없다 (거래처 계정만)
    await expect(c("office", "member.create", { email: "x@rehearsal.test", name: "x", role: "production" })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("3. 자료 이관: 오류가 있으면 전체 저장 안 함 → 고쳐서 저장(중복 건너뜀) → 이관 분류 · 다시 올려도 중복 0 저장", async () => {
    const pv = await q<{ summary: Record<string, number>; rows: { status: string; errors: string[] }[] }>("office", "import.preview", { kind: "CUSTOMERS", rows: await mapped("CUSTOMERS", CUSTOMER_CSV_BAD) });
    expect(pv.summary).toMatchObject({ total: 4, ok: 2, error: 1, duplicate: 1 });
    await expect(c("office", "import.commit", { kind: "CUSTOMERS", fileName: "거래처.csv", rows: await mapped("CUSTOMERS", CUSTOMER_CSV_BAD) })).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await one<{ n: number }>(`select count(*)::int as n from customers`)).n).toBe(0);
    const ok = await c<{ created: number; skipped: number; dataClass: string }>("office", "import.commit", { kind: "CUSTOMERS", fileName: "거래처.csv", rows: await mapped("CUSTOMERS", CUSTOMER_CSV_FIXED) });
    expect(ok).toMatchObject({ created: 3, skipped: 1, dataClass: "MIGRATED" });
    const rows = await sys<{ name: string; data_class: string; payment_terms_days: number; owner_member_id: string | null }>(`select name, data_class, payment_terms_days, owner_member_id from customers order by code`);
    expect(rows.map((r) => r.data_class)).toEqual(["MIGRATED", "MIGRATED", "MIGRATED"]);
    expect(rows[1].payment_terms_days).toBe(45);
    expect(rows.every((r) => r.owner_member_id === who.office.memberId)).toBe(true);
    expect((await one<{ n: number }>(`select count(*)::int as n from customer_contacts`)).n).toBe(3);
    // 같은 파일을 다시 올리면 먼저 확인을 받는다 (새로고침 뒤 재전송으로 두 번 들어가지 않게) → 확인해도 행 단위 중복은 건너뜀
    await expect(c("office", "import.commit", { kind: "CUSTOMERS", rows: await mapped("CUSTOMERS", CUSTOMER_CSV_FIXED) })).rejects.toMatchObject({ code: "DUPLICATE" });
    const again = await c<{ created: number; skipped: number }>("office", "import.commit", { kind: "CUSTOMERS", rows: await mapped("CUSTOMERS", CUSTOMER_CSV_FIXED), confirmDuplicate: true });
    expect(again).toMatchObject({ created: 0, skipped: 4 });
    // 생산 담당·거래처는 이관할 수 없다
    await expect(q("production", "import.preview", { kind: "SHEET_STOCK", rows: await mapped("SHEET_STOCK", STOCK_CSV) })).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("4. 원판 재고 이관: 알 수 없는 재질은 오류 · 가로·세로를 바꿔 적어도 같은 규격 · 재고 원장에 기초 재고", async () => {
    await expect(c("office", "import.commit", { kind: "SHEET_STOCK", rows: await mapped("SHEET_STOCK", STOCK_CSV_BAD) })).rejects.toMatchObject({ code: "VALIDATION" });
    expect((await one<{ n: number }>(`select count(*)::int as n from sheet_lots`)).n).toBe(0);
    const r = await c<{ created: number; batchId: string }>("office", "import.commit", { kind: "SHEET_STOCK", fileName: "재고.csv", rows: await mapped("SHEET_STOCK", STOCK_CSV) });
    expect(r.created).toBe(2);
    const bal = await sys<{ sku_id: string; on_hand: number }>(`select sku_id, sum(d_on_hand)::int as on_hand from inventory_moves group by sku_id order by sku_id`);
    expect(bal).toEqual([
      { sku_id: "CL6-3660x2440", on_hand: 30 },
      { sku_id: "CL8-3660x2440", on_hand: 40 },
    ]);
    expect((await sys<{ data_class: string }>(`select distinct data_class from sheet_lots`)).map((x) => x.data_class)).toEqual(["MIGRATED"]);
    // 사무실 이관은 매입 단가를 넣을 수 없다 → 원판 규격의 기준 단가 + 출처 표시 (대표가 확인해야 실적 원가)
    expect((await sys<{ price_source: string }>(`select distinct price_source from sheet_lots`)).map((x) => x.price_source)).toEqual(["SKU_DEFAULT"]);
    // 같은 파일 다시 올리면 확인 요청 · 확인해도 같은 LOT는 중복으로 건너뜀
    await expect(c("office", "import.commit", { kind: "SHEET_STOCK", rows: await mapped("SHEET_STOCK", STOCK_CSV) })).rejects.toMatchObject({ code: "DUPLICATE" });
    expect(await c("office", "import.commit", { kind: "SHEET_STOCK", rows: await mapped("SHEET_STOCK", STOCK_CSV), confirmDuplicate: true })).toMatchObject({ created: 0, skipped: 2 });
  });

  it("5. 되돌리기: 쓰이지 않은 묶음만 · 낡은 버전 거부 · 잔재는 폐기 처리(삭제 없음)", async () => {
    const rem = await c<{ batchId: string }>("office", "import.commit", { kind: "REMNANTS", rows: [{ material: "CL8", widthMm: "1500", heightMm: "900", location: "랙 A" }] });
    const v = await ver("import_batches", rem.batchId);
    await expect(c("office", "import.revert", { batchId: rem.batchId, expectedVersion: v + 1, reason: "잘못 올림" })).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    await c("office", "import.revert", { batchId: rem.batchId, expectedVersion: v, reason: "잘못 올림" });
    expect((await one<{ status: string }>(`select status from remnants`)).status).toBe("SCRAPPED");
    await expect(c("office", "import.revert", { batchId: rem.batchId, expectedVersion: v + 1, reason: "다시" })).rejects.toThrow(/이미 되돌린/);
    // 거래처 1곳 이관 → 되돌리기 (삭제) → 같은 이름으로 다시 이관 가능
    const one1 = await c<{ batchId: string }>("office", "import.commit", { kind: "CUSTOMERS", rows: [{ name: "라온유리 (가상)" }] });
    await c("office", "import.revert", { batchId: one1.batchId, expectedVersion: 1, reason: "중복 업체" });
    expect((await one<{ n: number }>(`select count(*)::int as n from customers where name = '라온유리 (가상)'`)).n).toBe(0);
  });

  let custId = "";
  let orderId = "";
  it("6. 거래처 포털 계정 → 첫날 업무 1사이클 (요청 → 자동 배정 → 견적 → 발주 → 생산 → 검사 → 출하 → 인수 → 청구 → 입금 → 원가 정산)", async () => {
    custId = (await one<{ id: string }>(`select id from customers where name = '㈜가람창호'`)).id;
    const acct = await c<{ memberId: string; tempPassword: string }>("office", "member.create", { email: "buyer@garam.test", name: "가람 구매 (가상)", role: "customer", customerId: custId });
    const first = await A.login("buyer@garam.test", acct.tempPassword, "test");
    await A.changePassword(first.actor, acct.tempPassword, "Rehearsal-Buyer-2026!");
    who.cust = toActor((await A.login("buyer@garam.test", "Rehearsal-Buyer-2026!", "test")).actor);
    expect(who.cust.dataClass).toBe("LIVE");

    clock = T("2026-12-01T09:10:00");
    const r = await c<{ rfqId: string; caseNo: string; replyDueAt: string }>("cust", "rfq.submit", { clientKey: "rehearsal-first-rfq-1", siteName: "첫 현장 (가상)", requestedDate: "2026-12-10", lines: [{ kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 1200, heightMm: 1800, qty: 6, edge: "FLAT_POLISH" }] });
    expect((await one<{ a: string }>(`select assignee_member_id as a from rfqs where id = $1`, [r.rfqId])).a).toBe(who.office.memberId);
    await c("office", "quote.compute", { rfqId: r.rfqId });
    const d = await q<{ quotes: { id: string; version: number }[]; costing: { verdict: string } }>("office", "rfq.detail", { rfqId: r.rfqId });
    expect(d.costing.verdict).not.toBe("BLOCKED");
    // 운영: 제조조건·원가가 아직 가설이면 사무실은 발송할 수 없다 (데모 설정값 가격이 거래처에 나가지 않게)
    await expect(c("office", "quote.approve", { quoteId: d.quotes[0].id, expectedVersion: d.quotes[0].version, send: true })).rejects.toMatchObject({ code: "STATE" });
    await expect(c("ceo", "quote.approve", { quoteId: d.quotes[0].id, expectedVersion: d.quotes[0].version, send: true })).rejects.toMatchObject({ code: "STATE" });
    // GO_LIVE B1·B2: 공장 확인 제조조건 · 원가표 대조 원가 설정 (리허설에서는 기본값을 '확인'으로 가정해 새 버전 저장)
    await c("ceo", "config.factory", { patch: {}, status: "CONFIRMED", note: "리허설 — 공장 확인 가정" });
    // 제조조건만 확인 · 원가는 숫자 하나만 수기로 고침 → 나머지는 여전히 데모 기본값이므로 발송 차단이 풀리지 않는다
    await c("ceo", "config.cost", { patch: { cutPerPiece: 777 }, note: "숫자 하나만 수기 수정" });
    await expect(c("office", "quote.approve", { quoteId: d.quotes[0].id, expectedVersion: d.quotes[0].version, send: true })).rejects.toMatchObject({ code: "STATE" });
    const shell = await q<{ cost: { confirmed: boolean; label: string } }>("ceo", "ax.shell");
    expect(shell.cost).toMatchObject({ confirmed: false, label: "수기 수정 · 원가표 확인 전" });
    await c("ceo", "config.cost", { patch: {}, costTableConfirmed: true, note: "리허설 — 원가표 대조 가정" });
    // 확인한 뒤 회사 정책값(목표 마진)만 바꾸면 확인 상태가 유지된다
    await c("ceo", "config.cost", { patch: { targetMarginRate: 0.2 }, note: "목표 마진 정책 변경" });
    expect((await q<{ cost: { confirmed: boolean } }>("ceo", "ax.shell")).cost.confirmed).toBe(true);
    await c("office", "quote.approve", { quoteId: d.quotes[0].id, expectedVersion: d.quotes[0].version, send: true });
    await c("cust", "quote.accept", { quoteId: d.quotes[0].id, expectedVersion: await ver("quotes", d.quotes[0].id) });
    orderId = (await c<{ orderId: string }>("cust", "order.confirm", { quoteId: d.quotes[0].id, poNo: "PO-RH-001" })).orderId;
    const plan = await c<{ plans: { planId: string }[] }>("production", "plan.build", { orderIds: [orderId] });
    for (const p of plan.plans) {
      await c("production", "plan.release", { planId: p.planId, expectedVersion: await ver("cut_plans", p.planId) });
      await c("production", "plan.cutDone", { planId: p.planId, expectedVersion: await ver("cut_plans", p.planId), workMinutes: 90 });
      for (const l of await sys<{ id: string; version: number }>(`select id, version from furnace_loads where cut_plan_id = $1 and status = 'PLANNED'`, [p.planId])) await c("production", "load.done", { loadId: l.id, expectedVersion: l.version });
    }
    const lines = await sys<{ id: string; tempered_qty: number }>(`select id, tempered_qty from order_lines where order_id = $1`, [orderId]);
    await c("production", "inspection.record", { orderId, lines: lines.map((l) => ({ orderLineId: l.id, passed: l.tempered_qty, failed: 0 })) });
    const ol = await sys<{ id: string; passed_qty: number }>(`select id, passed_qty from order_lines where order_id = $1`, [orderId]);
    const sh = await c<{ shipmentId: string }>("office", "shipment.create", { orderId, plannedDate: "2026-12-01", lines: ol.map((l) => ({ orderLineId: l.id, qty: l.passed_qty })) });
    await c("office", "shipment.dispatch", { shipmentId: sh.shipmentId, expectedVersion: await ver("shipments", sh.shipmentId), vehicle: "1톤 (가상)", driver: "기사", deliveryCost: 55000 });
    await c("cust", "shipment.deliver", { shipmentId: sh.shipmentId, expectedVersion: await ver("shipments", sh.shipmentId), receivedBy: "현장 소장" });
    const inv = await c<{ invoiceId: string; total: number }>("office", "invoice.issue", { orderId, shipmentId: sh.shipmentId, issuedOn: "2026-12-01" });
    await c("office", "payment.record", { invoiceId: inv.invoiceId, amount: inv.total, paidOn: "2026-12-01", method: "TRANSFER" });
    const o = await one<{ status: string; data_class: string }>(`select status, data_class from orders where id = $1`, [orderId]);
    expect(o).toEqual({ status: "CLOSED", data_class: "LIVE" });
    expect((await one<{ n: number }>(`select count(*)::int as n from order_closeouts where order_id = $1`, [orderId])).n).toBe(1);
    // 거래처 화면: 같은 사건번호로 종료까지 보이고 원가·마진은 없다
    const po = await q<Record<string, unknown>>("cust", "portal.order", { orderId });
    expect(JSON.stringify(po)).not.toMatch(/est_cost|actual_cost|margin|delivery_cost/);
  });

  it("7. 대표 확인: 운영 데이터지만 Baseline·표본이 없으므로 개선율 없음 · 이관 자료는 실증 표본 제외", async () => {
    const ev = await q<{ sampleClass: string; kpis: { key: string; delta: number | null; sufficient: boolean }[]; readiness: { key: string; ok: boolean }[]; proofs: { evidence_class: string }[] }>("ceo", "evidence.overview");
    expect(ev.sampleClass).toBe("LIVE");
    for (const k of ev.kpis) expect(k.delta, k.key).toBeNull();
    expect(ev.readiness.find((r) => r.key === "LIVE_DATA")!.ok).toBe(true);
    expect(ev.readiness.find((r) => r.key === "BASELINE")!.ok).toBe(false);
    expect(ev.proofs.length).toBeGreaterThan(0);
    // 문서 계약(PROOF_EVENT_SCHEMA): 운영 데이터 = LIVE, 결과까지 확인된 운영 건 = LIVE_VERIFIED · 이관·데모 분류는 섞이지 않는다
    // (사건 단위 분류이며, 릴리스 단계 'LIVE VERIFIED'(실배포 검증)와는 다르다)
    const proofs = ev.proofs as { evidence_class: string; status: string }[];
    for (const p of proofs) expect(p.evidence_class).toBe(p.status === "RESULT_CONFIRMED" ? "LIVE_VERIFIED" : "LIVE");
    const dash = await q<{ queue: Record<string, number>; topActions: unknown[] }>("ceo", "ax.dashboard");
    expect(dash.queue).toBeTruthy();
  });

  it("8. 정정·취소: 발주 취소 → 예약 원판 해제 · 생산 작업 취소 / 입금 정정 → 미수 복원", async () => {
    const r = await c<{ rfqId: string }>("cust", "rfq.submit", { clientKey: "rehearsal-second-rfq", lines: [{ kind: "TEMPERED", plies: [{ materialId: "CL6", process: "TEMPER" }], widthMm: 1000, heightMm: 1600, qty: 10, edge: "SEAMED" }] });
    await c("office", "quote.compute", { rfqId: r.rfqId });
    const d = await q<{ quotes: { id: string; version: number }[] }>("office", "rfq.detail", { rfqId: r.rfqId });
    await c("office", "quote.approve", { quoteId: d.quotes[0].id, expectedVersion: d.quotes[0].version, send: true });
    await c("cust", "quote.accept", { quoteId: d.quotes[0].id, expectedVersion: await ver("quotes", d.quotes[0].id) });
    const o2 = (await c<{ orderId: string }>("cust", "order.confirm", { quoteId: d.quotes[0].id })).orderId;
    const plan = await c<{ plans: { planId: string }[] }>("production", "plan.build", { orderIds: [o2] });
    const reservedBefore = (await one<{ n: number }>(`select coalesce(sum(d_reserved),0)::int as n from inventory_moves where sku_id like 'CL6-%'`)).n;
    expect(reservedBefore).toBeGreaterThan(0);
    await c("office", "order.cancel", { orderId: o2, expectedVersion: await ver("orders", o2), reason: "현장 일정 취소 (리허설)" });
    expect((await one<{ n: number }>(`select coalesce(sum(d_reserved),0)::int as n from inventory_moves where sku_id like 'CL6-%'`)).n).toBe(0);
    expect((await one<{ n: number }>(`select count(*)::int as n from production_jobs where order_id = $1 and status not in ('CANCELLED','DONE')`, [o2])).n).toBe(0);
    for (const p of plan.plans) expect((await one<{ status: string }>(`select status from cut_plans where id = $1`, [p.planId])).status).toBe("CANCELLED");
    // 입금 정정: 잘못 기록한 입금을 취소하면 미수가 되살아나고, 다시 기록하면 0
    const pay = await one<{ id: string; invoice_id: string; amount: number }>(`select id, invoice_id, amount from payments where status = 'ACTIVE' limit 1`);
    await c("office", "payment.void", { paymentId: pay.id, reason: "금액 확인 필요 (리허설)" });
    const fin1 = await q<{ aging: { total: number } }>("office", "finance.overview");
    expect(fin1.aging.total).toBe(pay.amount);
    await c("office", "payment.record", { invoiceId: pay.invoice_id, amount: pay.amount, paidOn: "2026-12-02", method: "TRANSFER", note: "정정 후 재기록" });
    const fin2 = await q<{ aging: { total: number } }>("office", "finance.overview");
    expect(fin2.aging.total).toBe(0);
    // 정정 이력: 취소된 입금도 지워지지 않고 남는다
    expect((await one<{ status: string }>(`select status from payments where id = $1`, [pay.id])).status).toBe("VOID");
  });

  it("9. 월 마감 대사: 매출(출하) = 청구 공급가 · 미수 = 청구 − 입금 · 재고 = 입고 − 소비 (음수 없음)", async () => {
    const shipped = await one<{ v: number }>(`select coalesce(sum((x->>'qty')::int * ol.unit_price),0)::float as v from shipments s, jsonb_array_elements(s.lines) x join order_lines ol on ol.id = x->>'orderLineId' where s.status in ('DISPATCHED','DELIVERED')`);
    const billed = await one<{ v: number; t: number }>(`select coalesce(sum(supply_amount),0)::float as v, coalesce(sum(total),0)::float as t from invoices where status <> 'VOID'`);
    expect(shipped.v).toBe(billed.v);
    const paid = await one<{ v: number }>(`select coalesce(sum(amount),0)::float as v from payments where status = 'ACTIVE'`);
    const fin = await q<{ aging: { total: number }; revenue: { revenue: number }[] }>("office", "finance.overview");
    expect(fin.aging.total).toBe(billed.t - paid.v);
    expect(fin.revenue.reduce((s, r) => s + Number(r.revenue), 0)).toBe(shipped.v);
    const inv = await sys<{ sku_id: string; on_hand: number; reserved: number; received: number; consumed: number }>(
      `select sku_id, sum(d_on_hand)::int as on_hand, sum(d_reserved)::int as reserved, sum(case when kind = 'RECEIPT' then d_on_hand else 0 end)::int as received, sum(case when kind = 'CONSUME' then -d_on_hand else 0 end)::int as consumed from inventory_moves group by sku_id`,
    );
    for (const r of inv) {
      expect(r.on_hand).toBe(r.received - r.consumed);
      expect(r.on_hand).toBeGreaterThanOrEqual(0);
      expect(r.reserved).toBeGreaterThanOrEqual(0);
    }
    expect(inv.find((r) => r.sku_id === "CL8-3660x2440")!.consumed).toBeGreaterThan(0);
    // 월 마감 점검 화면이 같은 대사를 하고 마감 가능으로 판단 (첫 달: 2026-12)
    const close = await q<{ ready: boolean; checks: { key: string; ok: boolean; advisory?: boolean; detail: string }[]; totals: { arEnd: number } }>("ceo", "close.check", { month: "2026-12" });
    const blocking = close.checks.filter((x) => !x.ok && !x.advisory);
    expect(blocking, JSON.stringify(blocking)).toEqual([]);
    expect(close.ready).toBe(true);
    expect(close.totals.arEnd).toBe(fin.aging.total);
  });

  it("10. 백업 → 격리 DB 복원 → 행 수·관계·집계 대조 → 복원 후 업무 계속", async () => {
    const B = await import("@/server/backup");
    const S = await import("@/server/sql");
    const M = await import("@/server/migrations");
    const AGG = `select (select count(*) from customers)::int as customers, (select count(*) from orders)::int as orders, (select count(*) from import_batches)::int as batches,
      (select coalesce(sum(total),0) from invoices where status <> 'VOID')::float as billed, (select coalesce(sum(amount),0) from payments where status = 'ACTIVE')::float as paid,
      (select coalesce(sum(d_on_hand),0) from inventory_moves)::int as stock, (select count(*) from audit_log)::int as audit,
      (select count(*) from rfqs r where not exists (select 1 from customers c where c.id = r.customer_id))::int as orphan_rfqs`;
    const before = await one<Record<string, number>>(AGG);
    const back = B.unpackBackup(new Uint8Array(B.packBackup(await B.dumpCompany(companyId))));
    const prevDb = await S.getDb();
    // 실제 Postgres 시험이면 복원 전용 빈 DB가 따로 있어야 한다 (scripts/test-db.mjs가 만든다) — 없으면 조용히 다른 DB로 바꾸지 않고 실패
    if (process.env.TEST_DATABASE_URL && !process.env.TEST_RESTORE_DATABASE_URL) throw new Error("TEST_RESTORE_DATABASE_URL(복원용 빈 Postgres DB)이 필요합니다 — npm run test:db 로 실행하세요.");
    const fresh = await S.open(process.env.TEST_RESTORE_DATABASE_URL ?? "pglite:memory");
    await M.runMigrations(fresh);
    S.setDbForTest(fresh);
    try {
      await B.restoreBackup(back);
      const after = await one<Record<string, number>>(AGG);
      expect(after).toEqual(before);
      expect(after.orphan_rfqs).toBe(0);
      // 복원된 DB에서 로그인·업무 계속 (권한도 그대로)
      who.ceo = (await A.login("ceo@rehearsal.test", "Rehearsal-Ceo-2026!", "test")).actor;
      await c("ceo", "settings.update", { followUpDays: 4 });
      await expect(q("cust", "rfq.list")).rejects.toMatchObject({ code: "FORBIDDEN" });
    } finally {
      S.setDbForTest(prevDb);
    }
  });

  it("11. 데이터량 증가: 요청 150건·견적 30건 후에도 주요 조회가 응답 시간 안 · 목록은 상한으로 잘림", async () => {
    const LINE = { kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 800, heightMm: 1200, qty: 2, edge: "SEAMED" };
    const t0 = Date.now();
    const ids: string[] = [];
    for (let i = 0; i < 150; i++) ids.push((await c<{ rfqId: string }>("office", "rfq.submit", { customerId: custId, channel: "PHONE", clientKey: `rh-volume-${String(i).padStart(4, "0")}`, lines: [LINE] })).rfqId);
    for (const id of ids.slice(0, 30)) await c("office", "quote.compute", { rfqId: id });
    const writeMs = Date.now() - t0;
    const timings: Record<string, number> = {};
    for (const [name, args] of [["ax.dashboard", {}], ["rfq.list", {}], ["finance.overview", {}], ["evidence.overview", {}], ["coach.today", {}]] as const) {
      const s = Date.now();
      await q("office", name, args);
      timings[name] = Date.now() - s;
    }
    console.log("rehearsal volume", { writeMs, timings });
    for (const [name, ms] of Object.entries(timings)) expect(ms, name).toBeLessThan(5000);
    const d = await q<{ inbox: unknown[] }>("office", "ax.dashboard");
    expect(d.inbox.length).toBeLessThanOrEqual(30);
  }, 600_000);
});
