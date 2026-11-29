import { describe, expect, it } from "vitest";
import { isGuillotine, nestBaseline, nestOptimized, validateNest, type NestOptions, type NestPiece, type NestStock } from "@/lib/engine/nesting";
import { mulberry32 } from "@/lib/engine/types";

const opts = (useRemnants = false): NestOptions => ({
  kerfMm: 4,
  trimMm: 10,
  remnantTrimMm: 5,
  remnantRule: { minShortMm: 300, minLongMm: 500, minAreaM2: 0.2 },
  useRemnants,
  allowShortage: true,
});

const sheet = (id = "CL8-3660x2440", w = 3660, h = 2440, available = 50, unitCost = 121_400): NestStock => ({ kind: "SHEET", id, materialId: "CL8", w, h, unitCost, available });

function pieces(list: [number, number, number, boolean?][], material = "CL8"): NestPiece[] {
  const out: NestPiece[] = [];
  list.forEach(([w, h, qty, rot = true], li) => {
    for (let i = 0; i < qty; i++) out.push({ id: `L${li + 1}#${i + 1}`, ref: `L${li + 1}`, materialId: material, w, h, rotatable: rot });
  });
  return out;
}

function randomSet(seed: number, n: number): NestPiece[] {
  const r = mulberry32(seed);
  return Array.from({ length: n }, (_, i) => ({
    id: `R${i}`,
    ref: `R${i % 5}`,
    materialId: "CL8",
    w: 200 + Math.floor(r() * 1600),
    h: 200 + Math.floor(r() * 1200),
    rotatable: r() > 0.25,
  }));
}

describe("원판 배치 엔진", () => {
  it("단일 조각은 원판 1장, 자동검증 이상 없음", () => {
    const ps = pieces([[1000, 800, 1]]);
    const res = nestOptimized(ps, [sheet()], opts());
    expect(res.metrics.newSheets).toBe(1);
    expect(res.unplaced).toHaveLength(0);
    expect(validateNest(res, ps, [sheet()], opts())).toEqual([]);
    // 남은 영역에 재사용 잔재가 생긴다
    expect(res.metrics.reusableRemnants).toBeGreaterThan(0);
  });

  it("조각 면적 합이 원판보다 크면 2장 이상 — 면적 하한을 어기지 않는다", () => {
    const ps = pieces([[1800, 1200, 9]]);
    const res = nestOptimized(ps, [sheet()], opts());
    const usable = ((3660 - 20) * (2440 - 20)) / 1e6;
    const area = (1800 * 1200 * 9) / 1e6;
    expect(res.metrics.newSheets).toBeGreaterThanOrEqual(Math.ceil(area / usable));
    expect(validateNest(res, ps, [sheet()], opts())).toEqual([]);
  });

  it("입력을 바꾸면 결과가 바뀐다 (고정 결과가 아님)", () => {
    const a = nestOptimized(pieces([[900, 600, 10]]), [sheet()], opts());
    const b = nestOptimized(pieces([[900, 600, 30]]), [sheet()], opts());
    expect(b.metrics.newSheets).toBeGreaterThan(a.metrics.newSheets);
    expect(b.metrics.productAreaM2).toBeCloseTo(a.metrics.productAreaM2 * 3, 6);
  });

  it("같은 입력 → 같은 결과 (시드 고정, 견적 스냅샷 재현)", () => {
    const ps = randomSet(7, 40);
    const a = nestOptimized(ps, [sheet()], opts());
    const b = nestOptimized(ps, [sheet()], opts());
    expect(JSON.stringify(a.stocks)).toEqual(JSON.stringify(b.stocks));
  });

  it("회전 금지 조각은 회전 배치되지 않는다", () => {
    const ps = pieces([[2400, 300, 12, false]]);
    const res = nestOptimized(ps, [sheet()], opts());
    expect(res.stocks.flatMap((s) => s.placements).every((p) => !p.rotated)).toBe(true);
    expect(validateNest(res, ps, [sheet()], opts())).toEqual([]);
  });

  it("세로로만 들어가는 조각은 회전 허용 시 배치, 금지 시 배치 불가로 보고", () => {
    const tall = [{ id: "T#1", ref: "T", materialId: "CL8", w: 2000, h: 3000, rotatable: true }];
    const ok = nestOptimized(tall, [sheet()], opts());
    expect(ok.unplaced).toHaveLength(0);
    expect(ok.stocks[0].placements[0].rotated).toBe(true);
    const fixed = [{ ...tall[0], rotatable: false }];
    const no = nestOptimized(fixed, [sheet()], opts());
    expect(no.unplaced).toHaveLength(1);
    expect(validateNest(no, fixed, [sheet()], opts())).toEqual([]);
  });

  it("재사용 잔재를 먼저 쓰고, 같은 잔재를 두 번 쓰지 않는다", () => {
    const ps = pieces([[600, 500, 3]]);
    const rems: NestStock[] = [
      { kind: "REMNANT", id: "RM-1", materialId: "CL8", w: 1300, h: 700, unitCost: 0, available: 1 },
      { kind: "REMNANT", id: "RM-2", materialId: "CL8", w: 700, h: 620, unitCost: 0, available: 1 },
    ];
    const stocks = [...rems, sheet()];
    const res = nestOptimized(ps, stocks, opts(true));
    expect(res.metrics.newSheets).toBe(0);
    expect(res.metrics.remnantsUsed).toBe(2);
    expect(validateNest(res, ps, stocks, opts(true))).toEqual([]);
    // 이미 다른 계획에서 쓴 잔재가 겹치면 검증이 잡아낸다
    expect(validateNest(res, ps, stocks, opts(true), ["RM-1"]).some((i) => i.code === "REMNANT_REUSED")).toBe(true);
  });

  it("다른 재질 원판에는 배치하지 않는다 / 검증기가 재질 불일치를 잡는다", () => {
    const ps = pieces([[500, 500, 2]], "CL10");
    const res = nestOptimized(ps, [sheet()], opts());
    expect(res.stocks).toHaveLength(0);
    // 강제로 잘못된 결과를 만들어 검증기를 시험
    const bad = nestOptimized(pieces([[500, 500, 2]]), [sheet()], opts());
    const issues = validateNest(bad, ps.map((p) => ({ ...p, id: p.id })), [sheet()], opts());
    expect(issues.some((i) => i.code === "MATERIAL_MISMATCH")).toBe(true);
  });

  it("검증기: 겹침·영역 초과·절단 여유 부족·Guillotine 불가를 잡는다", () => {
    const ps = pieces([[1000, 1000, 2]]);
    const res = nestOptimized(ps, [sheet()], opts());
    const broken = structuredClone(res);
    broken.stocks[0].placements[1].x = broken.stocks[0].placements[0].x + 500;
    broken.stocks[0].placements[1].y = broken.stocks[0].placements[0].y;
    expect(validateNest(broken, ps, [sheet()], opts()).some((i) => i.code === "OVERLAP")).toBe(true);
    const out = structuredClone(res);
    out.stocks[0].placements[0].x = 3000;
    expect(validateNest(out, ps, [sheet()], opts()).some((i) => i.code === "OUT_OF_BOUNDS")).toBe(true);
    const tight = structuredClone(res);
    const [a, b] = tight.stocks[0].placements;
    b.x = a.x + a.w + 1;
    b.y = a.y;
    expect(validateNest(tight, ps, [sheet()], opts()).some((i) => i.code === "OVERLAP")).toBe(true);
    // 바람개비(pinwheel) 배치는 관통 직선으로 분리 불가
    const pinwheel = [
      { x: 0, y: 0, w: 2, h: 1 },
      { x: 2, y: 0, w: 1, h: 2 },
      { x: 1, y: 2, w: 2, h: 1 },
      { x: 0, y: 1, w: 1, h: 2 },
      { x: 1, y: 1, w: 1, h: 1 },
    ];
    expect(isGuillotine(pinwheel)).toBe(false);
    expect(isGuillotine([{ x: 0, y: 0, w: 1, h: 1 }, { x: 1, y: 0, w: 1, h: 1 }, { x: 0, y: 1, w: 2, h: 1 }])).toBe(true);
  });

  it("무작위 30세트: 최적화·일반 방식 모두 검증 통과, 최적화가 일반 방식보다 원판을 더 쓰지 않는다", () => {
    let better = 0;
    for (let s = 1; s <= 30; s++) {
      const ps = randomSet(s * 101, 25 + (s % 4) * 10);
      const stocks = [sheet(), sheet("CL8-3300x2140", 3300, 2140, 50, 96_000)];
      const o = nestOptimized(ps, stocks, opts());
      const b = nestBaseline(ps, stocks, opts());
      expect(validateNest(o, ps, stocks, opts())).toEqual([]);
      expect(validateNest(b, ps, stocks, opts())).toEqual([]);
      expect(o.metrics.newSheetCost).toBeLessThanOrEqual(b.metrics.newSheetCost);
      if (o.metrics.newSheetCost < b.metrics.newSheetCost) better++;
    }
    // 동일 조건 비교에서 개선이 실제로 나오는지 (전체 비교 결과는 /ax/lab 시험에서 재현)
    expect(better).toBeGreaterThan(5);
  });

  it("재고보다 많이 필요하면 부족분을 표시한다", () => {
    const ps = pieces([[1800, 1200, 12]]);
    const res = nestOptimized(ps, [sheet("CL8-3660x2440", 3660, 2440, 1)], opts());
    expect(res.metrics.shortageSheets).toBeGreaterThan(0);
  });
});
