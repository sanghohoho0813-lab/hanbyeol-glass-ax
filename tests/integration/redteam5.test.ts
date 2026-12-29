/**
 * 5차 레드팀(2026-12-29)에서 찾은 결함의 재발 방지
 * ① 예전 백업을 읽는다 ② 우리가 어긴 약속은 거래처 요청이 뒤따라도 남는다 ③ 거래처가 보는 출하일이 화면마다 같다
 * ④ 원가 기록이 부족한 정산은 '실제 마진'에 들어가지 않는다 ⑤ 연습 기록이 실제 기록을 막지 않는다 ⑥ 코드·메모
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import { shipOutlook } from "@/lib/shared/quoteDates";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let sys: typeof import("@/server/context").asSystem;
let seq = 0;
const NOW = new Date("2026-11-30T11:00:00+09:00");
const TODAY = "2026-11-30";
function actor(key: string, dataClass: Actor["dataClass"] = "DEMO"): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass, mustChangePassword: false };
}
const q = async <T>(key: string, name: string, args: unknown = {}, cls?: Actor["dataClass"]) => (await K.executeQuery(R.queryByName(name)!, actor(key, cls), args, NOW)) as T;
const c = async <T>(key: string, name: string, args: unknown, cls?: Actor["dataClass"]) => (await K.executeCommand(R.commandByName(name)!, actor(key, cls), args, { idemKey: `r5-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now: NOW })).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => sys((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;
interface O {
  id: string;
  version: number;
  case_no: string;
  status: string;
  customer_id: string;
  promised_date: string;
  planned_ship_date: string | null;
  kpi_due_date: string | null;
}
const order = async (id: string) => (await rows<O>(`select id, version, case_no, status, customer_id, promised_date, planned_ship_date, kpi_due_date from orders where id = $1`, [id]))[0];
const changeDue = async (id: string, newDate: string, cause: "US" | "CUSTOMER", more: Record<string, unknown> = {}) =>
  c<{ stillLate: number; moved: number; shipmentsLeft: number; portalAccounts: number }>("office", "order.changeDue", { orderId: id, expectedVersion: (await order(id)).version, newDate, cause, agreed: true, reason: "통화로 합의", ...more });
const keyOf = (customerId: string) => Object.keys(ids.members).find((k) => ids.members[k].customerId === customerId)!;

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  sys = (await import("@/server/context")).asSystem;
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("납기 준수율: 우리가 어긴 약속은 지워지지 않는다", () => {
  it("우리 사정으로 미룬 뒤 거래처가 또 바꿔도 처음 약속일로 잰다", async () => {
    const o = (await rows<{ id: string }>(`select id from orders where status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION') order by case_no limit 1`))[0];
    await rows(`update orders set promised_date = '2026-12-02', kpi_due_date = null where id = $1`, [o.id]);
    await changeDue(o.id, "2026-12-10", "US");
    expect((await order(o.id)).kpi_due_date).toBe("2026-12-02");
    await changeDue(o.id, "2026-12-11", "CUSTOMER");
    expect((await order(o.id)).kpi_due_date, "거래처 요청이 우리 지연을 지우면 안 된다").toBe("2026-12-02");
    // 처음 약속일보다 앞당기면 새 날짜로 잰다
    await changeDue(o.id, "2026-12-01", "CUSTOMER");
    expect((await order(o.id)).kpi_due_date).toBeNull();
  });
  it("이미 지난 약속을 거래처 요청으로 바꿔도 '지킨 것'이 되지 않는다 · 지나기 전의 거래처 요청은 새 날짜로 잰다", async () => {
    const o = (await rows<{ id: string }>(`select id from orders where status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION') order by case_no desc limit 1`))[0];
    await rows(`update orders set promised_date = '2026-11-20', kpi_due_date = null where id = $1`, [o.id]);
    await changeDue(o.id, "2026-12-10", "CUSTOMER");
    expect((await order(o.id)).kpi_due_date).toBe("2026-11-20");
    await rows(`update orders set promised_date = '2026-12-10', kpi_due_date = null where id = $1`, [o.id]);
    await changeDue(o.id, "2026-12-15", "CUSTOMER");
    expect((await order(o.id)).kpi_due_date).toBeNull();
  });
  it("1년 넘게 남은 날짜(연도 오타)는 거절한다", async () => {
    const o = (await rows<{ id: string }>(`select id from orders where status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION') limit 1`))[0];
    await expect(changeDue(o.id, "2062-12-10", "US")).rejects.toThrow(/연도/);
  });
});

describe("거래처가 보는 출하일", () => {
  type P = { today: string; orders: ({ id: string } & Parameters<typeof shipOutlook>[0])[] };
  it("홈·거래 내역·주문 상세가 같은 판정을 한다", async () => {
    let n = 0;
    for (const key of Object.keys(ids.members).filter((k) => ids.members[k].role === "customer")) {
      const home = await q<P>(key, "portal.home");
      const hist = await q<P>(key, "portal.history");
      for (const o of home.orders) {
        const d = await q<{ order: P["orders"][number]; today: string }>(key, "portal.order", { orderId: o.id });
        const want = shipOutlook(d.order, d.today);
        expect(shipOutlook(o, home.today), "홈").toEqual(want);
        const h = hist.orders.find((x) => x.id === o.id);
        if (h) expect(shipOutlook(h, hist.today), "거래 내역").toEqual(want);
        n++;
      }
    }
    expect(n).toBeGreaterThan(3);
  });
  it("보류 중이면 날짜를 약속하지 않는다", async () => {
    const o = (await rows<O>(`select o.* from orders o join members m on m.customer_id = o.customer_id and m.active where o.status in ('SCHEDULED','IN_PRODUCTION') limit 1`))[0];
    await c("office", "order.hold", { orderId: o.id, expectedVersion: (await order(o.id)).version, hold: true, reason: "현장 공사 중단" });
    const d = await q<{ order: P["orders"][number]; today: string }>(keyOf(o.customer_id), "portal.order", { orderId: o.id });
    expect(shipOutlook(d.order, d.today)).toEqual({ kind: "HOLD", date: null });
    await c("office", "order.hold", { orderId: o.id, expectedVersion: (await order(o.id)).version, hold: false });
  });
  it("다 만든 주문: 앞당기면 '늦음'이라 하지 않고, 미루면 새 날짜만 보이며 잡아 둔 출하도 옮길 수 있다", async () => {
    const o = (await rows<O>(`select o.* from orders o where o.status = 'READY_TO_SHIP' limit 1`))[0];
    await rows(`update orders set promised_date = '2026-12-02', planned_ship_date = '2026-12-02', kpi_due_date = null where id = $1`, [o.id]);
    await rows(`delete from shipments where order_id = $1 and status = 'PLANNED'`, [o.id]);
    const key = keyOf(o.customer_id);
    const look = async () => {
      const d = await q<{ order: P["orders"][number]; today: string; shipments: { status: string; planned_date: string }[] }>(key, "portal.order", { orderId: o.id });
      return { ...shipOutlook(d.order, d.today), planned: d.shipments.filter((s) => s.status === "PLANNED").map((s) => s.planned_date) };
    };
    await changeDue(o.id, "2026-12-01", "CUSTOMER");
    expect((await look()).kind).toBe("OK");
    // 출하를 잡아 둔 채 거래처가 뒤로 미룬다
    const l = (await rows<{ id: string; n: number }>(`select id, passed_qty - shipped_qty as n from order_lines where order_id = $1 and passed_qty > shipped_qty limit 1`, [o.id]))[0];
    await c("office", "shipment.create", { orderId: o.id, plannedDate: "2026-12-01", lines: [{ orderLineId: l.id, qty: l.n }] });
    const left = await changeDue(o.id, "2026-12-22", "CUSTOMER");
    expect([left.moved, left.shipmentsLeft]).toEqual([0, 1]);
    expect(await look()).toMatchObject({ kind: "OK", date: "2026-12-22" });
    const moved = await changeDue(o.id, "2026-12-23", "CUSTOMER", { moveShipments: true });
    expect([moved.moved, moved.shipmentsLeft]).toEqual([1, 0]);
    expect(await look()).toEqual({ kind: "OK", date: "2026-12-23", planned: ["2026-12-23"] });
  });
  it("재질 코드가 아니라 이름으로 보인다 (주문·거래 내역·견적·견적서)", async () => {
    const o = (await rows<{ id: string; customer_id: string; rfq_id: string; quote_id: string }>(`select o.id, o.customer_id, o.rfq_id, o.quote_id from orders o join members m on m.customer_id = o.customer_id and m.active order by o.case_no limit 1`))[0];
    const key = keyOf(o.customer_id);
    const all = [await q(key, "portal.order", { orderId: o.id }), await q(key, "portal.history"), await q(key, "portal.rfq", { rfqId: o.rfq_id }), await q(key, "portal.docQuote", { quoteId: o.quote_id })];
    const texts = JSON.stringify(all, (k, v) => (["materialId", "spec", "plies"].includes(k) ? undefined : v)).match(/"(?:description|glass)":"[^"]*"/g)!;
    expect(texts.length).toBeGreaterThan(3);
    for (const t of texts) {
      expect(t).not.toMatch(/\b(?:CL|LI|LE|BR|GR)\d/);
      expect(t).toMatch(/mm/);
    }
  });
  it("문의 회신 초안도 보류 주문에 출하 예정일을 쓰지 않는다", async () => {
    const o = (await rows<O>(`select o.* from orders o join members m on m.customer_id = o.customer_id and m.active where o.status in ('SCHEDULED','IN_PRODUCTION') limit 1`))[0];
    await c("office", "order.hold", { orderId: o.id, expectedVersion: (await order(o.id)).version, hold: true, reason: "현장 공사 중단" });
    const inq = await c<{ inquiryId: string }>(keyOf(o.customer_id), "inquiry.create", { subject: "출하 언제 되나요", body: "출하 일정이 궁금합니다", caseNo: o.case_no });
    const r = await q<{ draft: { text: string } }>("office", "ai.run", { actionId: "INQUIRY_REPLY_DRAFT", targetId: inq.inquiryId });
    expect(r.draft.text).toContain("보류");
    expect(r.draft.text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    await c("office", "order.hold", { orderId: o.id, expectedVersion: (await order(o.id)).version, hold: false });
  });
});

describe("원가·수익성", () => {
  it("원판 원가가 빠진 정산은 '실제 마진'과 차이율에 들어가지 않는다", async () => {
    type P = { summary: { closed: number; usable: number; revenue: number; actual: number; ratio: number } };
    const a = (await q<P>("ceo", "profit.overview")).summary;
    const bad = await rows<{ order_id: string }>(`select order_id from order_closeouts limit 2`);
    const keep = await rows<{ order_id: string; actual: unknown; actual_cost: number }>(`select order_id, actual, actual_cost from order_closeouts where order_id = any($1)`, [bad.map((b) => b.order_id)]);
    await rows(`update order_closeouts set actual = jsonb_set(actual, '{missing}', '["재단 계획(원판 소비) 기록 없음"]'), actual_cost = 1 where order_id = any($1)`, [bad.map((b) => b.order_id)]);
    const b = (await q<P>("ceo", "profit.overview")).summary;
    expect(b.closed).toBe(a.closed);
    expect(b.usable).toBe(a.usable - 2);
    expect(b.revenue).toBeLessThan(a.revenue);
    expect(1 - b.actual / b.revenue, "1원짜리 원가가 마진을 부풀리지 않는다").toBeLessThan(1 - a.actual / a.revenue + 0.1);
    expect(b.ratio).toBeGreaterThan(0.5);
    for (const k of keep) await rows(`update order_closeouts set actual = $2::jsonb, actual_cost = $3 where order_id = $1`, [k.order_id, JSON.stringify(k.actual), k.actual_cost]);
  });
});

describe("연습 기록과 실제 기록", () => {
  it("연습 모드에서 만든 개선 조치는 연습 중에 보이고, 실제 조치 등록을 막지 않는다", async () => {
    const arg = { cause: "HANDLING", title: "적재대 고무 교체", startedOn: TODAY };
    await c("production", "improve.add", arg, "PRACTICE");
    type L = { dataClass: string; items: { title: string }[] };
    const practice = await q<L>("production", "improve.list", {}, "PRACTICE");
    expect([practice.dataClass, practice.items.map((x) => x.title)]).toEqual(["PRACTICE", ["적재대 고무 교체"]]);
    expect((await q<L>("production", "improve.list")).items.some((x) => x.title === arg.title)).toBe(false);
    await c("production", "improve.add", arg);
    await expect(c("production", "improve.add", arg)).rejects.toThrow(/이미 진행 중/);
  });
});

describe("품목 메모", () => {
  it("견적 요청에 적은 메모가 주문과 작업지시서까지 가고, 다시 주문해도 남는다", async () => {
    const l = (await rows<{ order_id: string; rfq_line_id: string; plan: string; line_no: number }>(`select ol.order_id, ol.rfq_line_id, ol.line_no, i.cut_plan_id as plan from order_lines ol join cut_plan_items i on i.order_line_id = ol.id limit 1`))[0];
    await rows(`update rfq_lines set note = '구멍 2개, 도면 참고' where id = $1`, [l.rfq_line_id]);
    const o = await q<{ lines: { line_no: number; note: string }[] }>("production", "order.detail", { orderId: l.order_id });
    expect(o.lines.find((x) => x.line_no === l.line_no)!.note).toBe("구멍 2개, 도면 참고");
    const w = await q<{ items: { order_id: string; line_no: number; note: string }[] }>("production", "doc.worksheet", { planId: l.plan });
    expect(w.items.find((x) => x.order_id === l.order_id && x.line_no === l.line_no)!.note).toBe("구멍 2개, 도면 참고");
    const r = await c<{ rfqId: string }>("office", "order.reorder", { orderId: l.order_id, clientKey: "reorder-note-1" });
    const notes = await rows<{ note: string }>(`select note from rfq_lines where rfq_id = $1`, [r.rfqId]);
    expect(notes.some((x) => /^재주문\(.+\) · 구멍 2개, 도면 참고$/.test(x.note))).toBe(true);
  });
});

/** 마지막에 둔다: 빈 DB로 바꿔 복원한다 */
describe("예전 백업", () => {
  it("나중에 생긴 표가 없는 백업을 읽고 복원한다 · 확인된 원가표가 '확인 전'으로 바뀌지 않는다", async () => {
    const B = await import("@/server/backup");
    const S = await import("@/server/sql");
    const M = await import("@/server/migrations");
    await rows(`update cost_params set source = 'COST_TABLE', base_source = 'COST_TABLE' where version_no = (select min(version_no) from cost_params)`);
    await c("ceo", "calibration.propose", {});
    const p = (await rows<{ id: string }>(`select id from calibration_proposals where status = 'PROPOSED' limit 1`))[0];
    if (p) await c("ceo", "calibration.decide", { proposalId: p.id, apply: true });
    const dump = await B.dumpCompany(ids.companyId);
    // 처음 형식의 표가 아닌 것은 모두 '나중 표'로 적혀 있어야 한다: 나중 표를 다 빼도 읽힌다
    // 새 표를 백업에 더했으면 이 숫자를 올리지 말고 LATER_TABLES에 적는다 (그래야 예전 백업을 읽는다)
    expect(B.BACKUP_TABLES.filter((t) => !B.isLaterTable(t))).toHaveLength(45);
    const old = JSON.parse(JSON.stringify(dump)) as typeof dump;
    for (const t of Object.keys(old.tables).filter(B.isLaterTable)) {
      delete old.tables[t as keyof typeof old.tables];
      delete old.counts[t];
      delete old.sha256[t];
    }
    expect(Object.keys(old.tables)).not.toContain("improvement_actions");
    for (const r of old.tables.cost_params!) delete (r as Record<string, unknown>).base_source;
    const { createHash } = await import("node:crypto");
    old.sha256.cost_params = createHash("sha256").update(JSON.stringify(old.tables.cost_params)).digest("hex");
    const back = B.unpackBackup(new Uint8Array(B.packBackup(old)));
    const fresh = await S.open("pglite:memory");
    await M.runMigrations(fresh);
    S.setDbForTest(fresh);
    const r = await B.restoreBackup(back);
    expect(r.companyId).toBe(ids.companyId);
    const active = (await rows<{ source: string; base_source: string }>(`select source, base_source from cost_params where active`))[0];
    expect(active.base_source).toBe("COST_TABLE");
    // 처음부터 있던 표가 빠지면 여전히 거절한다
    const cut = JSON.parse(JSON.stringify(dump)) as typeof dump;
    delete cut.tables.orders;
    delete cut.counts.orders;
    delete cut.sha256.orders;
    expect(() => B.unpackBackup(new Uint8Array(B.packBackup(cut)))).toThrow(/orders/);
  });
});
