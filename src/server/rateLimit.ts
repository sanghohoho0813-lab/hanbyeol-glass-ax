/** 서버 인스턴스별 간단한 요청 횟수 제한 (고정 창). 서버리스 다중 인스턴스에서는 근사치 — DB 잠금(로그인 실패 잠금)과 함께 쓴다 */
import { AppError } from "@/lib/shared/errors";

const buckets = new Map<string, { n: number; reset: number }>();

export const RULES = {
  login: { limit: 30, windowMs: 10 * 60_000 },
  // 데모 역할 전환: 비밀번호가 없어 대입 공격 대상이 아니고 시연 중 자주 바꾼다 (데모 배포에만 존재)
  demoLogin: { limit: 200, windowMs: 10 * 60_000 },
  commands: { limit: 240, windowMs: 60_000 },
  queries: { limit: 600, windowMs: 60_000 },
  upload: { limit: 40, windowMs: 10 * 60_000 },
  publicLead: { limit: 5, windowMs: 60 * 60_000 },
  demoReset: { limit: 6, windowMs: 10 * 60_000 },
  setup: { limit: 10, windowMs: 10 * 60_000 },
} as const;

export function limit(rule: { limit: number; windowMs: number }, key: string) {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.reset <= now) {
    buckets.set(key, { n: 1, reset: now + rule.windowMs });
    if (buckets.size > 20_000) for (const [k, v] of buckets) if (v.reset <= now) buckets.delete(k);
    return;
  }
  b.n++;
  if (b.n > rule.limit) throw new AppError("RATE_LIMIT", "요청이 너무 많습니다. 잠시 후 다시 시도해주세요.");
}
