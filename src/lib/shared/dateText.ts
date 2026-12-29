/**
 * 문장 속 날짜 — "2026-12-30"을 "12월 30일 (수)"로 (서버·계산 엔진·화면 공용, 시간대와 무관한 순수 계산).
 * 칸 하나에 놓이는 날짜는 client/format.ts의 day(), 문장에 섞이는 날짜는 이것을 쓴다.
 */
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
export function dayText(v: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? "");
  if (!m) return "미정";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  // 날짜 안의 칸은 줄바꿈되지 않는 칸 — "1월 / 4일 (월)"처럼 두 줄로 갈라지지 않게
  return `${Number(m[2])}월\u00a0${Number(m[3])}일\u00a0(${DOW[d.getUTCDay()]})`;
}
/** 기간 문구 속 날짜 — "2026-09-01~2026-10-01" → "2026.9.1~2026.10.1" (연도가 필요한 기준값·기간 표시용) */
export const periodText = (s: string) => s.replace(/(\d{4})-(\d{2})-(\d{2})/g, (_x, y: string, m: string, d: string) => `${y}.${Number(m)}.${Number(d)}`);
