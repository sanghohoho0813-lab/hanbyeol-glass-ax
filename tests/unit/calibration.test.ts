/** 원가 보정: 이미 적용한 보정은 되돌린 뒤 비교 · 효과는 운영 기록·충분한 표본일 때만 말한다 */
import { describe, expect, it } from "vitest";
import { calibrationEffect, materialRatio, stats, usableCloseout, type VersionAccuracy } from "@/lib/engine/calibration";
import { costConfirmed, costSourceLabel } from "@/lib/engine/config";

describe("원판 보정률", () => {
  it("보정을 적용한 뒤에도 같은 현장이면 같은 보정률을 제안한다 (0으로 되돌아가지 않는다)", () => {
    // 현장은 늘 계획보다 원판을 4% 더 쓴다
    const before = [100_000, 250_000, 80_000].map((x) => materialRatio({ estMaterial: x, actualMaterial: x * 1.04, appliedRate: 0 }));
    expect(stats(before).mean - 1).toBeCloseTo(0.04, 10);
    // 4% 보정이 들어간 견적: 예상이 이미 1.04배 → 실제와 같다. 그래도 필요한 보정률은 여전히 4%
    const after = [100_000, 250_000, 80_000].map((x) => materialRatio({ estMaterial: x * 1.04, actualMaterial: x * 1.04, appliedRate: 0.04 }));
    expect(stats(after).mean - 1).toBeCloseTo(0.04, 10);
  });
  it("원판·잔재 원가 기록이 없는 정산은 표본이 아니다", () => {
    expect(usableCloseout(undefined)).toBe(true);
    expect(usableCloseout(["실제 운송비 미기록 — 기본 산식으로 추정"])).toBe(true);
    for (const m of ["재단 계획(원판 소비) 기록 없음", "잔재 원가 기준 없음 (수기 등록 잔재 · 0원으로 계산)", "원판 단가 확인 전(가설 기준 단가) LOT 사용"]) expect(usableCloseout([m]), m).toBe(false);
  });
});

describe("보정 전후 비교", () => {
  const V = (xs: [number, string][]) => xs.map(([version, source]) => ({ version, source }));
  const A = (version: number, n: number, abs: number): VersionAccuracy => ({ version, source: "", n, bias: 0, abs });
  it("보정이 없으면 NONE · 보정 뒤 정산이 없으면 WAITING", () => {
    expect(calibrationEffect(V([[1, "COST_TABLE"]]), [A(1, 9, 0.05)], 5, true).state).toBe("NONE");
    expect(calibrationEffect(V([[1, "COST_TABLE"], [2, "CALIBRATION"]]), [A(1, 9, 0.05)], 5, true)).toEqual({ state: "WAITING", version: 2 });
  });
  it("운영 기록 + 양쪽 표본이 충분할 때만 나아짐·나빠짐", () => {
    const v = V([[1, "COST_TABLE"], [2, "CALIBRATION"]]);
    expect(calibrationEffect(v, [A(1, 9, 0.08), A(2, 4, 0.02)], 5, true).state).toBe("SHORT");
    expect(calibrationEffect(v, [A(1, 9, 0.08), A(2, 6, 0.02)], 5, false).state).toBe("DEMO");
    expect(calibrationEffect(v, [A(1, 9, 0.08), A(2, 6, 0.02)], 5, true).state).toBe("BETTER");
    expect(calibrationEffect(v, [A(1, 9, 0.02), A(2, 6, 0.08)], 5, true).state).toBe("WORSE");
    expect(calibrationEffect(v, [A(1, 9, 0.05), A(2, 6, 0.052)], 5, true).state).toBe("SAME");
  });
  it("연달아 적용한 보정(원판 → 파손)은 묶어서, 그 앞 버전과 비교 · 보정 뒤 수기 수정 버전도 '이후'", () => {
    // v4는 마진 같은 정책값만 바꾼 버전 (원가 값 지문이 v3과 같다)
    const v = V([[1, "COST_TABLE"], [2, "CALIBRATION"], [3, "CALIBRATION"], [4, "MANUAL"]]).map((x) => ({ ...x, costKey: x.version === 4 ? "k3" : `k${x.version}` }));
    const e = calibrationEffect(v, [A(1, 9, 0.08), A(4, 6, 0.03)], 5, true);
    expect(e).toMatchObject({ state: "BETTER", before: { version: 1 }, after: { version: 4 } });
  });
  it("그 사이 원가표·원가 값이 바뀌었으면 보정 효과라고 하지 않는다", () => {
    const e = (xs: [number, string][], acc: VersionAccuracy[]) => calibrationEffect(V(xs).map((x) => ({ ...x, costKey: `k${x.version}` })), acc, 5, true).state;
    expect(e([[1, "DEMO_DEFAULT"], [2, "CALIBRATION"], [3, "COST_TABLE"]], [A(1, 9, 0.2), A(3, 10, 0.03)])).toBe("MIXED");
    expect(e([[1, "DEMO_DEFAULT"], [2, "COST_TABLE"], [3, "CALIBRATION"]], [A(1, 9, 0.2), A(3, 10, 0.03)])).toBe("MIXED");
    expect(e([[1, "COST_TABLE"], [2, "CALIBRATION"], [3, "CALIBRATION"], [4, "MANUAL"]], [A(1, 9, 0.08), A(4, 6, 0.03)])).toBe("MIXED");
    // 지문이 없으면 보정이 아닌 버전은 원가가 바뀐 것으로 본다
    expect(calibrationEffect(V([[1, "COST_TABLE"], [2, "CALIBRATION"], [3, "MANUAL"]]), [A(1, 9, 0.08), A(3, 6, 0.03)], 5, true).state).toBe("MIXED");
    // 비교하는 두 버전 앞에서 바뀐 것은 상관없다
    expect(e([[1, "DEMO_DEFAULT"], [2, "COST_TABLE"], [3, "CALIBRATION"]], [A(2, 9, 0.08), A(3, 6, 0.03)])).toBe("BETTER");
  });
});

describe("원가 설정의 바탕", () => {
  it("실제 원가표로 확인한 바탕만 '확인' — 보정·수기 수정은 확인이 아니다", () => {
    expect(costConfirmed({ source: "COST_TABLE", baseSource: "COST_TABLE" })).toBe(true);
    expect(costConfirmed({ source: "CALIBRATION", baseSource: "COST_TABLE" })).toBe(true);
    for (const c of [{ source: "DEMO_DEFAULT" }, { source: "MANUAL" }, { source: "CALIBRATION" }, { source: "CALIBRATION", baseSource: "DEMO_DEFAULT" }, { source: "CALIBRATION", baseSource: "MANUAL" }] as const) expect(costConfirmed(c), JSON.stringify(c)).toBe(false);
    expect(costConfirmed(null)).toBe(false);
    expect(costSourceLabel({ source: "CALIBRATION", baseSource: "DEMO_DEFAULT" })).toBe("정산 보정 · 바탕은 데모 기본값");
  });
});
