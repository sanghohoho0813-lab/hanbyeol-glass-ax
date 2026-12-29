/**
 * 6차 독립 검토(원판 소요·발주)에서 나온 결함의 재발 방지 — 지적마다 하나씩
 * 기준: 미리 보여준 것과 실제로 한 것이 같다 · 같은 원판을 두 번 세지 않는다 · 약속일을 조용히 넘기지 않는다 · 잘못 적은 것은 되돌릴 수 있다
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import type { NeedSku } from "@/server/queries/material";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let ctx: typeof import("@/server/context");
let seq = 0;
const TODAY = "2026-11-30";
const NOW = new Date(`${TODAY}T11:00:00+09:00`);
const SKU = "CL6-3660x2440";
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = async <T>(key: string, name: string, args: unknown = {}) => (await K.executeQuery(R.queryByName(name)!, actor(key), args, NOW)) as T;
const c = async <T>(key: string, name: string, args: unknown) => (await K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `r6-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now: NOW })).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => ctx.asSystem((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;

type Late = { orderId: string; caseNo: string; due: string; ship: string | null }[];
interface Needs {
  skus: NeedSku[];
  waiting: { id: string; case_no: string; material_on: string; sheets: number; forecast_ship: string; late_days: number; ship_if_ordered: string | null; shared_with: string[] }[];
  purchases: { id: string; sku_id: string; version: number; left: number; data_class: string }[];
  noSheet: { id: string; case_no: string; pieces: number }[];
  toOrderSheets: number;
}
type BoardOrder = { id: string; case_no: string; status: string; forecast_ship: string | null; late: boolean; no_sheet: number; sheets_to_order: number };
const needs = () => q<Needs>("production", "material.needs");
const board = async () => (await q<{ orders: BoardOrder[]; plans: { id: string; plan_no: string; short_now: number }[] }>("ceo", "prod.board"));
const skuOf = (n: Needs, id = SKU) => n.skus.find((s) => s.skuId === id)!;
const orderRow = async (id: string) => (await rows<{ case_no: string; version: number; planned_ship_date: string | null; promised_date: string }>(`select case_no, version, planned_ship_date, promised_date from orders where id = $1`, [id]))[0];

/** 확정 주문을 하나 만든다: 전화 접수 → 계산 → 승인·발송 → 발주 확정. 약속일은 시험 조건에 맞게 맞춘다 */
async function order(o: { qty: number; due: string; widthMm?: number; heightMm?: number }): Promise<string> {
  const customerId = ids.members.custA.customerId!;
  const line = { kind: "TEMPERED", plies: [{ materialId: "CL6", process: "TEMPER" }], widthMm: o.widthMm ?? 1900, heightMm: o.heightMm ?? 2300, qty: o.qty, edge: "SEAMED" };
  const r = await c<{ rfqId: string }>("office", "rfq.submit", { customerId, channel: "PHONE", clientKey: `r6-order-${++seq}`, lines: [line] });
  const v = (await rows<{ version: number }>(`select version from rfqs where id = $1`, [r.rfqId]))[0].version;
  await c("office", "quote.compute", { rfqId: r.rfqId, expectedVersion: v });
  const quote = async () => (await rows<{ id: string; version: number }>(`select id, version from quotes where rfq_id = $1 order by revision desc limit 1`, [r.rfqId]))[0];
  const a = await quote();
  await c("ceo", "quote.approve", { quoteId: a.id, expectedVersion: a.version, send: true, hypothesisAck: true });
  const { orderId } = await c<{ orderId: string }>("custA", "order.confirm", { quoteId: a.id });
  await rows(`update orders set promised_date = $2 where id = $1`, [orderId, o.due]);
  return orderId;
}
/** 시험 규격의 재고를 정확히 n장 남긴다 (다른 재질은 건드리지 않는다) */
async function setStock(n: number) {
  const s = skuOf(await needs());
  if (s.available !== n) await c("production", "inventory.adjust", { skuId: SKU, delta: n - s.available, reason: "시험: 재고 맞추기" });
}
const reschedule = () => c<{ late: Late }>("production", "schedule.recompute", {});

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  ctx = await import("@/server/context");
  ids = await seedDemo(new Date(`${TODAY}T09:00:00+09:00`));
}, 600_000);

describe("원판 소요 — 함께 보는 모든 화면이 같은 배분을 쓴다", () => {
  let big = "";
  let small = "";
  beforeAll(async () => {
    // 이 시험은 투명 6mm만 본다: 시드의 같은 재질 주문을 멈춰 두고, 두 주문으로 조건을 만든다
    await rows(`update orders set status = 'ON_HOLD', status_before_hold = status where status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION')`);
    big = await order({ qty: 6, due: "2026-12-20" }); // 6장
    small = await order({ qty: 3, due: "2026-12-22" }); // 3장
  }, 200_000);

  it("긴급 미리보기 = 실제로 바꾼 결과 (원판도 다시 나눈다)", async () => {
    await setStock(6);
    await reschedule();
    const n = await needs();
    expect(n.waiting.map((w) => w.id)).toEqual([small]); // 급한 큰 주문이 재고 6장을 쓴다
    const pre = await q<{ before: { shipDate: string }; after: { shipDate: string }; impacts: { id: string; after: string }[] }>("ceo", "schedule.rushPreview", { orderId: small });
    expect(pre.after.shipDate < pre.before.shipDate, `${pre.after.shipDate} < ${pre.before.shipDate}`).toBe(true);
    expect(pre.impacts.map((x) => x.id)).toContain(big); // 원판을 내준 주문이 늦어지는 것까지 보여준다
    await c("production", "order.setPriority", { orderId: small, expectedVersion: (await orderRow(small)).version, priority: 0, reason: "시험: 긴급" });
    expect((await orderRow(small)).planned_ship_date).toBe(pre.after.shipDate);
    expect((await orderRow(big)).planned_ship_date).toBe(pre.impacts.find((x) => x.id === big)!.after);
    const b = await board();
    for (const id of [big, small]) expect(b.orders.find((x) => x.id === id)!.forecast_ship).toBe((await orderRow(id)).planned_ship_date);
    await c("production", "order.setPriority", { orderId: small, expectedVersion: (await orderRow(small)).version, priority: 5, reason: "시험: 되돌림" });
  });

  it("어차피 기다릴 큰 주문이 재고를 붙잡아 작은 주문까지 늦추지 않는다", async () => {
    await setStock(4); // 큰 주문(6장)은 어차피 발주를 기다린다 → 4장으로 작은 주문(3장)을 먼저 만든다
    await reschedule();
    const n = await needs();
    expect(n.waiting.map((w) => w.id)).toEqual([big]);
    expect(n.toOrderSheets).toBe(5);
  });

  it("먼 뒤에 나갈 주문이 재고를 잡고 있어도, 순서를 바꾸면 되는 견적을 '불가'라고 하지 않는다", async () => {
    await setStock(9);
    await rows(`update orders set promised_date = '2027-02-26' where id = any($1)`, [[big, small]]);
    const r = await c<{ rfqId: string }>("office", "rfq.submit", { customerId: ids.members.custA.customerId, channel: "PHONE", clientKey: `r6-quote-${++seq}`, requestedDate: "2026-12-04", lines: [{ kind: "TEMPERED", plies: [{ materialId: "CL6", process: "TEMPER" }], widthMm: 1900, heightMm: 2300, qty: 2, edge: "SEAMED" }] });
    await c("office", "quote.compute", { rfqId: r.rfqId, expectedVersion: (await rows<{ version: number }>(`select version from rfqs where id = $1`, [r.rfqId]))[0].version });
    const x = (await rows<{ result: { schedule: { keepPlan: { shipDate: string }; reprioritized: { shipDate: string } }; decision: { reasons: { code: string }[] } } }>(`select qc.result from quote_costings qc join quotes q on q.id = qc.quote_id where q.rfq_id = $1`, [r.rfqId]))[0].result;
    expect(x.schedule.keepPlan.shipDate > "2026-12-04").toBe(true); // 줄 끝에 서면 발주를 기다린다
    expect(x.schedule.reprioritized.shipDate <= "2026-12-04", x.schedule.reprioritized.shipDate).toBe(true);
    expect(x.decision.reasons.map((y) => y.code)).toContain("DATE_REPRIORITIZE");
    expect(x.decision.reasons.map((y) => y.code)).not.toContain("DATE_INFEASIBLE");
    await rows(`update orders set promised_date = '2026-12-20' where id = $1`, [big]);
    await rows(`update orders set promised_date = '2026-12-22' where id = $1`, [small]);
  });

  it("늦게 들어올 발주를 기다릴 때는, 오늘 따로 발주하면 언제 나가는지도 함께 보여준다", async () => {
    await setStock(6);
    const p = await c<{ purchaseId: string }>("office", "purchase.order", { skuId: SKU, qty: 3, expectedOn: "2027-01-20" });
    const w = (await needs()).waiting.find((x) => x.id === small)!;
    expect(w).toMatchObject({ sheets: 0, material_on: "2027-01-20" });
    expect(w.ship_if_ordered! < w.forecast_ship).toBe(true);
    await c("office", "purchase.cancel", { purchaseId: p.purchaseId, expectedVersion: 1, reason: "시험 정리" });
  });
});

describe("약속일을 조용히 넘기지 않는다", () => {
  it("원판이 늦어져 약속일을 넘기게 되면 그 자리에서 알려주고, 내부 담당자에게 알림을 보낸다 (거래처에는 보내지 않는다)", async () => {
    await setStock(0);
    const o = await order({ qty: 2, due: "2026-12-15", widthMm: 1850 });
    await rows(`update orders set priority = 1 where id = $1`, [o]);
    const p = await c<{ purchaseId: string; late: Late }>("office", "purchase.order", { skuId: SKU, qty: 2, expectedOn: "2026-12-03" });
    expect(p.late.map((x) => x.orderId)).not.toContain(o);
    const no = (await orderRow(o)).case_no;
    const u = await c<{ late: Late }>("production", "purchase.update", { purchaseId: p.purchaseId, expectedVersion: 1, expectedOn: "2026-12-28", reason: "공급사 지연" });
    expect(u.late.find((x) => x.orderId === o)).toMatchObject({ caseNo: no, due: "2026-12-15" });
    const list = JSON.stringify(await q("office", "ax.notifications", {}));
    expect(list).toContain("약속일을 넘기게 됐습니다");
    expect(list).toContain("원판 입고 예정일 변경");
    expect(JSON.stringify(await q("custA", "portal.notifications", {}))).not.toContain("약속일을 넘기게");
    expect(JSON.stringify(await q("custA", "portal.order", { orderId: o }))).not.toMatch(/ORDER_LATE_RISK|공급사 지연|원판 입고/);
    // 이미 넘긴 주문은 계산할 때마다 다시 알리지 않는다
    expect((await reschedule()).late.map((x) => x.orderId)).not.toContain(o);
    await c("office", "purchase.cancel", { purchaseId: p.purchaseId, expectedVersion: 2, reason: "시험 정리" });
    await rows(`update orders set status = 'CANCELLED' where id = $1`, [o]);
  });

  it("맞는 원판 규격이 없으면 '문제 없음'이 아니라 없다고 말하고, 지어낸 출하일을 거래처에 보이지 않는다", async () => {
    await rows(`update sheet_skus set active = false where material_id = 'CL6'`);
    const r = await reschedule();
    expect(r.late.map((x) => x.ship)).toContain(null);
    const n = await needs();
    expect(new Set(n.noSheet.map((x) => x.id)).size).toBeGreaterThanOrEqual(1);
    const target = n.noSheet[0].id;
    const row = (await board()).orders.find((x) => x.id === target)!;
    expect(row).toMatchObject({ forecast_ship: null, late: true });
    expect(row.no_sheet).toBeGreaterThan(0);
    expect((await orderRow(target)).planned_ship_date).toBeNull();
    expect((await rows<{ n: number }>(`select count(*)::int as n from production_jobs where order_id = $1 and status = 'PLANNED'`, [target]))[0].n).toBe(0);
    const dash = await q<{ insights: { title: string }[] }>("ceo", "ax.dashboard");
    expect(dash.insights.some((x) => x.title.startsWith("맞는 원판 규격이 없는 주문"))).toBe(true);
    const d = await q<{ forecast: { ship: string | null; noSheet: number } }>("office", "order.detail", { orderId: target });
    expect(d.forecast.ship).toBeNull();
    await rows(`update sheet_skus set active = true where id = $1`, [SKU]);
    await reschedule();
    expect((await orderRow(target)).planned_ship_date).not.toBeNull();
  });
});

describe("입고 기록 — 두 번 세지 않고, 잘못 적으면 되돌린다", () => {
  const recv = (more: Record<string, unknown>) => c<{ lotId: string; purchaseLeft: number | null }>("production", "inventory.receive", { skuId: SKU, lotNo: `R6-${++seq}`, receivedOn: TODAY, qty: 1, ...more });

  it("들어올 발주가 있으면 어느 발주인지 고르거나 '무관'이라고 말해야 한다 · 발주보다 많으면 확인을 받는다", async () => {
    const p = await c<{ purchaseId: string }>("office", "purchase.order", { skuId: SKU, qty: 4, expectedOn: "2026-12-03" });
    await expect(recv({ qty: 4 })).rejects.toThrow(/들어올 발주가 1건\(4장\)/);
    const before = skuOf(await needs());
    await recv({ qty: 1, noPurchase: true });
    expect(skuOf(await needs())).toMatchObject({ onHand: before.onHand + 1, incoming: 4 });
    await expect(recv({ qty: 5, purchaseId: p.purchaseId })).rejects.toThrow(/남은 것은 4장인데 5장/);
    await recv({ qty: 5, purchaseId: p.purchaseId, over: true });
    // 두 사람이 같은 차를 적으면 — 다시 적으라고 하지 않고 확인하라고 한다
    await expect(recv({ qty: 4, purchaseId: p.purchaseId })).rejects.toThrow(/다른 사람이 같은 입고를 먼저 적었는지/);
  });

  it("앞날 입고는 재고로 적지 않는다", async () => {
    await expect(recv({ receivedOn: "2026-12-01", noPurchase: true })).rejects.toThrow(/오늘까지만/);
  });

  it("입고 취소: 재고·발주·출하 예정일이 입고 전으로 돌아가고, 기록은 남고, 같은 LOT 번호로 다시 적을 수 있다", async () => {
    const p = await c<{ purchaseId: string }>("office", "purchase.order", { skuId: SKU, qty: 3, expectedOn: "2026-12-03", supplier: "시험 공급사" });
    const before = skuOf(await needs());
    const lot = `R6-UNDO-${++seq}`;
    const a = await recv({ lotNo: lot, qty: 3, purchaseId: p.purchaseId });
    expect((await needs()).purchases.some((x) => x.id === p.purchaseId)).toBe(false);
    expect((await rows<{ supplier: string }>(`select supplier from sheet_lots where id = $1`, [a.lotId]))[0].supplier).toBe("시험 공급사"); // 발주에 적은 공급사를 다시 묻지 않는다
    await expect(c("custA", "inventory.cancelReceipt", { lotId: a.lotId, reason: "권한 시험" })).rejects.toThrow(/권한/);
    await c("production", "inventory.cancelReceipt", { lotId: a.lotId, reason: "수량 오타" });
    expect(skuOf(await needs())).toMatchObject({ onHand: before.onHand, incoming: before.incoming });
    expect((await needs()).purchases.find((x) => x.id === p.purchaseId)).toMatchObject({ left: 3 });
    const inv = await q<{ lots: { id: string; cancelled_at: string | null; cancel_reason: string }[] }>("production", "inventory.overview");
    expect(inv.lots.find((l) => l.id === a.lotId)).toMatchObject({ cancel_reason: "수량 오타" });
    expect(inv.lots.find((l) => l.id === a.lotId)!.cancelled_at).toBeTruthy();
    await expect(c("production", "inventory.cancelReceipt", { lotId: a.lotId, reason: "두 번 취소" })).rejects.toThrow(/이미 취소/);
    await recv({ lotNo: lot, qty: 2, purchaseId: p.purchaseId });
    await expect(recv({ lotNo: lot, qty: 1, purchaseId: p.purchaseId })).rejects.toThrow(/LOT/);
    // 장부는 맞는다: 이동 기록의 합 = 재고
    const sum = (await rows<{ n: number }>(`select coalesce(sum(d_on_hand),0)::int as n from inventory_moves where sku_id = $1`, [SKU]))[0].n;
    expect(skuOf(await needs()).onHand).toBe(Number(sum));
    await c("office", "purchase.cancel", { purchaseId: p.purchaseId, expectedVersion: (await needs()).purchases.find((x) => x.id === p.purchaseId)!.version, reason: "시험 정리" });
  });

  it("계획이 이미 잡은 원판의 입고는 취소하지 못한다", async () => {
    await setStock(0);
    const a = await recv({ qty: 3, noPurchase: true });
    await rows(`insert into inventory_moves (id, company_id, sku_id, kind, d_on_hand, d_reserved, ref_type, ref_id, note) values ('mov_r6hold01', $1, $2, 'RESERVE', 0, 1, 'cut_plan', 'pln_x', '시험')`, [ids.companyId, SKU]);
    await expect(c("production", "inventory.cancelReceipt", { lotId: a.lotId, reason: "예약된 뒤 취소" })).rejects.toThrow(/생산계획이 잡고 있어/);
    await rows(`delete from inventory_moves where id = 'mov_r6hold01'`).catch(() => {});
  });
});

describe("재고가 바뀌면 출하 예정일도 따라간다", () => {
  let o = "";
  beforeAll(async () => {
    await setStock(0);
    o = await order({ qty: 1, due: "2026-12-24", widthMm: 1850 });
    await rows(`update orders set priority = 0 where id = $1`, [o]);
    await reschedule();
  }, 100_000);
  const ship = async () => (await orderRow(o)).planned_ship_date!;

  it("잔재를 등록하면 당겨지고, 폐기하면 다시 늦어진다", async () => {
    const wait = await ship();
    const rem = await c<{ remnantId: string }>("production", "remnant.add", { materialId: "CL6", widthMm: 2000, heightMm: 2400, location: "시험" });
    expect((await ship()) < wait).toBe(true);
    await c("production", "remnant.scrap", { remnantId: rem.remnantId, expectedVersion: 1, reason: "시험 폐기" });
    expect(await ship()).toBe(wait);
  });

  it("원판 재고를 이관하면 당겨지고, 되돌리면 다시 늦어진다 · 같은 규격의 들어올 발주가 있으면 알려준다", async () => {
    const wait = await ship();
    const p = await c<{ purchaseId: string }>("office", "purchase.order", { skuId: SKU, qty: 1, expectedOn: "2026-12-10" });
    const r = await c<{ batchId: string; created: number; openPurchases: number }>("office", "import.commit", { kind: "SHEET_STOCK", fileName: "재고.csv", rows: [{ material: "CL6", widthMm: "3660", heightMm: "2440", qty: "3", lotNo: "IMP-R6" }] });
    expect(r).toMatchObject({ created: 1, openPurchases: 1 });
    expect((await ship()) < wait).toBe(true);
    await c("office", "import.revert", { batchId: r.batchId, expectedVersion: 1, reason: "시험 되돌리기" });
    expect((await ship()) >= wait).toBe(true);
    await c("office", "purchase.cancel", { purchaseId: p.purchaseId, expectedVersion: 1, reason: "시험 정리" });
  });
});

describe("추천을 따랐는지 — 원판 발주도 '실행함'으로 잡는다", () => {
  it("'원판 발주 필요' 추천을 보고 발주하면 그 추천이 실행으로 기록된다", async () => {
    await setStock(0);
    const o = await order({ qty: 2, due: "2026-12-01", widthMm: 1860 });
    const { missionCandidates } = await import("@/server/domain/evidence");
    const m = (await ctx.asSystem((tx) => missionCandidates(tx, "production", TODAY, ids.members.production.id, NOW))).find((x) => x.kind === "LATE_RISK" && x.targetId === o)!;
    expect(m.reason).toMatch(/12월\s1일\s\(화\).*장 발주 필요/);
    expect(m.route).toBe("/ax/optimize?tab=needs");
    await rows(
      `insert into coach_missions (id, company_id, member_id, day, kind, target_type, target_id, case_no, title, reason, expected_effect, route, verify_event, status, data_class, shown_at) values ('msn_r6late1',$1,$2,$3,$4,$5,$6,$7,'t','t','t',$8,$9,'SHOWN','DEMO',$10)`,
      [ids.companyId, ids.members.production.id, TODAY, m.kind, m.targetType, m.targetId, m.caseNo, m.route, m.verifyEvent, `${TODAY}T10:00:00+09:00`],
    );
    const n = skuOf(await needs());
    const sku = n.orders.some((x) => x.id === o) ? SKU : (await needs()).skus.find((s) => s.orders.some((x) => x.id === o))!.skuId;
    await c("production", "purchase.order", { skuId: sku, qty: skuOf(await needs(), sku).toOrder, expectedOn: "2026-12-02" });
    expect((await rows<{ status: string }>(`select status from coach_missions where id = 'msn_r6late1'`))[0].status).toBe("VERIFIED");
  });
});
