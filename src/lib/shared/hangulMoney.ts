/** 금액 한글 표기 (견적서·거래명세서) — 예: 1,234,500 → "일금 일백이십삼만사천오백원정" */
const D = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"];
const S = ["", "십", "백", "천"];
const B = ["", "만", "억", "조"];

export function hangulWon(n: number): string {
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n) || n >= 1e16) return "";
  if (n === 0) return "일금 영원정";
  const digits = String(n);
  let out = "";
  const groups = Math.ceil(digits.length / 4);
  for (let g = groups - 1; g >= 0; g--) {
    const end = digits.length - g * 4;
    const part = digits.slice(Math.max(0, end - 4), end);
    let t = "";
    for (let i = 0; i < part.length; i++) {
      const d = Number(part[i]);
      if (d) t += D[d] + S[part.length - 1 - i];
    }
    if (t) out += t + B[g];
  }
  return `일금 ${out}원정`;
}
