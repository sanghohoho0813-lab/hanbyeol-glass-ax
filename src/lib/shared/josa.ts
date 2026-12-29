/**
 * 조사 고르기 — "수량을(를)"처럼 두 가지를 함께 적지 않고 읽는 소리에 맞춘다.
 * 한글은 받침, 숫자는 읽는 소리(1 일·3 삼·6 육·7 칠·8 팔·0 영/십/백/천)로 판단하고, 알 수 없으면(영문 등) 두 가지를 함께 적는다.
 */
const PAIRS = { 을: ["을", "를"], 이: ["이", "가"], 은: ["은", "는"], 과: ["과", "와"], 으로: ["으로", "로"] } as const;
export type Josa = keyof typeof PAIRS;

const DIGIT_FINAL = "013678";
const DIGIT_RIEUL = "178";

/** 받침: true / false / null(모름) · rieul = ㄹ 받침 (으로 → 로) */
function finalOf(word: string): { final: boolean; rieul: boolean } | null {
  const ch = word.replace(/["'’”)\]\s.]+$/, "").at(-1);
  if (!ch) return null;
  if (/mm$/.test(word)) return { final: false, rieul: false }; // 밀리미터
  if (/\d/.test(ch)) return { final: DIGIT_FINAL.includes(ch), rieul: DIGIT_RIEUL.includes(ch) };
  const code = ch.charCodeAt(0) - 0xac00;
  if (code < 0 || code > 11171) return null;
  return { final: code % 28 !== 0, rieul: code % 28 === 8 };
}

/** josa("수량", "을") → "수량을" · josa("두께", "을") → "두께를" */
export function josa(word: string | number, kind: Josa): string {
  const w = String(word);
  const [withFinal, without] = PAIRS[kind];
  const f = finalOf(w);
  if (!f) return w + (kind === "으로" ? "(으)로" : `${withFinal}(${without})`);
  return w + (f.final && !(kind === "으로" && f.rieul) ? withFinal : without);
}
