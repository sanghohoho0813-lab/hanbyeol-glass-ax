/** 통합 검색 문자열 규칙 — 서버·화면 공용 (순수 함수) */

const CHO = ["ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];

/** 한글 음절을 초성으로 ("한빛창호" → "ㅎㅂㅊㅎ") · 다른 글자는 그대로 */
export function choseong(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.charCodeAt(0) - 0xac00;
    out += c >= 0 && c < 11172 ? CHO[Math.floor(c / 588)] : ch;
  }
  return out;
}

/** 초성으로만 된 검색어인가 (두 글자 이상 — 한 글자는 너무 넓다) */
export const isChoseong = (s: string) => /^[ㄱ-ㅎ]{2,}$/.test(s.replace(/\s+/g, ""));

/** 검색어 → 단어 목록 (최대 5개). 모든 단어가 들어 있어야 결과로 본다 */
export function searchTokens(q: string): string[] {
  return [...new Set(q.trim().toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 5);
}

/** SQL like 문자열로 — % _ \ 는 글자 그대로 찾는다 */
export const likeOf = (t: string) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** 화면 이름·메뉴처럼 이미 받은 목록에서 찾기 (띄어쓰기 무시 · 초성 포함) */
export function textMatches(hay: string, q: string): boolean {
  const flat = (hay + " " + hay.replace(/\s+/g, "")).toLowerCase();
  if (isChoseong(q)) return choseong(hay.replace(/\s+/g, "")).includes(q.replace(/\s+/g, ""));
  const toks = searchTokens(q);
  return toks.length > 0 && toks.every((t) => flat.includes(t));
}
