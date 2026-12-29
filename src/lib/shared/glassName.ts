/** 거래처가 보는 글에서 재질 코드(CL8)를 이름(투명 8mm)으로 — 저장된 품목 설명은 그대로 두고 보여 줄 때만 바꾼다 */
export type GlassNames = Map<string, string>;

export function plainGlass(text: string, names: GlassNames): string {
  if (!names.size) return text;
  const ids = [...names.keys()].sort((a, b) => b.length - a.length).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const one = `(?:${ids.join("|")})`;
  // 'CL6+CL6'처럼 이어 적은 판은 사이를 띄운다
  return text.replace(new RegExp(`(?<![A-Za-z0-9])${one}(?:\\+${one})*(?![A-Za-z0-9])`, "g"), (m) => m.split("+").map((x) => names.get(x) ?? x).join(" + "));
}

export const pliesName = (plies: { materialId: string }[], names: GlassNames) => plies.map((p) => names.get(p.materialId) ?? p.materialId).join(" + ");
