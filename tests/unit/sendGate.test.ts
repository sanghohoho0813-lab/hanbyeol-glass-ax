import { describe, expect, it } from "vitest";
import { needsCeoCheck, type ShellGate } from "@/lib/shared/sendGate";

const s = (o: Partial<ShellGate> = {}): ShellGate => ({ mode: "live", company: { practiceMode: false }, config: { status: "HYPOTHESIS" }, cost: { confirmed: true }, ...o });

describe("가설 상태에서 보내기 — 화면이 서버와 같은 규칙을 말한다 (RT9-3)", () => {
  it("운영에서 제조조건이 가설이면 대표 확인이 필요하다", () => {
    expect(needsCeoCheck(s(), "price")).toBe(true);
    expect(needsCeoCheck(s(), "spec")).toBe(true);
    expect(needsCeoCheck(s({ config: { status: "CONFIRMED" } }), "spec")).toBe(false);
  });
  it("원가 확인 여부는 가격을 보낼 때만 본다 (대안 사양에는 가격이 없다)", () => {
    const x = s({ config: { status: "CONFIRMED" }, cost: { confirmed: false } });
    expect(needsCeoCheck(x, "price")).toBe(true);
    expect(needsCeoCheck(x, "spec")).toBe(false);
  });
  it("연습 모드·데모는 서버가 막지 않으므로 화면도 막지 않는다", () => {
    for (const x of [s({ company: { practiceMode: true } }), s({ mode: "demo" })]) for (const w of ["price", "spec"] as const) expect(needsCeoCheck(x, w)).toBe(false);
    expect(needsCeoCheck(undefined, "price")).toBe(false);
  });
});
