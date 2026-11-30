/** 기기 보기 허용 범위·표시 방식 — 운영(live)에서 시연 기능 제한 (v5.0) · 실제 기기에 맞게 + 좁은 화면 표시 (v5.2) */
import { describe, expect, it } from "vitest";
import { allowedViews, effectiveView, isToolEvent, presentationAllowed, resolveRender, safePath } from "@/lib/shared/deviceViews";

describe("기기 보기 허용 범위", () => {
  it("데모: 모두 4가지 (실제 기기에 맞게 · PC · 모바일 · PC+모바일)", () => {
    for (const r of ["ceo", "office", "production", "customer", null]) expect(allowedViews("demo", r)).toEqual(["auto", "pc", "mobile", "dual"]);
  });
  it("운영: PC+모바일은 대표·사무실만 · 생산은 기기 맞춤·PC·모바일 · 거래처·비로그인은 바꾸기 없음", () => {
    expect(allowedViews("live", "ceo")).toEqual(["auto", "pc", "mobile", "dual"]);
    expect(allowedViews("live", "office")).toContain("dual");
    expect(allowedViews("live", "production")).toEqual(["auto", "pc", "mobile"]);
    expect(allowedViews("live", "customer")).toEqual([]);
    expect(allowedViews("live", null)).toEqual([]);
  });
  it("저장된 보기가 허용되지 않으면 '실제 기기에 맞게'로", () => {
    expect(effectiveView("dual", allowedViews("live", "production"))).toBe("auto");
    expect(effectiveView("mobile", allowedViews("live", "production"))).toBe("mobile");
    expect(effectiveView("dual", [])).toBe("auto");
    expect(effectiveView("pc", [])).toBe("auto");
  });
  it("설명(프레젠테이션)은 데모 배포에서만", () => {
    expect(presentationAllowed("demo")).toBe(true);
    expect(presentationAllowed("live")).toBe(false);
  });
});

describe("기기 보기 표시 방식 (넓은 화면 / 좁은 화면)", () => {
  it("실제 기기에 맞게: 어느 기기든 그대로", () => {
    expect(resolveRender("auto", false)).toBe("native");
    expect(resolveRender("auto", true)).toBe("native");
  });
  it("PC: 넓으면 그대로 · 휴대폰이면 1280px 축소 미리보기 (PC 화면이 사라지지 않음)", () => {
    expect(resolveRender("pc", false)).toBe("native");
    expect(resolveRender("pc", true)).toBe("pcPreview");
  });
  it("모바일: 넓으면 390px 휴대폰 미리보기 · 휴대폰이면 그대로", () => {
    expect(resolveRender("mobile", false)).toBe("phone");
    expect(resolveRender("mobile", true)).toBe("native");
  });
  it("PC+모바일: 넓으면 나란히 · 휴대폰이면 탭 비교", () => {
    expect(resolveRender("dual", false)).toBe("dual");
    expect(resolveRender("dual", true)).toBe("dualTabs");
  });
  it("미리보기 iframe이 바깥 화면에 요청할 수 있는 도구 신호는 허용 목록만", () => {
    for (const ok of ["hb:tour", "hb:present", "hb:course"]) expect(isToolEvent(ok)).toBe(true);
    for (const bad of ["hb:reset", "hb:unauth", "", null, 1, "hb:session"]) expect(isToolEvent(bad)).toBe(false);
  });
});

describe("미리보기 iframe ↔ 부모 주소 메시지", () => {
  it("같은 사이트 안 경로만 받는다", () => {
    for (const ok of ["/ax", "/ax/quotes?status=CONVERTED", "/portal?as=cus_abc123", "/"]) expect(safePath(ok)).toBe(true);
  });
  it("다른 사이트로 나가는 주소·이상한 값은 거부", () => {
    for (const bad of ["//evil.com", "/\\evil.com", "/\\/evil.com", "https://evil.com", "javascript:alert(1)", "ax", "", "/ax\nx", null, 3, "/a".repeat(1100)]) expect(safePath(bad)).toBe(false);
  });
});
