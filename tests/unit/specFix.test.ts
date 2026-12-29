/** 제조 불가 사양의 대안: 고친 값은 필요한 만큼만 · '해결'은 같은 검사를 다시 통과한 것만 · 모르면 지어내지 않는다 */
import { describe, expect, it } from "vitest";
import { DEMO_COST_PARAMS, DEMO_FACTORY_CONFIG, DEMO_MATERIALS, DEMO_SHEET_SKUS, materialMap } from "@/lib/engine/config";
import { runQuoteEngine, type EngineContext, type QuoteEngineInput } from "@/lib/engine/quoteEngine";
import { checkLines } from "@/lib/engine/rules";
import { toSalesView } from "@/lib/engine/salesView";
import { suggestFix } from "@/lib/engine/specFix";
import type { LineSpec } from "@/lib/engine/types";

const cfg = DEMO_FACTORY_CONFIG;
const mats = materialMap(DEMO_MATERIALS);
const line = (p: Partial<LineSpec> = {}): LineSpec => ({ key: "L1", label: "샤워 도어", kind: "TEMPERED", plies: [{ materialId: "CL10", process: "TEMPER" }], widthMm: 900, heightMm: 2000, qty: 4, edge: "FLAT_POLISH", holes: [], notches: 0, cutouts: 0, rotationAllowed: true, ...p });
const blocks = (ls: LineSpec[]) => checkLines(ls, cfg, mats).filter((v) => v.severity === "BLOCK");
const ctx = (p: Partial<EngineContext> = {}): EngineContext => ({ cfg, cost: DEMO_COST_PARAMS, materials: DEMO_MATERIALS, skus: DEMO_SHEET_SKUS, sheetStock: Object.fromEntries(DEMO_SHEET_SKUS.map((s) => [s.id, 40])), remnants: [], openWork: [], mergeCandidates: [], ...p });
const input = (lines: LineSpec[], p: Partial<QuoteEngineInput> = {}): QuoteEngineInput => ({ lines, today: "2026-11-30", includeDelivery: true, ...p });

describe("대안 사양 — 고치는 방법", () => {
  it("구멍 지름과 모서리 거리를 필요한 만큼만 바꾼다", () => {
    const l = line({ holes: [{ diameterMm: 8, xMm: 15, yMm: 1000 }] });
    const f = suggestFix([l], cfg, mats);
    expect(f.solved).toBe(true);
    expect(blocks(f.lines)).toEqual([]);
    expect(f.lines[0].holes).toEqual([{ diameterMm: 10, xMm: 25, yMm: 1000 }]);
    expect(f.changes.map((c) => c.text)).toEqual(["구멍 1 지름 8mm → 10mm", "구멍 1 중심 (왼쪽 15, 위 1000) → (왼쪽 25, 위 1000) — 모서리에서 20mm 떨어짐"]);
  });
  it("붙어 있는 두 구멍은 뒤 구멍만 민다", () => {
    const l = line({ holes: [{ diameterMm: 20, xMm: 300, yMm: 500 }, { diameterMm: 20, xMm: 320, yMm: 500 }] });
    const f = suggestFix([l], cfg, mats);
    expect(f.solved).toBe(true);
    expect(f.lines[0].holes[0]).toEqual(l.holes[0]);
    expect(f.lines[0].holes[1].yMm).toBe(500);
    expect(blocks(f.lines)).toEqual([]);
  });
  it("큰 판은 가장 적은 장수로 똑같이 나누고 수량을 맞춘다", () => {
    const l = line({ plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 3800, heightMm: 1000, qty: 3 });
    const f = suggestFix([l], cfg, mats);
    expect(f.solved).toBe(true);
    expect(f.lines[0]).toMatchObject({ widthMm: 1900, heightMm: 1000, qty: 6 });
    expect(f.changes[0].text).toContain("3장 → 1900×1000mm 6장");
  });
  it("구멍이 있는 큰 판은 나누는 위치를 짐작하지 않는다", () => {
    const f = suggestFix([line({ plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 3800, heightMm: 1000, holes: [{ diameterMm: 20, xMm: 300, yMm: 500 }] })], cfg, mats);
    expect(f.solved).toBe(false);
    expect(f.changes).toEqual([]);
    expect(f.hints[0].text).toContain("도면");
  });
  it("생산하지 않는 두께는 같은 재질의 가장 가까운 두께로 — 얇아지면 확인을 붙인다", () => {
    const l = line({ kind: "HEAT_STRENGTHENED", plies: [{ materialId: "CL12", process: "HS" }] });
    const f = suggestFix([l], cfg, mats);
    expect(f.solved).toBe(true);
    const m = mats.get(f.lines[0].plies[0].materialId)!;
    expect(cfg.thickness.HS).toContain(m.thicknessMm);
    expect(m.base).toBe("CLEAR");
    expect(f.changes[0].text).toContain("강도인지 확인");
  });
  it("최소 치수·구멍 개수·치수 오류는 값을 지어내지 않고 기준만 알려준다", () => {
    for (const l of [line({ widthMm: 50, heightMm: 60 }), line({ holes: Array.from({ length: cfg.holes.maxPerPiece + 1 }, (_x, i) => ({ diameterMm: 12, xMm: 80 + i * 60, yMm: 1000 })) }), line({ widthMm: 0 })]) {
      const f = suggestFix([l], cfg, mats);
      expect(f.solved).toBe(false);
      expect(f.changes).toEqual([]);
      expect(f.hints.length).toBeGreaterThan(0);
      expect(f.lines[0]).toEqual(l);
    }
  });
  it("문제없는 품목은 건드리지 않고, 하나라도 못 고치면 해결이라고 하지 않는다", () => {
    const ok = line({ key: "L1" });
    const fixable = line({ key: "L2", holes: [{ diameterMm: 8, xMm: 200, yMm: 1000 }] });
    const stuck = line({ key: "L3", widthMm: 50, heightMm: 60 });
    expect(suggestFix([ok, fixable], cfg, mats)).toMatchObject({ solved: true, lines: [ok, {}] });
    const f = suggestFix([ok, fixable, stuck], cfg, mats);
    expect(f.solved).toBe(false);
    expect(f.changes.map((c) => c.lineKey)).toEqual(["L2"]);
    expect(f.hints.map((c) => c.lineKey)).toEqual(["L3"]);
  });
  it("무작위 사양 1,500개: '해결'이면 반드시 검사를 통과하고, 유리 총면적·판 수·바깥 치수를 몰래 바꾸지 않는다", () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * n;
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rnd(xs.length))];
    let solved = 0;
    for (let i = 0; i < 1500; i++) {
      const kind = pick(["TEMPERED", "HEAT_STRENGTHENED", "LAMINATED"] as const);
      const process = kind === "HEAT_STRENGTHENED" ? ("HS" as const) : ("TEMPER" as const);
      const w = 100 + Math.floor(rnd(4500));
      const h = 100 + Math.floor(rnd(4500));
      const l = line({
        kind,
        plies: Array.from({ length: kind === "LAMINATED" ? 2 : 1 }, () => ({ materialId: pick(DEMO_MATERIALS).id, process })),
        interlayer: kind === "LAMINATED" ? "PVB_076" : undefined,
        widthMm: w,
        heightMm: h,
        qty: 1 + Math.floor(rnd(9)),
        holes: Array.from({ length: Math.floor(rnd(4)) }, () => ({ diameterMm: 4 + Math.floor(rnd(40)), xMm: Math.floor(rnd(w * 1.1)), yMm: Math.floor(rnd(h * 1.1)) })),
      });
      const before = JSON.stringify(l);
      if (!blocks([l]).length) continue;
      const f = suggestFix([l], cfg, mats);
      expect(JSON.stringify(l)).toBe(before); // 원래 요청을 고치지 않는다
      if (!f.solved) continue;
      solved++;
      const g = f.lines[0];
      expect(blocks([g]), before).toEqual([]);
      expect(g.plies.length).toBe(l.plies.length);
      expect(g.holes.length).toBe(l.holes.length);
      const n = g.qty / l.qty;
      expect(Number.isInteger(n)).toBe(true);
      expect([l.widthMm, Math.floor(l.widthMm / n)]).toContain(g.widthMm);
      expect([l.heightMm, Math.floor(l.heightMm / n)]).toContain(g.heightMm);
      if (n === 1) expect([g.widthMm, g.heightMm]).toEqual([l.widthMm, l.heightMm]);
    }
    expect(solved).toBeGreaterThan(200);
  });
});

describe("견적 엔진과의 연결", () => {
  const bad = line({ holes: [{ diameterMm: 8, xMm: 15, yMm: 1000 }] });
  it("제조 불가 견적에 대안의 추천가·출하일이 붙고, 그 값은 대안으로 직접 계산한 견적과 같다", () => {
    const r = runQuoteEngine(input([bad]), ctx());
    expect(r.blocked).toBe(true);
    expect(r.price.recommended === 0 || r.decision.verdict === "BLOCKED").toBe(true);
    const direct = runQuoteEngine(input(r.fix!.lines), ctx());
    expect(direct.blocked).toBe(false);
    expect(r.fix).toMatchObject({ solved: true, price: direct.price.recommended, verdict: direct.decision.verdict });
    expect(r.decision.alternatives[0]).toMatchObject({ code: "SPEC_FIX", price: direct.price.recommended });
  });
  it("판단 문장에 계산 내부 이름([L1])과 계산식을 내보내지 않는다", () => {
    const r = runQuoteEngine(input([bad]), ctx());
    const text = JSON.stringify([r.decision.reasons, r.decision.alternatives]);
    expect(text).not.toMatch(/\[L\d|× \d|근거:/);
    expect(r.decision.reasons[0].text).toBe("1번 품목 · 구멍 1 지름 8mm — 10mm 이상이어야 합니다 (유리 두께 이상)");
  });
  it("만들 수 있는 견적에는 대안 계산이 없다", () => {
    expect(runQuoteEngine(input([line()]), ctx()).fix).toBeUndefined();
  });
  it("영업용 결과의 대안에도 원가·마진이 없다", () => {
    const s = toSalesView(runQuoteEngine(input([bad]), ctx()));
    expect(Object.keys(s.fix!).sort()).toEqual(["cautions", "changes", "hints", "lines", "price", "shipDate", "solved", "verdict"]);
    expect(JSON.stringify(s.fix)).not.toMatch(/원가|마진|단가/);
  });
});
