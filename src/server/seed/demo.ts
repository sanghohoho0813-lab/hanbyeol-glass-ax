/**
 * 데모 데이터 — 실제 업무 명령(견적 요청→견적→발주→생산→검사→출하→정산)을 과거 날짜로 실행해 만든다.
 * 화면에 보이는 모든 숫자는 같은 엔진·같은 명령으로 계산된 값이며, 전부 DEMO 분류다 (실제 한별강화 데이터 아님).
 * 거래처명은 모두 가상이며 "(가상)"을 붙인다.
 */
import type { LineSpec } from "@/lib/engine/types";
import { addDays, todaySeoul } from "@/lib/engine/calendar";
import { hashPassword } from "../auth";
import { asSystem, type Actor } from "../context";
import { executeCommand, insertRow, newId } from "../kernel";
import { COMMANDS } from "../registry";
import { autoIntake, setupCompany } from "../system";
import { randomToken } from "../ids";

type LineIn = Omit<LineSpec, "key"> & { note?: string };

const L = (p: Partial<LineIn> & Pick<LineIn, "widthMm" | "heightMm" | "qty">): LineIn => ({
  label: "",
  kind: "TEMPERED",
  plies: [{ materialId: "CL8", process: "TEMPER" }],
  edge: "FLAT_POLISH",
  holes: [],
  notches: 0,
  cutouts: 0,
  rotationAllowed: true,
  ...p,
});

const T = (mat: string, w: number, h: number, qty: number, extra: Partial<LineIn> = {}) => L({ plies: [{ materialId: mat, process: "TEMPER" }], widthMm: w, heightMm: h, qty, ...extra });
const HS = (mat: string, w: number, h: number, qty: number, extra: Partial<LineIn> = {}) => L({ kind: "HEAT_STRENGTHENED", plies: [{ materialId: mat, process: "HS" }], widthMm: w, heightMm: h, qty, ...extra });
const LAM = (mat: string, w: number, h: number, qty: number, extra: Partial<LineIn> = {}) =>
  L({ kind: "LAMINATED", plies: [{ materialId: mat, process: "TEMPER" }, { materialId: mat, process: "TEMPER" }], interlayer: "PVB_076", widthMm: w, heightMm: h, qty, ...extra });

export const DEMO_PASSWORD_HINT = "데모 계정은 원클릭 로그인 전용입니다 (비밀번호 무작위)";

export interface DemoIds {
  companyId: string;
  members: Record<string, { id: string; name: string; role: string; customerId?: string }>;
}

export async function seedDemo(now = new Date()): Promise<DemoIds> {
  const { companyId, memberId: ceoId } = await setupCompany({ companyName: "㈜한별강화 (데모)", bizNo: "", ceoName: "대표자 (데모)", email: `ceo@demo.hanbyeol.ax`, password: `Demo${randomToken(9)}9` }, "DEMO");
  const members: DemoIds["members"] = { ceo: { id: ceoId, name: "대표자 (데모)", role: "ceo" } };
  const pw = await hashPassword(`Demo${randomToken(12)}7`);
  const mk = async (key: string, name: string, title: string, role: string, email: string, customerId?: string) => {
    const id = newId("mem");
    await asSystem((tx) => insertRow(tx, "members", { id, company_id: companyId, email, name, title, role, customer_id: customerId ?? null, password_hash: pw, data_class: "DEMO" }));
    members[key] = { id, name, role, customerId };
  };
  await mk("office", "견적·영업 담당 (데모)", "사무실", "office", "office@demo.hanbyeol.ax");
  await mk("production", "생산 담당 (데모)", "생산팀장", "production", "production@demo.hanbyeol.ax");

  const actor = (key: string): Actor => {
    const m = members[key];
    return { memberId: m.id, companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
  };
  let seq = 0;
  const base = now.getTime();
  /** daysAgo일 전 hour시(서울) */
  const at = (daysAgo: number, hour = 10) => {
    const d = new Date(base - daysAgo * 86_400_000);
    const day = todaySeoul(d);
    const t = new Date(`${day}T${String(Math.floor(hour)).padStart(2, "0")}:${String(Math.round((hour % 1) * 60)).padStart(2, "0")}:00+09:00`);
    // 오늘 일정이 아직 오지 않은 시각이면(이른 아침 초기화) 지금 직전으로 당긴다 — 미래 시각 기록 금지, 시간 순서는 유지
    if (daysAgo <= 0 && t.getTime() > base - 60_000) return new Date(base - Math.max(1, (12 - hour) * 20) * 60_000);
    return t;
  };
  /** 오늘(서울)부터 n일 뒤 날짜 — 희망 출하일용 (at은 미래 시각을 지금으로 당기므로 쓰지 않는다) */
  const inDays = (n: number) => addDays(todaySeoul(now), n);
  const run = async <R = Record<string, unknown>>(name: string, who: string, args: unknown, when: Date): Promise<R> => {
    const def = COMMANDS[name];
    if (!def) throw new Error(`no command ${name}`);
    const r = await executeCommand(def, actor(who), args, { idemKey: `seed-${++seq}-${randomToken(6)}`, requestId: "seed", isDemo: true, now: when });
    return r.result as R;
  };
  const q1 = async <T>(sql: string, params: unknown[] = []) => (await asSystem((tx) => tx.query<T>(sql, params)))[0];
  const ver = async (table: string, id: string) => (await q1<{ version: number }>(`select version from ${table} where id = $1`, [id]))!.version;

  // ── 거래처 (가상) ──
  const custs: [string, string, string, string, number][] = [
    ["A", "한빛창호 (가상)", "WINDOW", "A", 30],
    ["B", "도담종합건설 (가상)", "CONSTRUCTION", "A", 45],
    ["C", "온새인테리어 (가상)", "INTERIOR", "B", 30],
    ["D", "바른유리시공 (가상)", "INSTALLER", "B", 30],
    ["E", "새솔창호 (가상)", "WINDOW", "C", 30],
  ];
  const cid: Record<string, string> = {};
  for (const [k, name, seg, grade, terms] of custs) {
    const r = await run<{ customerId: string }>("customer.create", "office", { name, segment: seg, grade, paymentTermsDays: terms, lateFeePct: k === "B" ? 0.1 : k === "A" ? 0 : undefined, region: k === "B" ? "충북 청주" : k === "C" ? "서울 성동" : "충북 음성", phone: "010-0000-000" + k.charCodeAt(0) % 10, status: k === "E" ? "PROSPECT" : "ACTIVE" }, at(70, 9));
    cid[k] = r.customerId;
    await mk(`cust${k}`, `${name.replace(" (가상)", "")} 담당자`, "구매 담당", "customer", `buyer.${k.toLowerCase()}@demo.hanbyeol.ax`, r.customerId);
  }
  const cust = (k: string) => `cust${k}`;

  // ── 원판 입고 · 잔재 ──
  const lots: [string, number][] = [
    ["CL5-3660x2440", 30],
    ["CL6-3660x2440", 45],
    ["CL8-3660x2440", 60],
    ["CL10-3660x2440", 35],
    ["CL12-3660x2440", 20],
    ["LI10-3660x2440", 14],
    ["LE6-3660x2440", 16],
    ["CL6-3300x2140", 20],
    ["CL8-3300x2140", 24],
    ["BR6-3660x2440", 6],
  ];
  let lotN = 0;
  for (const [sku, qty] of lots) {
    // 생산 담당은 단가 없이 입고 → 원판 규격 기준 단가로 기록 (매입 단가 직접 입력은 대표만)
    await run("inventory.receive", "production", { skuId: sku, lotNo: `DEMO-L${String(++lotN).padStart(3, "0")}`, supplier: "원판 공급사 (가상)", receivedOn: todaySeoul(at(75)), qty }, at(75, 8));
  }
  for (const [m, w, h] of [
    ["CL8", 1500, 900],
    ["CL8", 1200, 1100],
    ["CL8", 2100, 640],
    ["CL6", 1800, 1000],
    ["CL6", 950, 800],
    ["CL10", 1400, 1200],
    ["CL5", 1600, 700],
  ] as [string, number, number][])
    await run("remnant.add", "production", { materialId: m, widthMm: w, heightMm: h, location: "잔재 랙 A (데모)" }, at(74, 9));

  // ── 한 사건을 끝까지 처리하는 도우미 ──
  const latestQuote = async (rfqId: string) => (await q1<{ id: string; version: number; status: string }>(`select id, version, status from quotes where rfq_id = $1 order by revision desc limit 1`, [rfqId]))!;
  async function request(k: string, lines: LineIn[], when: Date, extra: Record<string, unknown> = {}) {
    const r = await run<{ rfqId: string; caseNo: string }>("rfq.submit", cust(k), { siteName: extra.siteName ?? "", shipTo: extra.shipTo ?? "", requestedDate: extra.requestedDate, targetPrice: extra.targetPrice, note: extra.note ?? "", clientKey: `seed${randomToken(10)}`, lines }, when);
    await autoIntake(companyId, r.rfqId, `seed-v${await ver("rfqs", r.rfqId)}`, true, new Date(when.getTime() + 6 * 60_000));
    return r;
  }
  async function quoteSent(rfqId: string, when: Date) {
    const q = await latestQuote(rfqId);
    await run("quote.approve", "office", { quoteId: q.id, expectedVersion: q.version, send: true }, when);
    return latestQuote(rfqId);
  }
  async function confirm(k: string, rfqId: string, when: Date, po: string) {
    const q = await latestQuote(rfqId);
    await run("quote.accept", cust(k), { quoteId: q.id, expectedVersion: q.version }, when);
    const r = await run<{ orderId: string }>("order.confirm", cust(k), { quoteId: q.id, poNo: po }, new Date(when.getTime() + 5 * 60_000));
    return r.orderId;
  }
  /** 생산 d일 전: 재단·강화·(접합)·검사 같은 날, 다음 날 출하 (불량 재제작이면 하루 더) */
  async function produce(orderId: string, d: number, opts: { fail?: number; ship?: boolean; deliver?: boolean; invoice?: boolean; pay?: boolean; deliveryCost?: number; extraSheet?: boolean } = {}) {
    const plan = await run<{ plans: { planId: string }[] }>("plan.build", "production", { orderIds: [orderId] }, at(d, 8));
    for (const p of plan.plans) {
      await run("plan.release", "production", { planId: p.planId, expectedVersion: await ver("cut_plans", p.planId) }, at(d, 8.5));
      const extra = opts.extraSheet ? [{ skuId: (await q1<{ k: string }>(`select jsonb_object_keys(metrics->'sheetsBySku') as k from cut_plans where id = $1 limit 1`, [p.planId]))!.k, count: 1, reason: "재단 중 원판 1장 파손 (데모)" }] : [];
      await run("plan.cutDone", "production", { planId: p.planId, expectedVersion: await ver("cut_plans", p.planId), extraSheets: extra, workMinutes: 180 }, at(d, 13));
      const loads = await asSystem((tx) => tx.query<{ id: string; version: number }>(`select id, version from furnace_loads where cut_plan_id = $1 and status = 'PLANNED' order by load_no`, [p.planId]));
      for (const l of loads) await run("load.done", "production", { loadId: l.id, expectedVersion: l.version }, at(d, 15.5));
    }
    const lines = await asSystem((tx) => tx.query<{ id: string; spec: LineSpec; qty: number; passed_qty: number; tempered_qty: number; cut_qty: number; laminated_qty: number }>(`select id, spec, qty, passed_qty, tempered_qty, cut_qty, laminated_qty from order_lines where order_id = $1 order by line_no`, [orderId]));
    const lam = lines.filter((l) => l.spec.kind === "LAMINATED");
    if (lam.length) await run("result.record", "production", { orderId, stage: "LAMINATE", lines: lam.map((l) => ({ orderLineId: l.id, good: (l.spec.plies.some((p) => p.process !== "ANNEALED") ? l.tempered_qty : l.cut_qty) - l.laminated_qty, defect: 0 })), workMinutes: 120 }, at(d, 17));
    const ready = await asSystem((tx) => tx.query<{ id: string; spec: LineSpec; qty: number; passed_qty: number; tempered_qty: number; cut_qty: number; laminated_qty: number; failed_qty: number }>(`select id, spec, qty, passed_qty, tempered_qty, cut_qty, laminated_qty, failed_qty from order_lines where order_id = $1 order by line_no`, [orderId]));
    const insp = ready.map((l, i) => {
      const r = l.spec.kind === "LAMINATED" ? l.laminated_qty : l.spec.plies.some((p) => p.process !== "ANNEALED") ? l.tempered_qty : l.cut_qty;
      const fail = i === 0 ? Math.min(opts.fail ?? 0, r) : 0;
      return { orderLineId: l.id, passed: r - fail, failed: fail, defects: fail ? [{ type: "DISTORTION", cause: "TEMPERING", qty: fail }] : [] };
    });
    await run("inspection.record", "production", { orderId, lines: insp }, at(d, 18));
    let shipDay = d - 1;
    if (opts.fail) {
      // 재제작: 불합격분 다시 계획·재단·강화·검사 (다음 날)
      const p2 = await run<{ plans: { planId: string }[] }>("plan.build", "production", { orderIds: [orderId] }, at(d - 1, 8));
      for (const p of p2.plans) {
        await run("plan.release", "production", { planId: p.planId, expectedVersion: await ver("cut_plans", p.planId) }, at(d - 1, 8.5));
        await run("plan.cutDone", "production", { planId: p.planId, expectedVersion: await ver("cut_plans", p.planId), workMinutes: 40 }, at(d - 1, 10));
        const loads = await asSystem((tx) => tx.query<{ id: string; version: number }>(`select id, version from furnace_loads where cut_plan_id = $1 and status = 'PLANNED'`, [p.planId]));
        for (const l of loads) await run("load.done", "production", { loadId: l.id, expectedVersion: l.version }, at(d - 1, 12));
      }
      const l0 = (await asSystem((tx) => tx.query<{ id: string; tempered_qty: number; passed_qty: number; failed_qty: number; qty: number }>(`select id, tempered_qty, passed_qty, failed_qty, qty from order_lines where order_id = $1 order by line_no limit 1`, [orderId])))[0];
      await run("inspection.record", "production", { orderId, lines: [{ orderLineId: l0.id, passed: l0.qty - l0.passed_qty, failed: 0 }] }, at(d - 1, 14));
      const rw = await asSystem((tx) => tx.query<{ id: string; version: number }>(`select id, version from rework_orders where order_id = $1 and status = 'OPEN'`, [orderId]));
      for (const r of rw) await run("rework.update", "production", { reworkId: r.id, expectedVersion: r.version, status: "DONE", actualCost: 0 }, at(d - 1, 15));
      shipDay = d - 2;
    }
    if (opts.ship === false) return;
    const ol = await asSystem((tx) => tx.query<{ id: string; passed_qty: number; shipped_qty: number }>(`select id, passed_qty, shipped_qty from order_lines where order_id = $1`, [orderId]));
    const sh = await run<{ shipmentId: string }>("shipment.create", "office", { orderId, plannedDate: todaySeoul(at(shipDay)), lines: ol.map((l) => ({ orderLineId: l.id, qty: l.passed_qty - l.shipped_qty })) }, at(shipDay, 8));
    await run("shipment.dispatch", "office", { shipmentId: sh.shipmentId, expectedVersion: await ver("shipments", sh.shipmentId), vehicle: "5톤 윙바디 (데모)", driver: "배송 기사", deliveryCost: opts.deliveryCost }, at(shipDay, 9.5));
    if (opts.deliver === false) return;
    await run("shipment.deliver", "office", { shipmentId: sh.shipmentId, expectedVersion: await ver("shipments", sh.shipmentId), receivedBy: "현장 인수자" }, at(shipDay, 15));
    if (opts.invoice === false) return;
    const inv = await run<{ invoiceId: string; total: number }>("invoice.issue", "office", { orderId, shipmentId: sh.shipmentId, issuedOn: todaySeoul(at(shipDay)) }, at(shipDay, 18));
    if (opts.pay) await run("payment.record", "office", { invoiceId: inv.invoiceId, amount: inv.total, paidOn: todaySeoul(at(Math.max(1, shipDay - 20))), method: "TRANSFER" }, at(Math.max(1, shipDay - 20), 11));
  }

  // ── 과거 사건 (종료·정산까지) ──
  const history: { k: string; d: number; lines: LineIn[]; lagH: number; fail?: number; delivery: number; pay: boolean; extra?: boolean; site: string }[] = [
    { k: "A", d: 62, lagH: 26, delivery: 82000, pay: true, site: "음성 ○○아파트 창호 교체 (가상)", lines: [T("CL6", 1180, 1980, 24, { label: "거실 창", edge: "SEAMED" }), T("CL6", 860, 1950, 16, { label: "방 창", edge: "SEAMED" })] },
    { k: "B", d: 56, lagH: 30, delivery: 145000, pay: true, site: "청주 ○○오피스 난간 (가상)", lines: [LAM("CL6", 1200, 1100, 28, { label: "난간 접합", holes: [{ diameterMm: 22, xMm: 100, yMm: 120 }, { diameterMm: 22, xMm: 1100, yMm: 120 }] })] },
    { k: "C", d: 50, lagH: 8, delivery: 70000, pay: true, fail: 1, site: "성수 ○○카페 파티션 (가상)", lines: [T("CL10", 900, 2000, 8, { label: "샤워 부스 도어", edge: "PENCIL_POLISH", holes: [{ diameterMm: 14, xMm: 60, yMm: 1000 }, { diameterMm: 14, xMm: 60, yMm: 1200 }] }), T("CL10", 1200, 2000, 6, { label: "고정창" })] },
    { k: "A", d: 44, lagH: 20, delivery: 80000, pay: true, extra: true, site: "음성 ○○빌라 (가상)", lines: [T("CL5", 1480, 1180, 30, { edge: "SEAMED" }), T("CL5", 730, 1180, 20, { edge: "SEAMED" })] },
    { k: "D", d: 38, lagH: 5, delivery: 60000, pay: true, site: "진천 ○○상가 (가상)", lines: [T("CL8", 1600, 2200, 10), T("CL8", 800, 2200, 10)] },
    { k: "B", d: 31, lagH: 22, delivery: 120000, pay: false, site: "청주 ○○센터 커튼월 (가상)", lines: [HS("CL8", 1800, 1200, 24, { label: "배강도 외장" }), T("CL10", 1500, 2400, 12, { label: "로비 강화" })] },
    { k: "A", d: 24, lagH: 18, delivery: 85000, pay: true, site: "음성 ○○타운 (가상)", lines: [T("CL6", 1180, 1980, 20, { edge: "SEAMED" }), T("CL6", 590, 1980, 20, { edge: "SEAMED" })] },
    { k: "C", d: 17, lagH: 6, delivery: 65000, pay: false, site: "한남 ○○쇼룸 (가상)", lines: [T("LI10", 1000, 2200, 6, { label: "저철분 쇼케이스", edge: "PENCIL_POLISH" })] },
  ];
  let po = 0;
  for (const h of history) {
    const r = await request(h.k, h.lines, at(h.d, 9), { siteName: h.site });
    await quoteSent(r.rfqId, new Date(at(h.d, 9).getTime() + h.lagH * 3_600_000));
    // 견적 발송 3시간 뒤 수락·발주 → 다음 날 생산 → 그다음 날 출하 (약속일은 견적 엔진이 계산한 출하일)
    const confirmAt = new Date(at(h.d, 9).getTime() + (h.lagH + 3) * 3_600_000);
    const orderId = await confirm(h.k, r.rfqId, confirmAt, `PO-${h.k}-${String(++po).padStart(3, "0")}`);
    await produce(orderId, h.d - Math.floor((9 + h.lagH + 3) / 24) - 1, { fail: h.fail, deliveryCost: h.delivery, pay: h.pay, extraSheet: h.extra });
  }
  // 미수주 이력 (거절·만료) — 전환율 분모
  {
    const r1 = await request("D", [T("CL12", 1200, 2400, 8)], at(48, 10), { siteName: "가격 비교 견적 (가상)" });
    const q = await quoteSent(r1.rfqId, at(48, 15));
    await run("quote.reject", cust("D"), { quoteId: q.id, expectedVersion: q.version, reason: "타사 단가가 더 낮음" }, at(45, 10));
    const r2 = await request("E", [T("CL5", 1000, 1500, 12, { edge: "SEAMED" })], at(40, 11));
    await quoteSent(r2.rfqId, at(40, 16));
    const r3 = await request("C", [T("CL12", 800, 1900, 4, { label: "선반", edge: "PENCIL_POLISH" })], at(27, 10));
    const q3 = await quoteSent(r3.rfqId, at(27, 13));
    await run("quote.reject", cust("C"), { quoteId: q3.id, expectedVersion: q3.version, reason: "공사 일정 연기" }, at(22, 9));
  }

  // ── 현재 진행 중 ──
  // 출하 완료 · 청구 미발행 (AX Coach: 청구 발행)
  {
    const r = await request("D", [T("CL8", 1400, 2000, 12)], at(12, 9), { siteName: "증평 ○○병원 (가상)" });
    await quoteSent(r.rfqId, at(12, 14));
    const o = await confirm("D", r.rfqId, at(11, 10), "PO-D-201");
    await produce(o, 10, { deliveryCost: 70000, invoice: false });
  }
  // 출하 대기 (검사 합격 완료)
  {
    const r = await request("A", [T("CL6", 1180, 1980, 18, { edge: "SEAMED" })], at(3, 9), { siteName: "음성 ○○주택 (가상)", requestedDate: inDays(2) });
    await quoteSent(r.rfqId, at(3, 13));
    const o = await confirm("A", r.rfqId, at(2, 10), "PO-A-202");
    await produce(o, 1, { ship: false });
  }
  // 재작업 진행 중 (검사 불합격 → 재제작 대기)
  {
    const r = await request("C", [T("CL10", 900, 2000, 6, { label: "욕실 도어", edge: "PENCIL_POLISH", holes: [{ diameterMm: 14, xMm: 60, yMm: 900 }] })], at(4, 10), { siteName: "성수 ○○오피스텔 (가상)" });
    await quoteSent(r.rfqId, at(4, 12));
    const o = await confirm("C", r.rfqId, at(3, 10), "PO-C-203");
    const p = await run<{ plans: { planId: string }[] }>("plan.build", "production", { orderIds: [o] }, at(2, 8));
    for (const x of p.plans) {
      await run("plan.release", "production", { planId: x.planId, expectedVersion: await ver("cut_plans", x.planId) }, at(2, 8.5));
      await run("plan.cutDone", "production", { planId: x.planId, expectedVersion: await ver("cut_plans", x.planId), workMinutes: 60 }, at(2, 14));
      const loads = await asSystem((tx) => tx.query<{ id: string; version: number }>(`select id, version from furnace_loads where cut_plan_id = $1`, [x.planId]));
      for (const l of loads) await run("load.done", "production", { loadId: l.id, expectedVersion: l.version }, at(2, 16));
    }
    const l = (await asSystem((tx) => tx.query<{ id: string; tempered_qty: number }>(`select id, tempered_qty from order_lines where order_id = $1`, [o])))[0];
    await run("inspection.record", "production", { orderId: o, lines: [{ orderLineId: l.id, passed: l.tempered_qty - 2, failed: 2, defects: [{ type: "BREAKAGE", cause: "HANDLING", qty: 1 }, { type: "HOLE", cause: "PROCESSING", qty: 1 }] }] }, at(1, 15));
  }
  // 생산 중 (재단 완료 · 강화 대기)
  {
    const r = await request("B", [LAM("CL6", 1200, 1100, 20, { label: "계단 난간", holes: [{ diameterMm: 22, xMm: 100, yMm: 120 }, { diameterMm: 22, xMm: 1100, yMm: 120 }] }), T("CL12", 1000, 2400, 6, { label: "출입구" })], at(3, 9), { siteName: "청주 ○○문화센터 (가상)" });
    await quoteSent(r.rfqId, at(3, 16));
    const o = await confirm("B", r.rfqId, at(2, 10), "PO-B-204");
    const p = await run<{ plans: { planId: string }[] }>("plan.build", "production", { orderIds: [o] }, at(1, 8));
    for (const x of p.plans) {
      await run("plan.release", "production", { planId: x.planId, expectedVersion: await ver("cut_plans", x.planId) }, at(1, 8.5));
      await run("plan.cutDone", "production", { planId: x.planId, expectedVersion: await ver("cut_plans", x.planId), workMinutes: 200 }, at(1, 15));
    }
  }
  // 생산계획 수립됨 (작업 지시 대기)
  {
    const r = await request("A", [T("CL8", 1600, 2100, 14), T("CL8", 700, 2100, 14)], at(2, 10), { siteName: "음성 ○○공장 사무동 (가상)", requestedDate: inDays(9) });
    await quoteSent(r.rfqId, at(2, 13));
    const o = await confirm("A", r.rfqId, at(1, 10), "PO-A-205");
    await run("plan.build", "production", { orderIds: [o] }, at(0, 8));
  }
  // 발주 확정 · 계획 전 (통합 생산 후보: CL8 · CL6)
  {
    const r = await request("D", [T("CL8", 1150, 1650, 10), T("CL8", 450, 1650, 10)], at(2, 10), { siteName: "괴산 ○○학교 (가상)", requestedDate: inDays(11) });
    await quoteSent(r.rfqId, at(2, 15));
    await confirm("D", r.rfqId, at(1, 10), "PO-D-206");
    const r2 = await request("E", [T("CL6", 1180, 1980, 12, { edge: "SEAMED" })], at(2, 11), { siteName: "충주 ○○주택 (가상)" });
    await quoteSent(r2.rfqId, at(2, 16));
    await confirm("E", r2.rfqId, at(1, 9), "PO-E-207");
  }
  // 발송 후 회신 대기 (AX Coach: 회신 확인) — 9일 전 발송: 유효기간은 남았지만 출하 가능일은 이미 지남
  // → 포털은 발주 대신 '새 출하일 요청', AX는 '새 출하일로 다시 견적'을 안내하는 장면 (src/lib/shared/quoteDates.ts)
  {
    const r = await request("B", [HS("CL8", 1800, 1500, 30, { label: "외장 배강도" })], at(9, 10), { siteName: "청주 ○○지식산업센터 (가상)" });
    await quoteSent(r.rfqId, at(9, 15));
    // 내부에서 '새 출하일로 다시 견적'을 보여주는 두 번째 사례 (다른 거래처 · 10일 전 발송)
    const r3 = await request("D", [T("CL8", 900, 1800, 12, { label: "현관 강화" })], at(10, 10), { siteName: "진천 ○○상가 (가상)" });
    await quoteSent(r3.rfqId, at(10, 15));
    const r2 = await request("C", [T("LE6", 1200, 1800, 10, { label: "로이 강화" })], at(1, 10), { siteName: "성동 ○○스튜디오 (가상)" });
    await quoteSent(r2.rfqId, at(1, 15));
  }
  // 오늘 들어온 요청 (자동 접수 → 승인 대기): 권장 / 희망가 낮음(재검토) / 제조 불가(구멍 위치)
  {
    await request("A", [T("CL8", 1100, 1500, 16), T("CL8", 520, 1500, 8)], at(0, 8.5), { siteName: "음성 ○○오피스 (가상)", note: "가능하면 다음 주 수요일까지 납품 부탁드립니다." });
    await request("D", [T("CL10", 1500, 2200, 8)], at(0, 9.2), { siteName: "진천 ○○ (가상)", targetPrice: 900000, note: "단가 협의 희망" });
    await request("C", [T("CL10", 900, 2000, 4, { label: "샤워 도어", holes: [{ diameterMm: 8, xMm: 15, yMm: 1000 }] })], at(0, 9.6), { siteName: "성수 ○○ (가상)" });
  }
  // 원판 소요·발주 예시 (가상): 투명 6mm가 확정 주문보다 모자람 · 투명 10mm는 이미 발주해 입고 대기
  await run("inventory.adjust", "production", { skuId: "CL6-3660x2440", delta: -16, reason: "재고 실사 차이 (데모 예시)" }, at(0, 7.5));
  await run("purchase.order", "production", { skuId: "CL10-3660x2440", qty: 20, orderedOn: todaySeoul(at(2)), expectedOn: inDays(5), supplier: "원판 공급사 (가상)", note: "데모 예시" }, at(0, 7.6));
  // 문의 · 상담
  await run("inquiry.create", cust("B"), { subject: "다음 달 난간 물량 일정 문의", body: "청주 현장 2차분(약 40장) 일정 협의가 필요합니다. 통화 가능하신 시간 알려주세요." }, at(1, 17));
  await run("crm.log", "office", { customerId: cid.E, kind: "CALL", summary: "신규 거래처 — 월 2~3회 소량 창호 유리 발주 예정, 포털 사용 안내", done: true }, at(10, 14));
  // 개선 조치 1건 (가상) — 전후 비교 화면 예시
  await run("improve.add", "production", { cause: "TEMPERING", defectType: "DISTORTION", title: "강화로 냉각 노즐 청소 주기를 2주로", detail: "데모 예시입니다. 실제 설비 조치가 아닙니다.", startedOn: todaySeoul(at(30)) }, at(30, 9));
  // 원가 보정 제안 (종료 주문 표본으로) · 데모 KPI 기준값 1개
  await run("calibration.propose", "ceo", {}, at(0, 7));
  await run("kpi.baseline", "ceo", { kpiKey: "KPI3_QUOTE_LEAD_HOURS", periodFrom: todaySeoul(at(120)), periodTo: todaySeoul(at(90)), value: 26, sampleN: 30, method: "데모 기준값 — 실제 기준값은 현장 기록(견적 요청 접수~발송 시각)으로 측정해야 함", source: "DEMO" }, at(0, 7));
  await run("evidence.sync", "ceo", {}, now);
  // 지난 업무를 한꺼번에 만들었으므로, 어제 오전까지의 알림은 각자 읽은 것으로 둔다 (최근 일만 새 알림으로 보이게)
  await asSystem((tx) =>
    tx.query(
      `insert into notification_reads (company_id, member_id, notification_id, read_at)
         select n.company_id, m.id, n.id, n.created_at from notifications n join members m on m.company_id = n.company_id
          where n.company_id = $1 and n.created_at < $2 and ((n.audience = 'CUSTOMER' and m.customer_id = n.customer_id) or (n.audience <> 'CUSTOMER' and m.role <> 'customer'))
       on conflict do nothing`,
      [companyId, at(1, 9).toISOString()],
    ),
  );
  return { companyId, members };
}
