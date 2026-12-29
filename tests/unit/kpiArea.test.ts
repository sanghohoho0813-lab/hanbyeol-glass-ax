import { describe, expect, it } from "vitest";
import { goodGlassM2 } from "@/lib/engine/kpi";

describe("KPI-1 분모 — 합격 제품에 들어간 판유리 면적", () => {
  const b = { units: 28, totalUnits: 28, plies: 1, unitM2: 1.5 };
  it("단판: 합격 수량 × 제품 면적", () => {
    expect(goodGlassM2({ ...b, passed: 28 })).toBe(42);
    expect(goodGlassM2({ ...b, passed: 14 })).toBe(21);
    expect(goodGlassM2({ ...b, passed: 0 })).toBe(0);
  });
  it("같은 재질 2판 접합: 판 수만큼 (이전에는 절반만 세어 ㎡당 원가가 2배로 보였다)", () => {
    expect(goodGlassM2({ ...b, plies: 2, passed: 28 })).toBe(84);
    // 절반만 합격하면 절반 — 이전 계산은 전량 합격과 같은 값을 냈다
    expect(goodGlassM2({ ...b, plies: 2, passed: 14 })).toBe(42);
  });
  it("원 계획 + 재제작 계획: 합격분을 두 계획에 나눠 합이 정확히 합격 면적", () => {
    const x = goodGlassM2({ units: 28, totalUnits: 30, passed: 28, plies: 2, unitM2: 1 });
    const y = goodGlassM2({ units: 2, totalUnits: 30, passed: 28, plies: 2, unitM2: 1 });
    expect(x + y).toBeCloseTo(56, 9);
  });
  it("합격 수량이 자른 수량보다 많게 기록돼도 자른 만큼까지만", () => {
    expect(goodGlassM2({ ...b, passed: 99 })).toBe(42);
  });
});
