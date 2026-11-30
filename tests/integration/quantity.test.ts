/**
 * 부분 생산·부분 출하·잔여 주문·추가 생산(재제작) 정합성 — 무작위 업무 순서로 불변식 검사
 *
 * 품목: 단판 강화 · 같은 재질 강화 2판 접합 · 서로 다른 재질(로이+투명) 강화 접합
 * 무작위 단계(시드 고정): 계획 · 작업 지시 · 부분 재단(불량 포함) · 강화(판 단위 불량) · 접합(불량) · 부분 검사(불합격) · 부분 출하 · 인수
 * 매 단계 후: 저장된 수량 = 기록으로 다시 계산한 수량 · 수량 불변식 · 열린 계획 ≤ 재단 필요 · 재고 원장 음수 없음 · 출하 줄 합계 = 출하 수량
 * 마지막: 남은 일을 모두 정상 처리하면 주문 수량만큼 정확히 합격·출하·인수되고 종료(원가 정산)된다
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
let LQ: typeof import("@/lib/engine/lineQty");
const NOW = new Date("2026-11-30T15:00:00+09:00");
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
let seq = 0;
const c = <T = unknown>(key: string, name: string, args: unknown) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `qt-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now: NOW }).then((r) => r.result as T);
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));
const ver = async (t: string, id: string) => (await sys<{ version: number }>(`select version from ${t} where id = $1`, [id]))[0].version;

function prng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const LINES = [
  { kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 600, heightMm: 900, qty: 6, edge: "FLAT_POLISH", label: "단판 강화" },
  { kind: "LAMINATED", plies: [{ materialId: "CL6", process: "TEMPER" }, { materialId: "CL6", process: "TEMPER" }], interlayer: "PVB_076", widthMm: 800, heightMm: 1000, qty: 4, edge: "FLAT_POLISH", label: "같은 재질 접합" },
  { kind: "LAMINATED", plies: [{ materialId: "LE6", process: "TEMPER" }, { materialId: "CL6", process: "TEMPER" }], interlayer: "PVB_076", widthMm: 700, heightMm: 900, qty: 3, edge: "FLAT_POLISH", label: "로이+투명 접합" },
];

async function newOrder(tag: string): Promise<string> {
  const r = await c<{ rfqId: string }>("custA", "rfq.submit", { clientKey: `qt-${tag}-${Date.now()}`, siteName: `수량 시험 ${tag}`, lines: LINES });
  await c("office", "quote.compute", { rfqId: r.rfqId });
  const q = (await sys<{ id: string; version: number }>(`select id, version from quotes where rfq_id = $1 order by revision desc limit 1`, [r.rfqId]))[0];
  const verdict = (await sys<{ verdict: string }>(`select verdict from quote_costings where quote_id = $1`, [q.id]))[0].verdict;
  expect(verdict).not.toBe("BLOCKED");
  await c("ceo", "quote.approve", { quoteId: q.id, expectedVersion: q.version, send: true });
  await c("custA", "quote.accept", { quoteId: q.id, expectedVersion: await ver("quotes", q.id) });
  return (await c<{ orderId: string }>("custA", "order.confirm", { quoteId: q.id })).orderId;
}

type Line = import("@/server/domain/common").OrderLineRow;
async function state(orderId: string) {
  const lines = await sys<Line>(`select * from order_lines where order_id = $1 order by line_no`, [orderId]);
  const results = await sys<{ stage: string; lines: { orderLineId: string; good: number; defect: number; materialId?: string | null; plies?: boolean }[] }>(`select stage, lines from production_results where order_id = $1 and status = 'ACTIVE'`, [orderId]);
  const insps = await sys<{ lines: { orderLineId: string; passed: number; failed: number }[] }>(`select lines from inspections where order_id = $1 and status = 'ACTIVE'`, [orderId]);
  const ships = await sys<{ id: string; status: string; version: number; lines: { orderLineId: string; qty: number }[] }>(`select id, status, version, lines from shipments where order_id = $1`, [orderId]);
  const open = await C.asSystem((tx) => CM.plannedOpenUnits(tx));
  const order = (await sys<{ status: string; customer_stage: string }>(`select status, customer_stage from orders where id = $1`, [orderId]))[0];
  return { lines, results, insps, ships, open, order };
}

async function checkInvariants(orderId: string, step: string) {
  const s = await state(orderId);
  for (const l of s.lines) {
    const shipped = s.ships.filter((x) => ["DISPATCHED", "DELIVERED"].includes(x.status)).reduce((t, x) => t + x.lines.filter((y) => y.orderLineId === l.id).reduce((u, y) => u + y.qty, 0), 0);
    const delivered = s.ships.filter((x) => x.status === "DELIVERED").reduce((t, x) => t + x.lines.filter((y) => y.orderLineId === l.id).reduce((u, y) => u + y.qty, 0), 0);
    const q = CM.lineQtyOf(l, s.results, s.insps, shipped);
    // 저장된 수량 = 기록으로 다시 계산한 수량 (SSOT)
    expect({ cut: l.cut_qty, tempered: l.tempered_qty, laminated: l.laminated_qty, passed: l.passed_qty, failed: l.failed_qty, shipped: l.shipped_qty }, `${step} L${l.line_no} 저장값`).toEqual({ cut: q.cutUnits, tempered: q.needsTemper ? q.temperedUnits : 0, laminated: q.lamGood, passed: q.passed, failed: q.failedTotal, shipped });
    const planned: Record<string, number> = {};
    for (const m of q.mats) planned[m] = s.open.get(`${l.id}|${m}`) ?? 0;
    expect(LQ.lineViolations(q, { delivered, planned }), `${step} L${l.line_no}`).toEqual([]);
  }
  const inv = await sys<{ sku_id: string; on_hand: number; reserved: number }>(`select sku_id, sum(d_on_hand)::int as on_hand, sum(d_reserved)::int as reserved from inventory_moves group by sku_id`);
  for (const r of inv) {
    expect(r.on_hand, `${step} 재고 ${r.sku_id}`).toBeGreaterThanOrEqual(0);
    expect(r.reserved).toBeGreaterThanOrEqual(0);
    expect(r.on_hand - r.reserved, `${step} 가용 ${r.sku_id}`).toBeGreaterThanOrEqual(0);
  }
  return s;
}

/** 가능한 다음 업무 하나 실행 (bad = 불량·부분 처리를 섞을지) */
async function step(orderId: string, rnd: () => number, bad: boolean): Promise<string | null> {
  const s = await state(orderId);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const qs = s.lines.map((l) => ({ l, q: CM.lineQtyOf(l, s.results, s.insps, l.shipped_qty) }));
  const plans = await sys<{ id: string; status: string; material_id: string }>(`select p.id, p.status, p.material_id from cut_plans p where p.order_ids ? $1 and p.status in ('PLANNED','RELEASED')`, [orderId]);
  const loads = await sys<{ id: string; version: number; material_id: string }>(`select f.id, f.version, p.material_id from furnace_loads f join cut_plans p on p.id = f.cut_plan_id where p.order_ids ? $1 and f.status = 'PLANNED' and p.status = 'CUT'`, [orderId]);
  const actions: (() => Promise<string>)[] = [];
  const needPlan = qs.some(({ l, q }) => q.mats.some((m) => (q.needCut[m] ?? 0) - (s.open.get(`${l.id}|${m}`) ?? 0) > 0));
  if (needPlan && !plans.length) actions.push(async () => (await c("production", "plan.build", { orderIds: [orderId] }), "계획"));
  for (const p of plans.filter((x) => x.status === "PLANNED")) actions.push(async () => (await c("production", "plan.release", { planId: p.id, expectedVersion: await ver("cut_plans", p.id) }), `작업지시 ${p.material_id}`));
  for (const p of plans.filter((x) => x.status === "RELEASED"))
    actions.push(async () => {
      const items = await sys<{ order_line_id: string; pieces: number }>(`select order_line_id, pieces from cut_plan_items where cut_plan_id = $1`, [p.id]);
      const lines = items.map((i) => {
        const skip = bad && rnd() < 0.3 ? 1 : 0;
        const defect = bad && rnd() < 0.4 ? Math.min(1, i.pieces - skip) : 0;
        return { orderLineId: i.order_line_id, good: Math.max(0, i.pieces - skip - defect), defect };
      });
      await c("production", "plan.cutDone", { planId: p.id, expectedVersion: await ver("cut_plans", p.id), lines, workMinutes: 30 });
      return `재단 ${p.material_id} ${JSON.stringify(lines.map((x) => [x.good, x.defect]))}`;
    });
  for (const ld of loads)
    actions.push(async () => {
      // 실제 적재: 계획된 판 중 지금 재단되어 있는 판까지만 (재단이 덜 됐거나 불량이면 적게) · 판 단위 불량
      const items = await sys<{ order_line_id: string; pieces: number }>(`select order_line_id, pieces from furnace_load_items where load_id = $1`, [ld.id]);
      if (!bad || rnd() < 0.4) {
        await c("production", "load.done", { loadId: ld.id, expectedVersion: ld.version });
        return "강화(기본: 있는 판 전량 양품)";
      }
      const lines = items
        .map((i) => {
          const q = qs.find((x) => x.l.id === i.order_line_id)!.q;
          const m = ld.material_id;
          const avail = Math.min(i.pieces, q.temperCap[m] ?? 0);
          const defect = avail > 0 && rnd() < 0.35 ? 1 : 0;
          return { orderLineId: i.order_line_id, good: avail - defect, defect, materialId: m };
        })
        .filter((l) => l.good + l.defect > 0);
      if (!lines.length) {
        await c("production", "load.done", { loadId: ld.id, expectedVersion: ld.version });
        return "강화(기본)";
      }
      await c("production", "load.done", { loadId: ld.id, expectedVersion: ld.version, lines });
      return `강화(판) ${JSON.stringify(lines.map((x) => [x.good, x.defect]))}`;
    });
  // 계획 없이 강화 대기 중인 재제작분은 수기 실적으로 (재단은 끝났는데 적재가 없는 판)
  for (const { l, q } of qs.filter(({ q }) => q.laminated && q.lamCap > 0))
    actions.push(async () => {
      const n = 1 + Math.floor(rnd() * q.lamCap);
      const defect = bad && rnd() < 0.3 ? 1 : 0;
      await c("production", "result.record", { orderId, stage: "LAMINATE", lines: [{ orderLineId: l.id, good: n - defect, defect }] });
      return `접합 L${l.line_no} ${n - defect}/${defect}`;
    });
  for (const { l, q } of qs.filter(({ q }) => q.inspectable > 0))
    actions.push(async () => {
      const n = 1 + Math.floor(rnd() * q.inspectable);
      const failed = bad && rnd() < 0.35 ? 1 : 0;
      await c("production", "inspection.record", { orderId, lines: [{ orderLineId: l.id, passed: n - failed, failed, defects: failed ? [{ type: "SCRATCH", cause: "HANDLING", qty: 1 }] : [] }] });
      return `검사 L${l.line_no} ${n - failed}/${failed}`;
    });
  const shippable = qs.filter(({ q }) => q.shippable > 0);
  if (shippable.length)
    actions.push(async () => {
      const lines = shippable.map(({ l, q }) => ({ orderLineId: l.id, qty: bad ? 1 + Math.floor(rnd() * q.shippable) : q.shippable }));
      const sh = await c<{ shipmentId: string }>("office", "shipment.create", { orderId, plannedDate: "2026-11-30", lines });
      await c("office", "shipment.dispatch", { shipmentId: sh.shipmentId, expectedVersion: await ver("shipments", sh.shipmentId), vehicle: "1톤", driver: "기사", deliveryCost: 30000 });
      return `출하 ${JSON.stringify(lines.map((x) => x.qty))}`;
    });
  for (const sh of s.ships.filter((x) => x.status === "DISPATCHED")) actions.push(async () => (await c("custA", "shipment.deliver", { shipmentId: sh.id, expectedVersion: sh.version, receivedBy: "현장" }), "인수"));
  if (!actions.length) return null;
  return pick(actions)();
}

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  CM = await import("@/server/domain/common");
  LQ = await import("@/lib/engine/lineQty");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
  // 무작위 시험이 원판 부족으로 막히지 않게 재고 보충 (대표 입고 · 기준 단가)
  for (const sku of ["CL8-3660x2440", "CL6-3660x2440", "LE6-3660x2440"]) await c("ceo", "inventory.receive", { skuId: sku, lotNo: `QT-${sku}`, receivedOn: "2026-11-30", qty: 60 });
}, 600_000);

describe("무작위 업무 순서에서도 수량이 맞는다", () => {
  // 기본 3개 시드 · 더 넓게 돌릴 때: QT_SEEDS=20 npx vitest run tests/integration/quantity.test.ts
  const extra = Number(process.env.QT_SEEDS ?? 0);
  for (const seed of [11, 29, 47, ...Array.from({ length: extra }, (_, i) => 1000 + i * 7)]) {
    it(`시드 ${seed}: 불량·부분 처리 섞어 진행 → 남은 일 정상 처리 → 주문 수량만큼 정확히 출하·인수·종료`, async () => {
      const orderId = await newOrder(String(seed));
      const rnd = prng(seed);
      const log: string[] = [];
      for (let i = 0; i < 45; i++) {
        const did = await step(orderId, rnd, true);
        if (!did) break;
        log.push(did);
        await checkInvariants(orderId, `시드${seed} #${i} ${did}`);
      }
      // 남은 일 정상 처리 (불량 없이)
      for (let i = 0; i < 80; i++) {
        const s = await state(orderId);
        if (s.order.status === "CLOSED") break;
        const did = await step(orderId, rnd, false);
        if (!did) break;
        log.push(`정상: ${did}`);
        await checkInvariants(orderId, `시드${seed} 마무리 #${i} ${did}`);
      }
      const end = await state(orderId);
      if (end.order.status !== "CLOSED") {
        const plansLeft = await sys(`select plan_no, status, material_id, metrics->'shortageSheets' as short from cut_plans where order_ids ? $1 order by created_at`, [orderId]);
        const loadsLeft = await sys(`select f.load_no, f.status, p.status as plan_status from furnace_loads f join cut_plans p on p.id = f.cut_plan_id where p.order_ids ? $1`, [orderId]);
        const qsum = end.lines.map((l) => ({ L: l.line_no, ...JSON.parse(JSON.stringify(CM.lineQtyOf(l, end.results, end.insps, l.shipped_qty))) }));
        console.log(JSON.stringify({ status: end.order.status, log: log.slice(-12), plansLeft, loadsLeft, qsum: qsum.map((x) => ({ L: x.L, needCut: x.needCut, cutGood: x.cutGood, temperCap: x.temperCap, lamCap: x.lamCap, inspectable: x.inspectable, shippable: x.shippable, passed: x.passed, shipped: x.shipped })) }, null, 1));
      }
      expect(end.order.status, log.slice(-8).join("\n")).toBe("CLOSED");
      for (const l of end.lines) {
        expect(l.passed_qty, `L${l.line_no}`).toBe(l.qty);
        expect(l.shipped_qty, `L${l.line_no}`).toBe(l.qty);
      }
      expect((await sys(`select 1 from order_closeouts where order_id = $1`, [orderId])).length).toBe(1);
      // 무작위 단계에서 불량이 실제로 생겼는지 (시험이 정상 경로만 돈 게 아님)
      expect(end.lines.reduce((t, l) => t + l.failed_qty, 0) + log.filter((x) => /,1\]|\/1/.test(x)).length).toBeGreaterThan(0);
    }, 300_000);
  }
});

describe("한도를 넘는 기록은 서버가 거부한다", () => {
  it("검사 가능보다 많은 검사 · 합격보다 많은 출하 · 재질 미지정 수기 재단(재질 여러 개) · 접합 가능보다 많은 접합", async () => {
    const orderId = await newOrder("limits");
    const lines = await sys<Line>(`select * from order_lines where order_id = $1 order by line_no`, [orderId]);
    await expect(c("production", "inspection.record", { orderId, lines: [{ orderLineId: lines[0].id, passed: 1, failed: 0 }] })).rejects.toThrow(/검사 가능 수량/);
    await expect(c("office", "shipment.create", { orderId, plannedDate: "2026-11-30", lines: [{ orderLineId: lines[0].id, qty: 1 }] })).rejects.toThrow();
    await expect(c("production", "result.record", { orderId, stage: "CUT", lines: [{ orderLineId: lines[2].id, good: 1, defect: 0 }] })).rejects.toThrow(/재질을 지정/);
    await expect(c("production", "result.record", { orderId, stage: "LAMINATE", lines: [{ orderLineId: lines[1].id, good: 1, defect: 0 }] })).rejects.toThrow(/처리 가능 수량/);
    // 수기 재단: 재질 지정하면 재질별 필요 수량까지만
    await c("production", "result.record", { orderId, stage: "CUT", lines: [{ orderLineId: lines[2].id, good: 3, defect: 0, materialId: "LE6" }] });
    await expect(c("production", "result.record", { orderId, stage: "CUT", lines: [{ orderLineId: lines[2].id, good: 1, defect: 0, materialId: "LE6" }] })).rejects.toThrow(/처리 가능 수량/);
    const l3 = (await sys<Line>(`select * from order_lines where id = $1`, [lines[2].id]))[0];
    expect(l3.cut_qty).toBe(0); // 투명 판이 아직 없으므로 제품 단위 재단 완료는 0
    expect(l3.progress?.needCut).toMatchObject({ LE6: 0, CL6: 3 });
    // 강화로 적재를 다른 재질로 기록할 수 없다 (CL6 계획의 적재를 LE6로)
    await c("production", "plan.build", { orderIds: [orderId] });
    const cl6 = (await sys<{ id: string }>(`select id from cut_plans where order_ids ? $1 and material_id = 'CL6' and status = 'PLANNED'`, [orderId]))[0];
    await c("production", "plan.release", { planId: cl6.id, expectedVersion: await ver("cut_plans", cl6.id) });
    await c("production", "plan.cutDone", { planId: cl6.id, expectedVersion: await ver("cut_plans", cl6.id), workMinutes: 10 });
    const ld = (await sys<{ id: string; version: number }>(`select id, version from furnace_loads where cut_plan_id = $1 limit 1`, [cl6.id]))[0];
    await expect(c("production", "load.done", { loadId: ld.id, expectedVersion: ld.version, lines: [{ orderLineId: lines[2].id, good: 1, defect: 0, materialId: "LE6" }] })).rejects.toThrow(/다른 재질/);
    // DB 제약: 출하 수량은 주문 수량을 넘을 수 없다
    await expect(sys(`update order_lines set shipped_qty = qty + 1, passed_qty = qty + 1 where id = $1`, [lines[0].id])).rejects.toThrow();
  });
});
