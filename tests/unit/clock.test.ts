/** 상단 시계 형식 (v5.2 Q20) — 한국 시간 · 연.월.일 (요일) 시:분:초 · 기기 시간대와 무관 */
import { describe, expect, it } from "vitest";
import { CLOCK_RE, kstParts, kstText } from "@/lib/shared/clock";

describe("상단 시계", () => {
  it("형식: 2026.11.30 (월) 12:40:08", () => {
    expect(kstText(new Date("2026-11-30T03:40:08Z"))).toBe("2026.11.30 (월) 12:40:08");
    expect(CLOCK_RE.test(kstText(new Date()))).toBe(true);
  });
  it("한국 자정 경계: UTC 15:00 → 다음 날 00시 (24시가 아님)", () => {
    expect(kstText(new Date("2026-11-30T14:59:59Z"))).toBe("2026.11.30 (월) 23:59:59");
    expect(kstText(new Date("2026-11-30T15:00:00Z"))).toBe("2026.12.01 (화) 00:00:00");
  });
  it("요일 7개 모두 한 글자", () => {
    const seen = new Set<string>();
    for (let d = 0; d < 7; d++) seen.add(kstParts(new Date(Date.UTC(2026, 10, 30 + d, 3))).weekday);
    expect([...seen].sort().join("")).toBe([..."월화수목금토일"].sort().join(""));
  });
  it("화면 읽기용 문장", () => {
    expect(kstParts(new Date("2026-11-30T03:40:08Z")).spoken).toBe("현재 한국 시간 2026년 11월 30일 월요일 12시 40분");
  });
});
