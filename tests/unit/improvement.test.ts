/** 개선 조치 전후 비교: 기간·표본 기준, 우연 구분, 과장 금지 */
import { describe, expect, it } from "vitest";
import { chanceOf, IMPROVE_MAX_DAYS, IMPROVE_MIN_DAYS, IMPROVE_VERDICT_TEXT, improveVerdict, improveWindow } from "@/lib/engine/improvement";

const c = (defects: number, inspected: number) => ({ defects, inspected });

describe("비교 기간", () => {
  it("전후 같은 길이 · 오늘은 넣지 않는다", () => {
    expect(improveWindow("2026-11-01", "2026-11-21")).toEqual({ days: 20, beforeFrom: "2026-10-12", start: "2026-11-01", afterTo: "2026-11-21" });
    expect(improveWindow("2026-11-21", "2026-11-21").days).toBe(0);
  });
  it("최대 90일 · 중단한 조치는 중단일까지만", () => {
    expect(improveWindow("2026-01-01", "2026-12-01").days).toBe(IMPROVE_MAX_DAYS);
    expect(improveWindow("2026-11-01", "2026-12-01", "2026-11-16")).toMatchObject({ days: 15, afterTo: "2026-11-16" });
    expect(improveWindow("2026-11-01", "2026-11-10", "2026-12-16").days).toBe(9);
  });
});

describe("판단", () => {
  it("기간이나 검사 수량이 모자라면 좋아 보여도 판단하지 않는다", () => {
    expect(improveVerdict(IMPROVE_MIN_DAYS - 1, c(50, 500), c(0, 500))).toBe("WAIT");
    expect(improveVerdict(30, c(20, 99), c(0, 500))).toBe("SMALL");
    expect(improveVerdict(30, c(20, 500), c(0, 99))).toBe("SMALL");
  });
  it("우연으로 생길 수 있는 차이는 '줄었다'고 하지 않는다", () => {
    expect(improveVerdict(30, c(5, 200), c(3, 200))).toBe("UNCLEAR");
    expect(improveVerdict(30, c(3, 100), c(0, 100))).toBe("UNCLEAR");
  });
  it("뚜렷한 차이만 줄어듦·늘어남", () => {
    expect(improveVerdict(30, c(30, 500), c(8, 500))).toBe("DOWN");
    expect(improveVerdict(30, c(8, 500), c(30, 500))).toBe("UP");
    expect(improveVerdict(30, c(0, 500), c(0, 500))).toBe("NONE_BEFORE");
    expect(improveVerdict(30, c(0, 500), c(12, 500))).toBe("UP");
  });
  it("판단 문구는 조치 덕분이라고 단정하지 않는다", () => {
    for (const t of Object.values(IMPROVE_VERDICT_TEXT)) expect(t.label + t.detail).not.toMatch(/덕분|때문에|효과가 입증|개선되었습니다/);
  });
});

describe("우연 확률 (피셔 정확 검정)", () => {
  it("알려진 값과 같다", () => {
    // 참고값: [[1,9],[11,3]] → 0.002759… (교과서 예)
    expect(chanceOf(c(1, 10), c(11, 14))).toBeCloseTo(0.0027594561852, 9);
    expect(chanceOf(c(3, 4), c(1, 4))).toBeCloseTo(0.4857142857, 9);
  });
  it("앞뒤를 바꿔도 같고, 불량이 없으면 1, 큰 수에서도 유한하다", () => {
    expect(chanceOf(c(30, 500), c(8, 500))).toBeCloseTo(chanceOf(c(8, 500), c(30, 500)), 12);
    expect(chanceOf(c(0, 500), c(0, 500))).toBe(1);
    expect(chanceOf(c(0, 0), c(3, 10))).toBe(1);
    const p = chanceOf(c(900, 60000), c(700, 60000));
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(0.001);
  });
});
