/**
 * 불량 원인별 개선 조치 — 조치 전후 비교 (업무 기록 집계 · AI 모델 아님)
 *
 * - 비교 대상: 같은 길이의 기간 (조치 시작일 이전 N일 ↔ 이후 N일). 오늘은 아직 끝나지 않아 넣지 않는다.
 * - 값: 그 원인으로 불합격한 수량 ÷ 검사한 전체 수량 (검사 기록)
 * - 기간·표본이 모자라면 숫자만 보여 주고 판단은 하지 않는다. 우연으로도 생길 수 있는 차이는 "뚜렷하지 않음"으로 둔다.
 * - 줄었다고 해서 그 조치 때문이라고 단정하지 않는다 (물량·품목·작업자 변화가 함께 있을 수 있음).
 */
import { addDays, calendarDaysBetween } from "./calendar";

export const IMPROVE_MIN_DAYS = 14;
export const IMPROVE_MAX_DAYS = 90;
export const IMPROVE_MIN_INSPECTED = 100;

export interface ImproveWindow {
  /** 비교하는 날 수 (전·후 같음). 0이면 아직 비교할 수 없음 */
  days: number;
  /** [시작, 끝) — 끝 날짜는 포함하지 않는다 */
  beforeFrom: string;
  start: string;
  afterTo: string;
}

/** endedOn: 조치를 중단한 날 (그날부터는 조치 후 기간에 넣지 않는다) */
export function improveWindow(startedOn: string, today: string, endedOn?: string | null): ImproveWindow {
  const until = endedOn && endedOn < today ? endedOn : today;
  const days = Math.max(0, Math.min(IMPROVE_MAX_DAYS, calendarDaysBetween(startedOn, until)));
  return { days, beforeFrom: addDays(startedOn, -days), start: startedOn, afterTo: addDays(startedOn, days) };
}

export interface ImproveCount {
  inspected: number;
  defects: number;
}
/** WAIT 기간 부족 · SMALL 검사 수량 부족 · NONE_BEFORE 조치 전 불량 없음 · DOWN 줄어듦 · UP 늘어남 · UNCLEAR 뚜렷하지 않음 */
export type ImproveVerdict = "WAIT" | "SMALL" | "NONE_BEFORE" | "DOWN" | "UP" | "UNCLEAR";

export const rateOf = (c: ImproveCount) => (c.inspected > 0 ? c.defects / c.inspected : null);

const LOG_FACT: number[] = [0, 0];
function logFact(n: number): number {
  for (let i = LOG_FACT.length; i <= n; i++) LOG_FACT[i] = LOG_FACT[i - 1] + Math.log(i);
  return LOG_FACT[n];
}
const logChoose = (n: number, k: number) => logFact(n) - logFact(k) - logFact(n - k);

/** 두 기간의 불량 비율이 같은데도 이만큼 차이가 날 확률 (피셔 정확 검정 · 양쪽) — 불량 수가 적어도 쓸 수 있다 */
export function chanceOf(a: ImproveCount, b: ImproveCount): number {
  const n = a.inspected + b.inspected;
  const k = a.defects + b.defects;
  if (!a.inspected || !b.inspected || k === 0 || k === n) return 1;
  const lo = Math.max(0, k - b.inspected);
  const hi = Math.min(k, a.inspected);
  const base = logChoose(n, k);
  const p = (x: number) => Math.exp(logChoose(a.inspected, x) + logChoose(b.inspected, k - x) - base);
  const seen = p(a.defects);
  let sum = 0;
  for (let x = lo; x <= hi; x++) {
    const q = p(x);
    if (q <= seen * (1 + 1e-9)) sum += q;
  }
  return Math.min(1, sum);
}

export function improveVerdict(days: number, before: ImproveCount, after: ImproveCount): ImproveVerdict {
  if (days < IMPROVE_MIN_DAYS) return "WAIT";
  if (before.inspected < IMPROVE_MIN_INSPECTED || after.inspected < IMPROVE_MIN_INSPECTED) return "SMALL";
  if (before.defects === 0 && after.defects === 0) return "NONE_BEFORE";
  if (chanceOf(before, after) >= 0.05) return before.defects === 0 ? "NONE_BEFORE" : "UNCLEAR";
  return rateOf(after)! < rateOf(before)! ? "DOWN" : "UP";
}

export const IMPROVE_VERDICT_TEXT: Record<ImproveVerdict, { label: string; tone: "ok" | "bad" | "neutral"; detail: string }> = {
  WAIT: { label: "기간 부족", tone: "neutral", detail: `조치 뒤 ${IMPROVE_MIN_DAYS}일이 지나야 비교합니다` },
  SMALL: { label: "검사 수량 부족", tone: "neutral", detail: `조치 전후 각각 검사 ${IMPROVE_MIN_INSPECTED}장 이상이어야 판단합니다` },
  NONE_BEFORE: { label: "비교할 불량 없음", tone: "neutral", detail: "조치 전 같은 기간에 이 원인의 불량이 없었습니다" },
  DOWN: { label: "줄어듦", tone: "ok", detail: "조치 뒤 이 원인의 불량 비율이 낮아졌습니다" },
  UP: { label: "늘어남", tone: "bad", detail: "조치 뒤 이 원인의 불량 비율이 높아졌습니다" },
  UNCLEAR: { label: "뚜렷한 차이 없음", tone: "neutral", detail: "이 정도 차이는 우연으로도 생길 수 있습니다" },
};
