/** 표시 형식 (원·날짜·면적) */
export const won = (n: number | null | undefined) => (n === null || n === undefined || Number.isNaN(n) ? "—" : `${(Math.round(n) || 0).toLocaleString("ko-KR")}원`);
export const man = (n: number | null | undefined) => {
  if (n === null || n === undefined) return "—";
  // 만원 미만은 원 단위 그대로 ("0.0만원" 같은 표기 금지)
  if (Math.abs(n) < 10_000) return `${(Math.round(n) || 0).toLocaleString("ko-KR")}원`;
  const v = n / 10_000;
  const a = Math.abs(v);
  if (a >= 10_000) return `${(v / 10_000).toFixed(2)}억원`;
  return `${a >= 100 ? Math.round(v).toLocaleString("ko-KR") : v.toFixed(a < 10 ? 1 : 0)}만원`;
};
export const num = (n: number | null | undefined, d = 0) => (n === null || n === undefined ? "—" : n.toLocaleString("ko-KR", { maximumFractionDigits: d, minimumFractionDigits: d }));
/** 반올림해서 0이면 부호를 떼고 0으로 ("-0.0%" 표기 금지) */
export const pct = (r: number | null | undefined, d = 1) => (r === null || r === undefined ? "—" : `${(r * 100).toFixed(d).replace(/^-(0(?:\.0+)?)$/, "$1")}%`);
export const m2 = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n.toFixed(2)}㎡`);
const tz = "Asia/Seoul";
export function dt(v: string | Date | null | undefined, withTime = true) {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(v.length === 10 ? `${v}T00:00:00+09:00` : v) : v;
  if (Number.isNaN(d.getTime())) return "—";
  return together(new Intl.DateTimeFormat("ko-KR", { timeZone: tz, month: "2-digit", day: "2-digit", ...(withTime ? { hour: "2-digit", minute: "2-digit", hour12: false } : {}) }).format(d));
}
/** 날짜 안의 띄어쓰기를 줄바꿈되지 않는 칸으로 — "12. / 31. (목)"처럼 날짜가 두 줄로 갈라지지 않게 */
const together = (s: string) => s.replace(/ /g, "\u00a0");
/** 날짜("YYYY-MM-DD") 또는 시각(ISO·Date) → "11월 29일 (일)" 형식. 해석할 수 없으면 "—" */
export function day(v: string | Date | null | undefined) {
  if (!v) return "—";
  const d = typeof v === "string" ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00+09:00` : v) : v;
  if (Number.isNaN(d.getTime())) return "—";
  return together(new Intl.DateTimeFormat("ko-KR", { timeZone: tz, month: "numeric", day: "numeric", weekday: "short" }).format(d));
}
/** 시각만 "08:30" (한국 시간) */
export function hm(v: string | Date | null | undefined) {
  if (!v) return "—";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d);
}
/** 시각을 한국 날짜 문자열(YYYY-MM-DD)로 */
export function ymd(v: string | Date | null | undefined) {
  if (!v) return "";
  const d = typeof v === "string" ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T00:00:00+09:00` : v) : v;
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
export function ago(v: string | Date | null | undefined) {
  if (!v) return "—";
  const ms = Date.now() - new Date(v).getTime();
  if (Number.isNaN(ms)) return "—";
  const h = ms / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(ms / 60_000))}분 전`;
  if (h < 24) return `${Math.round(h)}시간 전`;
  return `${Math.round(h / 24)}일 전`;
}
export function todayStr() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}
