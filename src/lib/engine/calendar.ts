/** 근무일 달력 (Asia/Seoul 날짜 문자열 YYYY-MM-DD 기준, 시각 없음) */
import type { FactoryConfig } from "./config";

export function parseDay(d: string): Date {
  const [y, m, day] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

export function fmtDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: string, n: number): string {
  const x = parseDay(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fmtDay(x);
}

export function isWorkday(d: string, cfg: Pick<FactoryConfig, "workdays" | "holidays">): boolean {
  const dow = parseDay(d).getUTCDay();
  return cfg.workdays.includes(dow) && !cfg.holidays.includes(d);
}

/** d가 근무일이면 d, 아니면 다음 근무일 */
export function nextWorkday(d: string, cfg: Pick<FactoryConfig, "workdays" | "holidays">): string {
  let x = d;
  for (let i = 0; i < 400 && !isWorkday(x, cfg); i++) x = addDays(x, 1);
  return x;
}

export function addWorkdays(d: string, n: number, cfg: Pick<FactoryConfig, "workdays" | "holidays">): string {
  let x = nextWorkday(d, cfg);
  for (let i = 0; i < n; i++) x = nextWorkday(addDays(x, 1), cfg);
  return x;
}

/** d가 근무일이면 d, 아니면 바로 앞 근무일 */
export function prevWorkday(d: string, cfg: Pick<FactoryConfig, "workdays" | "holidays">): string {
  let x = d;
  for (let i = 0; i < 400 && !isWorkday(x, cfg); i++) x = addDays(x, -1);
  return x;
}

/**
 * 견적의 약속 출하일.
 *  - 희망일이 가장 빠른 출하일 이후면 희망일을 지킨다 (휴무일이면 그 앞 근무일 — 쉬는 날을 약속하지 않는다)
 *  - 희망일이 없거나 맞출 수 없으면 가장 빠른 출하일 + 회사가 정한 여유 근무일
 */
export function promiseDateOf(earliest: string, requested: string | null | undefined, cfg: Pick<FactoryConfig, "workdays" | "holidays"> & { promiseBufferDays?: number }): string {
  if (requested && requested >= earliest) {
    const p = prevWorkday(requested, cfg);
    return p < earliest ? earliest : p;
  }
  return addWorkdays(earliest, cfg.promiseBufferDays ?? 0, cfg);
}

/** a → b 사이 근무일 수 (b가 늦으면 양수) */
export function workdaysBetween(a: string, b: string, cfg: Pick<FactoryConfig, "workdays" | "holidays">): number {
  if (a === b) return 0;
  const sign = a < b ? 1 : -1;
  let [x, end] = sign > 0 ? [a, b] : [b, a];
  let n = 0;
  for (let i = 0; i < 2000 && x < end; i++) {
    x = addDays(x, 1);
    if (isWorkday(x, cfg)) n++;
  }
  return n * sign;
}

export function calendarDaysBetween(a: string, b: string): number {
  return Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86_400_000);
}

/** 서울 기준 오늘 날짜 */
export function todaySeoul(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
