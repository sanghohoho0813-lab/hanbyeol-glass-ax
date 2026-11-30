/** 화면 보기 허용 범위 — 운영(live)에서 시연 기능 제한 (v5.0) */
import { describe, expect, it } from "vitest";
import { allowedViews, effectiveView, presentationAllowed } from "@/lib/shared/deviceViews";

describe("화면 보기 허용 범위", () => {
  it("데모: 모두 3가지", () => {
    for (const r of ["ceo", "office", "production", "customer", null]) expect(allowedViews("demo", r)).toEqual(["pc", "mobile", "dual"]);
  });
  it("운영: PC+Mobile은 대표·사무실만 · 생산은 PC·Mobile · 거래처·비로그인은 바꾸기 없음", () => {
    expect(allowedViews("live", "ceo")).toContain("dual");
    expect(allowedViews("live", "office")).toContain("dual");
    expect(allowedViews("live", "production")).toEqual(["pc", "mobile"]);
    expect(allowedViews("live", "customer")).toEqual([]);
    expect(allowedViews("live", null)).toEqual([]);
  });
  it("저장된 보기가 허용되지 않으면 PC로", () => {
    expect(effectiveView("dual", allowedViews("live", "production"))).toBe("pc");
    expect(effectiveView("mobile", allowedViews("live", "production"))).toBe("mobile");
    expect(effectiveView("dual", [])).toBe("pc");
  });
  it("설명(프레젠테이션)은 데모 배포에서만", () => {
    expect(presentationAllowed("demo")).toBe(true);
    expect(presentationAllowed("live")).toBe(false);
  });
});
