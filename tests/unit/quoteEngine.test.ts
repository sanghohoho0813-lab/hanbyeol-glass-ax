import { describe, expect, it } from "vitest";
import { DEMO_COST_PARAMS, DEMO_FACTORY_CONFIG, DEMO_MATERIALS, DEMO_SHEET_SKUS, materialMap } from "@/lib/engine/config";
import { checkLine } from "@/lib/engine/rules";
import { runQuoteEngine, type EngineContext, type QuoteEngineInput } from "@/lib/engine/quoteEngine";
import { schedule, stageWork, compareSchedules, type WorkItem } from "@/lib/engine/schedule";
import { planFurnace, cycleSec } from "@/lib/engine/furnace";
import { addWorkdays, isWorkday, workdaysBetween } from "@/lib/engine/calendar";
import type { LineSpec } from "@/lib/engine/types";

const mats = materialMap(DEMO_MATERIALS);
const cfg = DEMO_FACTORY_CONFIG;
const TODAY = "2026-11-30"; // 월요일

function line(p: Partial<LineSpec> = {}): LineSpec {
  return {
    key: "L1",
    label: "강화 8T",
    kind: "TEMPERED",
    plies: [{ materialId: "CL8", process: "TEMPER" }],
    widthMm: 1200,
    heightMm: 900,
    qty: 10,
    edge: "FLAT_POLISH",
    holes: [],
    notches: 0,
    cutouts: 0,
    rotationAllowed: true,
    ...p,
  };
}

function ctx(p: Partial<EngineContext> = {}): EngineContext {
  const stock: Record<string, number> = {};
  for (const s of DEMO_SHEET_SKUS) stock[s.id] = 40;
  return { cfg, cost: DEMO_COST_PARAMS, materials: DEMO_MATERIALS, skus: DEMO_SHEET_SKUS, sheetStock: stock, remnants: [], openWork: [], mergeCandidates: [], ...p };
}

const input = (lines: LineSpec[], p: Partial<QuoteEngineInput> = {}): QuoteEngineInput => ({ lines, today: TODAY, includeDelivery: true, ...p });

describe("제조가능성 규칙", () => {
  it("정상 사양은 차단 없음", () => {
    expect(checkLine(line(), cfg, mats).filter((v) => v.severity === "BLOCK")).toEqual([]);
  });
  it("구멍 지름 < 두께, 모서리 거리 부족, 구멍 간격 부족은 차단", () => {
    const v = checkLine(line({ holes: [{ diameterMm: 6, xMm: 100, yMm: 100 }, { diameterMm: 20, xMm: 12, yMm: 400 }, { diameterMm: 20, xMm: 500, yMm: 500 }, { diameterMm: 20, xMm: 520, yMm: 500 }] }), cfg, mats);
    const codes = v.filter((x) => x.severity === "BLOCK").map((x) => x.code);
    expect(codes).toContain("HOLE_DIAMETER");
    expect(codes).toContain("HOLE_EDGE");
    expect(codes).toContain("HOLE_SPACING");
    // 근거(규칙·한계)가 함께 남는다
    expect(v.find((x) => x.code === "HOLE_EDGE")?.limit).toBe(16);
  });
  it("최대 치수 초과·생산 불가 두께·가로세로 비 초과는 차단", () => {
    expect(checkLine(line({ widthMm: 3800, heightMm: 1000 }), cfg, mats).some((v) => v.code === "SIZE_MAX")).toBe(true);
    expect(checkLine(line({ kind: "HEAT_STRENGTHENED", plies: [{ materialId: "CL12", process: "HS" }] }), cfg, mats).some((v) => v.code === "THICKNESS_UNAVAILABLE")).toBe(true);
    expect(checkLine(line({ widthMm: 2200, heightMm: 200 }), cfg, mats).some((v) => v.code === "ASPECT_MAX")).toBe(true);
  });
  it("주문정보 오류(수량 0, 접합 1장)는 차단", () => {
    expect(checkLine(line({ qty: 0 }), cfg, mats).some((v) => v.code === "INPUT_QTY")).toBe(true);
    expect(checkLine(line({ kind: "LAMINATED", plies: [{ materialId: "CL6", process: "TEMPER" }], interlayer: "PVB_076" }), cfg, mats).some((v) => v.code === "LAM_PLIES")).toBe(true);
  });
  it("대형판·박판 대면적은 경고(조건부)", () => {
    const v = checkLine(line({ widthMm: 3500, heightMm: 2300, plies: [{ materialId: "CL5", process: "TEMPER" }] }), cfg, mats);
    expect(v.some((x) => x.code === "SIZE_NEAR_LIMIT" && x.severity === "WARN")).toBe(true);
    expect(v.some((x) => x.code === "THIN_LARGE" && x.severity === "WARN")).toBe(true);
  });
});

describe("달력·일정", () => {
  it("주말·공휴일 건너뜀", () => {
    expect(isWorkday("2026-12-05", cfg)).toBe(false); // 토
    expect(isWorkday("2026-12-25", cfg)).toBe(false); // 성탄절
    expect(addWorkdays("2026-12-04", 1, cfg)).toBe("2026-12-07");
    expect(workdaysBetween("2026-11-30", "2026-12-07", cfg)).toBe(5);
  });
  it("용량을 먼저 쓴 주문 때문에 뒤 주문이 밀린다 / 재배치 영향 비교", () => {
    const big = stageWork([line({ qty: 900, widthMm: 2000, heightMm: 1500 })], cfg, mats);
    const small = stageWork([line({ qty: 5 })], cfg, mats);
    const a: WorkItem = { id: "A", caseNo: "A", label: "A", due: "2027-01-29", priority: 5, release: TODAY, stages: big };
    const b: WorkItem = { id: "B", caseNo: "B", label: "B", due: "2026-12-03", priority: 5, release: TODAY, stages: small };
    const s1 = schedule([a], cfg, TODAY);
    const s2 = schedule([a, b], cfg, TODAY); // 납기순 → B가 먼저
    const imp = compareSchedules(s1, s2, cfg);
    expect(s2.items.find((i) => i.id === "B")!.onTime).toBe(true);
    expect(imp.every((i) => i.id === "A")).toBe(true);
  });
  it("강화로 사이클: 두께가 두꺼울수록, 배강도일수록 길다", () => {
    expect(cycleSec("TEMPER", 12, cfg)).toBeGreaterThan(cycleSec("TEMPER", 6, cfg));
    expect(cycleSec("HS", 8, cfg)).toBeGreaterThan(cycleSec("TEMPER", 8, cfg));
  });
  it("강화로: 공정·두께가 다르면 같은 적재에 섞이지 않는다", () => {
    const plan = planFurnace(
      [
        { id: "a", ref: "a", process: "TEMPER", thicknessMm: 8, coated: false, w: 1000, h: 800 },
        { id: "b", ref: "b", process: "HS", thicknessMm: 8, coated: false, w: 1000, h: 800 },
        { id: "c", ref: "c", process: "TEMPER", thicknessMm: 10, coated: false, w: 1000, h: 800 },
      ],
      cfg,
    );
    expect(plan.groups).toHaveLength(3);
    expect(plan.totalLoads).toBe(3);
  });
});

describe("견적·수주 판단 엔진", () => {
  it("정상 주문: 원가 분해 합계 일치, 적정가 ≥ 하한가 > 원가, 계산 단계 기록", () => {
    const r = runQuoteEngine(input([line()]), ctx());
    expect(r.blocked).toBe(false);
    const c = r.cost.standalone;
    const parts = c.material + c.remnantCredit + c.cutting + c.drilling + c.edging + c.furnace + c.lamination + c.inspectPack + c.delivery;
    expect(Math.abs(parts - c.direct)).toBeLessThanOrEqual(3); // 반올림 오차
    expect(Math.abs(c.direct + c.breakage + c.overhead - c.total)).toBeLessThanOrEqual(2);
    expect(r.price.recommended).toBeGreaterThanOrEqual(r.price.floor);
    expect(r.price.floor).toBeGreaterThan(r.price.estCost);
    expect(r.price.recommended).toBe(r.price.lines.reduce((s, l) => s + l.amount, 0));
    expect(r.calcSteps.length).toBeGreaterThan(8);
    expect(r.nesting[0].issues).toEqual([]);
    expect(["RECOMMEND", "CONDITIONAL"]).toContain(r.decision.verdict);
  });

  it("입력값을 바꾸면 원가·가격·배치가 실제로 바뀐다", () => {
    const a = runQuoteEngine(input([line({ qty: 10 })]), ctx());
    const b = runQuoteEngine(input([line({ qty: 40 })]), ctx());
    const c = runQuoteEngine(input([line({ qty: 10 })], { rawPricePerM2: { CL8: 30000 } }), ctx());
    expect(b.cost.standalone.total).toBeGreaterThan(a.cost.standalone.total);
    expect(b.nesting[0].optimized.metrics.newSheets).toBeGreaterThan(a.nesting[0].optimized.metrics.newSheets);
    expect(c.cost.standalone.material).toBeGreaterThan(a.cost.standalone.material);
  });

  it("차단 위반이 있으면 BLOCKED — 가격 승인 경로 없음", () => {
    const r = runQuoteEngine(input([line({ holes: [{ diameterMm: 5, xMm: 300, yMm: 300 }] })]), ctx());
    expect(r.decision.verdict).toBe("BLOCKED");
    expect(r.blocked).toBe(true);
    expect(r.decision.reasons.some((x) => x.level === "BLOCK")).toBe(true);
  });

  it("거래처 희망가가 하한 마진 미달이면 재검토", () => {
    const base = runQuoteEngine(input([line()]), ctx());
    const r = runQuoteEngine(input([line()], { targetPrice: Math.round(base.price.estCost * 1.02) }), ctx());
    expect(r.decision.verdict).toBe("REVIEW");
    expect(r.decision.reasons.some((x) => x.code === "TARGET_BELOW_FLOOR")).toBe(true);
  });

  it("원판 재고 부족 → 조건부 + 입고 기간 반영", () => {
    const stock: Record<string, number> = {};
    for (const s of DEMO_SHEET_SKUS) stock[s.id] = 0;
    const r = runQuoteEngine(input([line({ qty: 30 })]), ctx({ sheetStock: stock }));
    expect(r.schedule.shortage.length).toBeGreaterThan(0);
    expect(r.schedule.releaseDate > TODAY).toBe(true);
    expect(r.decision.verdict).not.toBe("RECOMMEND");
  });

  it("통합 생산: 같은 재질 미착수 주문과 합치면 원판·강화로가 줄고 절감액을 계산한다", () => {
    const cand = { orderId: "o1", caseNo: "HB-2611-0001", label: "가상 거래처 A", promisedDate: "2026-12-10", lines: [line({ key: "C1", widthMm: 700, heightMm: 500, qty: 14 })] };
    const r = runQuoteEngine(input([line({ widthMm: 1500, heightMm: 1100, qty: 7 })], { requestedDate: "2026-12-11" }), ctx({ mergeCandidates: [cand] }));
    expect(r.merge.applied).toEqual(["HB-2611-0001"]);
    expect(r.merge.mergedSheets).toBeLessThanOrEqual(r.merge.standaloneSheets);
    expect(r.merge.mergedLoads).toBeLessThanOrEqual(r.merge.standaloneLoads);
    expect(r.merge.savingAll).toBeGreaterThan(0);
    expect(r.decision.alternatives.some((a) => a.code === "MERGE")).toBe(true);
  });

  it("통합 생산의 출하일은 대상 주문의 원판이 들어오는 날까지 기다린다", () => {
    const cand = { orderId: "o1", caseNo: "HB-2611-0001", label: "가상 거래처 A", promisedDate: "2026-12-10", lines: [line({ key: "C1", widthMm: 700, heightMm: 500, qty: 14 })] };
    const work = (release?: string) => [{ id: "o1", caseNo: "HB-2611-0001", label: "가상", due: "2026-12-10", priority: 5, release: release ?? TODAY, stages: [{ stage: "CUT" as const, sec: 600 }] }];
    const run = (release?: string) => runQuoteEngine(input([line({ widthMm: 1500, heightMm: 1100, qty: 7 })], { requestedDate: "2026-12-11" }), ctx({ mergeCandidates: [cand], openWork: work(release) }));
    expect(run().merge.mergedShipDate! < "2026-12-09").toBe(true);
    expect(run("2026-12-09").merge.mergedShipDate! > "2026-12-09").toBe(true);
  });

  it("다른 재질·납기 창 밖 주문은 통합 후보에서 제외 (이유 표시)", () => {
    const c1 = { orderId: "o1", caseNo: "X1", label: "x", promisedDate: "2026-12-04", lines: [line({ key: "C1", plies: [{ materialId: "CL10", process: "TEMPER" }] })] };
    const c2 = { orderId: "o2", caseNo: "X2", label: "y", promisedDate: "2027-01-20", lines: [line({ key: "C2" })] };
    const r = runQuoteEngine(input([line()], { requestedDate: "2026-12-11" }), ctx({ mergeCandidates: [c1, c2] }));
    expect(r.merge.applied).toEqual([]);
    expect(r.merge.candidates.map((c) => c.compatible)).toEqual([false, false]);
  });

  it("회전 금지 품목이 있으면 회전 허용 대안의 절감액을 실제로 다시 계산한다", () => {
    const r = runQuoteEngine(input([line({ widthMm: 1300, heightMm: 2300, qty: 12, rotationAllowed: false })]), ctx());
    const alt = r.decision.alternatives.find((a) => a.code === "ROTATION");
    if (alt) expect(alt.saving).toBeGreaterThan(0);
    expect(r.nesting[0].optimized.stocks.flatMap((s) => s.placements).every((p) => !p.rotated)).toBe(true);
  });

  it("접합유리: 판별로 배치·강화하고 중간막 원가가 들어간다", () => {
    const lam = line({ kind: "LAMINATED", plies: [{ materialId: "CL6", process: "TEMPER" }, { materialId: "CL6", process: "TEMPER" }], interlayer: "PVB_076", qty: 4 });
    const r = runQuoteEngine(input([lam]), ctx());
    expect(r.blocked).toBe(false);
    expect(r.pieces.total).toBe(8);
    expect(r.cost.standalone.lamination).toBeGreaterThan(0);
  });

  it("같은 입력 → 같은 결과 (스냅샷 재현)", () => {
    const a = runQuoteEngine(input([line(), line({ key: "L2", widthMm: 600, heightMm: 400, qty: 22 })]), ctx());
    const b = runQuoteEngine(input([line(), line({ key: "L2", widthMm: 600, heightMm: 400, qty: 22 })]), ctx());
    expect(a.price).toEqual(b.price);
    expect(a.inputDigest).toBe(b.inputDigest);
  });
});
