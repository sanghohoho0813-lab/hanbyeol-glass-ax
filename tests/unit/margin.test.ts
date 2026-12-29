import { describe, expect, it } from "vitest";
import { MARGIN_MIN_N, quoteOutlook, rateOf, topPart, type MarginTotals } from "@/lib/engine/margin";

const t = (n: number, est: number, actual: number, revenue = 1_000_000): MarginTotals => ({ n, excluded: 0, revenue, est, actual });
const quote = { price: 1_000_000, estCost: 750_000, floorPrice: 850_000 };

describe("거래처별 실제 마진 — 말할 수 있을 때만 말한다", () => {
  it("정산 없음 · 표본 부족 · 원가 설정 변경은 숫자를 만들지 않는다", () => {
    expect(quoteOutlook(null, t(0, 0, 0), quote)).toEqual({ state: "NONE" });
    expect(quoteOutlook(t(0, 0, 0), t(0, 0, 0), quote)).toEqual({ state: "NONE" });
    expect(quoteOutlook(t(MARGIN_MIN_N - 1, 100, 200), t(MARGIN_MIN_N - 1, 100, 200), quote)).toEqual({ state: "SHORT", minN: MARGIN_MIN_N });
    expect(quoteOutlook(t(9, 100, 200), t(4, 100, 200), quote)).toEqual({ state: "COST_CHANGED", same: 4, minN: MARGIN_MIN_N });
  });
  it("같은 만큼 벌어질 때의 마진 · 최저 마진 아래 여부", () => {
    const ok = quoteOutlook(t(6, 700_000, 735_000), t(6, 700_000, 735_000), quote);
    expect(ok).toMatchObject({ state: "OK", same: 6, below: false });
    if (ok.state === "OK") {
      expect(ok.ratio).toBeCloseTo(1.05);
      expect(ok.margin).toBeCloseTo(0.2125);
      expect(ok.floorMargin).toBeCloseTo(100 / 850);
    }
    expect(quoteOutlook(t(6, 700_000, 910_000), t(6, 700_000, 910_000), quote)).toMatchObject({ state: "OK", below: true });
  });
  it("매출이 0이면 마진율을 만들지 않는다", () => {
    expect(rateOf(0, 100)).toBeNull();
    expect(rateOf(1000, 1100)).toBeCloseTo(-0.1);
  });
  it("가장 벌어진 항목은 전체 차이와 같은 방향에서만 고른다", () => {
    // 전체로는 더 들었는데 운송이 가장 크게 '덜' 들었다 → 운송을 원인으로 적지 않는다
    expect(topPart({ material: 30_000, delivery: -80_000, rework: 60_000 }, 10_000)).toEqual({ label: "파손·재작업", diff: 60_000 });
    expect(topPart({ material: 30_000, delivery: -80_000 }, -50_000)).toEqual({ label: "운송", diff: -80_000 });
    expect(topPart({ material: 0 }, 0)).toBeNull();
  });
});
