/**
 * 상단 시계 형식 (v5.2 Q20) — 한국 표준시 기준 `2026.11.30 (월) 12:40:08`
 * 기기 시간대와 상관없이 Asia/Seoul · 24시간제 · 초까지
 */
export interface KstParts {
  date: string;
  weekday: string;
  time: string;
  /** 화면 읽기 프로그램용 */
  spoken: string;
}

const FMT = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function kstParts(d: Date): KstParts {
  const p: Record<string, string> = {};
  for (const x of FMT.formatToParts(d)) p[x.type] = x.value;
  const hour = p.hour === "24" ? "00" : p.hour;
  return {
    date: `${p.year}.${p.month}.${p.day}`,
    weekday: p.weekday,
    time: `${hour}:${p.minute}:${p.second}`,
    spoken: `현재 한국 시간 ${p.year}년 ${Number(p.month)}월 ${Number(p.day)}일 ${p.weekday}요일 ${Number(hour)}시 ${Number(p.minute)}분`,
  };
}

/** `2026.11.30 (월) 12:40:08` */
export function kstText(d: Date): string {
  const k = kstParts(d);
  return `${k.date} (${k.weekday}) ${k.time}`;
}

export const CLOCK_RE = /^\d{4}\.\d{2}\.\d{2} \([월화수목금토일]\) \d{2}:\d{2}:\d{2}$/;
