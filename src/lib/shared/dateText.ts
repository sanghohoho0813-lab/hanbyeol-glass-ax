/**
 * 문장 속 날짜 — "2026-12-30"을 "12월 30일 (수)"로 (서버·계산 엔진·화면 공용, 시간대와 무관한 순수 계산).
 * 칸 하나에 놓이는 날짜는 client/format.ts의 day(), 문장에 섞이는 날짜는 이것을 쓴다.
 */
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
export function dayText(v: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? "");
  if (!m) return "미정";
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return `${Number(m[2])}월 ${Number(m[3])}일 (${DOW[d.getUTCDay()]})`;
}
