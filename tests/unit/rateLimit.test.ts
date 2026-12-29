import { afterEach, describe, expect, it, vi } from "vitest";
import { RULES, limit } from "@/server/rateLimit";

afterEach(() => vi.useRealTimers());

describe("요청 횟수 제한", () => {
  it("한도까지는 되고, 넘으면 RATE_LIMIT · 다른 주소는 따로 센다 · 시간이 지나면 풀린다", () => {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    const rule = RULES.login;
    for (let i = 0; i < rule.limit; i++) limit(rule, "t:a");
    expect(() => limit(rule, "t:a")).toThrow(/요청이 너무 많습니다/);
    expect(() => limit(rule, "t:b")).not.toThrow();
    vi.advanceTimersByTime(rule.windowMs - 1);
    expect(() => limit(rule, "t:a")).toThrow(/요청이 너무 많습니다/);
    vi.advanceTimersByTime(1);
    expect(() => limit(rule, "t:a")).not.toThrow();
  });

  it("값을 느슨하게 바꾸면 알 수 있게 — 비밀번호 로그인 10분 30번 · 데모 역할 전환 10분 200번 · 공개 문의 1시간 5번", () => {
    expect(RULES.login).toEqual({ limit: 30, windowMs: 600_000 });
    expect(RULES.demoLogin).toEqual({ limit: 200, windowMs: 600_000 });
    expect(RULES.publicLead).toEqual({ limit: 5, windowMs: 3_600_000 });
  });
});
