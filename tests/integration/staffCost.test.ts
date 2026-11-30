/**
 * 영업(사무실)·생산 계정의 원가 차단 — DB 단계 + 서버 응답 단계
 * 1) DB: hb_staff 역할은 원가 표·원가 열을 읽을 수 없다 (권한 오류)
 * 2) 응답: 영업·생산이 볼 수 있는 모든 조회를 실제 데이터로 실행해 원가 키·원가 문장이 없는지 전수 검사
 * 3) 영업은 원가 없이 견적 분석·수주를 끝까지 할 수 있다 (추천가·하한가·판정·마진 등급·대표 승인 경계)
 * 4) 대표는 원가를 그대로 본다 (대조군)
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
const NOW = new Date("2026-11-30T15:00:00+09:00");
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = <T = unknown>(key: string, name: string, args: unknown = {}) => K.executeQuery(R.queryByName(name)!, actor(key), args, NOW) as Promise<T>;
let seq = 0;
const c = <T = unknown>(key: string, name: string, args: unknown) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `sc-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now: NOW }).then((r) => r.result as T);
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));

/** 원가 정보 키 — 영업·생산 응답에서는 없거나 null이어야 한다 */
const COST_KEYS = new Set([
  "est_cost", "estCost", "actual_cost", "actualCost", "unit_cost", "unitCost", "newSheetCost", "baselineNewSheetCost", "unitCostBySku", "est_margin_rate", "estMarginRate", "marginAtTarget", "marginRate",
  "standaloneCostAll", "mergedCostAll", "savingAll", "newOrderSaving", "newOrderMergedCost", "cost_metrics", "raw_price", "rawPricePerM2", "sheetPricePerM2", "furnaceLoadCost",
  "targetMarginRate", "floorMarginRate", "overheadRate", "breakageRate", "materialContingencyRate", "remnantCreditRate", "cutPerPiece", "lot_cost", "sku_cost", "remnantCredit", "perLine",
]);
const COST_TEXT = /(원가|단가)\s*[:：]?\s*-?\d[\d,]{2,}\s*원|마진\s*-?\d+(\.\d+)?\s*%/;

function scan(v: unknown, path: string, out: string[]) {
  if (Array.isArray(v)) return v.forEach((x, i) => scan(x, `${path}[${i}]`, out));
  if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (COST_KEYS.has(k) && x !== null && x !== undefined) out.push(`${path}.${k}`);
      scan(x, `${path}.${k}`, out);
    }
    return;
  }
  if (typeof v === "string" && COST_TEXT.test(v)) out.push(`${path}: "${v.slice(0, 80)}"`);
}

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("DB 단계: 영업·생산 DB 역할은 원가 표·열을 읽을 수 없다", () => {
  for (const who of ["office", "production"]) {
    it(`${who}: 원가 표·원가 열 권한 오류 · 일반 열은 읽힌다`, async () => {
      const as = <T>(sql: string) => C.withActor(actor(who), (tx) => tx.query<T>(sql));
      for (const sql of [
        "select count(*) from cost_params",
        "select count(*) from order_closeouts",
        "select count(*) from calibration_proposals",
        "select count(*) from proof_events",
        "select count(*) from kpi_baselines",
        "select unit_cost from sheet_skus",
        "select unit_cost from sheet_lots",
        "select est_cost from quote_costings",
        "select result from quote_costings",
        "select input from quote_costings",
        "select raw_price from rfqs",
        "select est_cost from rework_orders",
        "select cost_metrics from cut_plans",
        "select payload from domain_events",
        "select before from audit_log",
        "select * from sheet_skus",
      ])
        await expect(as(sql), sql).rejects.toThrow(/permission denied/i);
      expect((await as<{ n: number }>("select count(*)::int as n from sheet_skus where active"))[0].n).toBeGreaterThan(0);
      expect((await as<{ id: string }>("select id, plan_no, metrics from cut_plans")).length).toBeGreaterThan(0);
      expect((await as<{ seq: number }>("select seq, type from domain_events limit 1")).length).toBe(1);
    });
  }
  it("대표 DB 역할은 원가를 읽는다 (대조군)", async () => {
    const r = await C.withActor(actor("ceo"), (tx) => tx.query<{ n: number }>("select count(*)::int as n from quote_costings where est_cost > 0"));
    expect(r[0].n).toBeGreaterThan(0);
  });
});

describe("응답 단계: 영업·생산이 볼 수 있는 모든 조회에 원가 정보가 없다 (실제 데이터로 전수)", () => {
  async function argSets() {
    const rfqs = await sys<{ id: string }>(`select id from rfqs order by created_at desc limit 12`);
    const orders = await sys<{ id: string }>(`select id from orders order by confirmed_at desc limit 12`);
    const plans = await sys<{ id: string }>(`select id from cut_plans order by created_at desc limit 6`);
    const customers = await sys<{ id: string }>(`select id from customers limit 5`);
    const inq = await sys<{ id: string }>(`select id from inquiries limit 2`);
    const active = await sys<{ id: string }>(`select id from orders where status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION') limit 2`);
    const out: [string, unknown][] = [
      ["ax.shell", {}], ["ax.dashboard", {}], ["finance.overview", {}], ["settings.get", {}], ["prod.board", {}], ["inventory.overview", {}], ["quality.overview", {}],
      ["rfq.list", {}], ["form.options", {}], ["evidence.overview", {}], ["evidence.kpis", {}], ["coach.today", {}], ["coach.report", {}],
      ["lab.compare", {}], ["lab.compare", { mode: "pending", materialId: "CL8" }], ["lab.compare", { mode: "random", seed: 3, count: 40 }],
      ...rfqs.map((r) => ["rfq.detail", { rfqId: r.id }] as [string, unknown]),
      ...orders.map((o) => ["order.detail", { orderId: o.id }] as [string, unknown]),
      ...plans.map((p) => ["plan.detail", { planId: p.id }] as [string, unknown]),
      ...active.map((o) => ["schedule.rushPreview", { orderId: o.id }] as [string, unknown]),
    ];
    return { out, customers, inq };
  }
  for (const who of ["office", "production"]) {
    it(`${who}: 조회 응답 전수 검사`, async () => {
      const { out, customers, inq } = await argSets();
      if (who === "office") {
        out.push(["customer.list", {}], ["admin.overview", {}], ["inquiry.list", {}], ["import.list", {}]);
        for (const cu of customers) out.push(["customer.detail", { customerId: cu.id }]);
        for (const i of inq) out.push(["inquiry.thread", { inquiryId: i.id }]);
      }
      const leaks: string[] = [];
      let ran = 0;
      for (const [name, args] of out) {
        const res = await q(who, name, args);
        ran++;
        scan(res, name, leaks);
      }
      expect(ran).toBeGreaterThan(40);
      expect(leaks, leaks.slice(0, 20).join("\n")).toEqual([]);
      // 원가 전용 화면은 서버가 거부
      await expect(q(who, "profit.overview")).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
  }
});

describe("검사기 자체 확인 (대조군)", () => {
  it("대표 응답에서는 같은 검사기가 원가 키를 찾아낸다 — 검사기가 아무것도 안 잡는 상태가 아님", async () => {
    const rfq = (await sys<{ id: string }>(`select r.id from rfqs r join quotes q on q.rfq_id = r.id join quote_costings qc on qc.quote_id = q.id where qc.verdict <> 'BLOCKED' limit 1`))[0];
    const leaks: string[] = [];
    for (const [name, args] of [["rfq.detail", { rfqId: rfq.id }], ["ax.dashboard", {}], ["inventory.overview", {}], ["profit.overview", {}]] as [string, unknown][]) scan(await q("ceo", name, args), name, leaks);
    expect(leaks.length).toBeGreaterThan(10);
    expect(leaks.some((l) => l.includes("estCost") || l.includes("est_cost"))).toBe(true);
    expect(leaks.some((l) => l.includes("unitCost") || l.includes("unit_cost"))).toBe(true);
  });
});

describe("영업은 원가 없이 견적 분석·수주를 끝까지 한다", () => {
  it("요청 → 서버 계산 → 판단 근거(추천가·하한가·판정·등급·배치·일정) → 조정 → 하한 미만은 대표 승인 → 발송 → 발주", async () => {
    const r = await c<{ rfqId: string }>("custA", "rfq.submit", { clientKey: `sc-${Date.now()}`, targetPrice: 300000, lines: [{ kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 1200, heightMm: 1800, qty: 6, edge: "FLAT_POLISH" }] });
    await c("office", "quote.compute", { rfqId: r.rfqId });
    const d = await q<{ costing: { scope: string; verdict: string; recommended_price: number; floor_price: number; result: { scope: string; price: { recommended: number; floor: number; marginGrade: string; targetGrade: string | null }; nesting: { optimized: { metrics: { utilization: number; newSheets: number } } }[]; decision: { reasons: { text: string }[]; alternatives: unknown[] }; schedule: { keepPlan: { shipDate: string } }; calcSteps: { group: string }[] } }; quotes: { id: string; version: number }[]; quoteLines: { line_no: number; qty: number; unit_price: number }[] }>("office", "rfq.detail", { rfqId: r.rfqId });
    expect(d.costing.scope).toBe("SALES");
    expect(d.costing.result.scope).toBe("SALES");
    expect(d.costing.result.price.recommended).toBe(d.costing.recommended_price);
    expect(d.costing.result.price.floor).toBeLessThanOrEqual(d.costing.result.price.recommended);
    expect(d.costing.result.price.marginGrade).toBe("GOAL");
    expect(["GOAL", "ABOVE_FLOOR", "BELOW_FLOOR"]).toContain(d.costing.result.price.targetGrade);
    expect(d.costing.result.nesting[0].optimized.metrics.utilization).toBeGreaterThan(0);
    expect(d.costing.result.nesting[0].optimized.metrics.newSheets).toBeGreaterThan(0);
    expect(d.costing.result.schedule.keepPlan.shipDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(d.costing.result.decision.reasons.length).toBeGreaterThan(0);
    expect(d.costing.result.calcSteps.some((s) => s.group === "원판 배치")).toBe(true);
    expect(d.costing.result.calcSteps.some((s) => /원가/.test(s.group))).toBe(false);
    const leaks: string[] = [];
    scan(d, "rfq.detail", leaks);
    expect(leaks).toEqual([]);
    // 하한가 아래로 조정 → 영업 응답은 등급만 · 승인은 대표만
    const q0 = d.quotes[0];
    const below = Math.floor((d.costing.floor_price * 0.8) / d.quoteLines[0].qty);
    const adj = await c<Record<string, unknown>>("office", "quote.adjust", { quoteId: q0.id, expectedVersion: q0.version, lines: [{ lineNo: d.quoteLines[0].line_no, unitPrice: below }], reason: "거래처 단가 협의 (테스트)" });
    expect(adj).toMatchObject({ grade: "BELOW_FLOOR", belowFloor: true });
    expect("marginRate" in adj).toBe(false);
    const v = (await sys<{ version: number }>(`select version from quotes where id = $1`, [q0.id]))[0].version;
    await expect(c("office", "quote.approve", { quoteId: q0.id, expectedVersion: v, send: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const ceoView = await q<{ costing: { est_cost: number; override: { marginRate: number; grade: string } } }>("ceo", "rfq.detail", { rfqId: r.rfqId });
    expect(ceoView.costing.est_cost).toBeGreaterThan(0);
    expect(typeof ceoView.costing.override.marginRate).toBe("number");
    await c("ceo", "quote.approve", { quoteId: q0.id, expectedVersion: v, send: true });
    // 거래처 수락·발주 → 영업 주문 상세: 마진 등급만
    await c("custA", "quote.accept", { quoteId: q0.id, expectedVersion: (await sys<{ version: number }>(`select version from quotes where id = $1`, [q0.id]))[0].version });
    const o = await c<{ orderId: string }>("custA", "order.confirm", { quoteId: q0.id });
    const od = await q<{ costing: { margin_grade: string } | null; closeout: unknown }>("office", "order.detail", { orderId: o.orderId });
    expect(od.costing?.margin_grade).toBe("BELOW_FLOOR");
    expect(od.closeout).toBeNull();
  });

  it("영업·생산은 원재료 단가를 넣을 수 없다 (견적 원재료 입력가·입고 단가·원판 기준 단가) · 대표는 가능", async () => {
    const rfq = (await sys<{ id: string }>(`select id from rfqs where status in ('SUBMITTED','IN_REVIEW') limit 1`))[0];
    await expect(c("office", "quote.compute", { rfqId: rfq.id, rawPricePerM2: { CL8: 1 } })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c("production", "inventory.receive", { skuId: "CL8-3660x2440", lotNo: "SC-LOT-1", receivedOn: "2026-11-30", qty: 2, unitCost: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c("production", "sku.upsert", { materialId: "CL8", widthMm: 3300, heightMm: 2140, unitCost: 1 })).rejects.toMatchObject({ code: "FORBIDDEN" });
    // 단가 없이 입고 → 기준 단가로 기록 (생산은 값을 모른 채)
    const lot = await c<{ lotId: string }>("production", "inventory.receive", { skuId: "CL8-3660x2440", lotNo: "SC-LOT-2", receivedOn: "2026-11-30", qty: 2 });
    const rows = await sys<{ unit_cost: number; sku: number }>(`select l.unit_cost, s.unit_cost as sku from sheet_lots l join sheet_skus s on s.id = l.sku_id where l.id = $1`, [lot.lotId]);
    expect(rows[0].unit_cost).toBe(rows[0].sku);
    const ceoLot = await c<{ lotId: string }>("ceo", "inventory.receive", { skuId: "CL8-3660x2440", lotNo: "SC-LOT-3", receivedOn: "2026-11-30", qty: 1, unitCost: 51000 });
    expect((await sys<{ unit_cost: number }>(`select unit_cost from sheet_lots where id = $1`, [ceoLot.lotId]))[0].unit_cost).toBe(51000);
  });

  it("생산계획·재단 실적 기록에 원판 단가가 남지 않는다 (대표 전용 열로 분리)", async () => {
    const plans = await sys<{ layout: unknown; metrics: unknown; cost_metrics: { newSheetCost?: number } }>(`select layout, metrics, cost_metrics from cut_plans`);
    expect(plans.length).toBeGreaterThan(0);
    for (const p of plans) {
      expect(JSON.stringify(p.layout)).not.toMatch(/unitCost/);
      expect(JSON.stringify(p.metrics)).not.toMatch(/newSheetCost/);
      expect(Number(p.cost_metrics.newSheetCost ?? 0)).toBeGreaterThan(0);
    }
    const res = await sys<{ sheets_used: unknown }>(`select sheets_used from production_results where stage = 'CUT'`);
    expect(res.length).toBeGreaterThan(0);
    for (const r of res) expect(JSON.stringify(r.sheets_used)).not.toMatch(/unitCost/);
  });
});
