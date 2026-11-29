/**
 * Canonical 7 Theme × 6 Core Color (Unified v4.x C절)
 * Theme = Shell·Active·CTA·강조·차트 분위기만 바꾼다. 본문·표·폼·모달 Neutral, 의미색(성공/경고/오류/정보), 그룹 아이콘 색은 분리.
 * 기본: 07 Pure White (밝고 절제된 건축자재 브랜드 톤 — 흑백 + 코퍼 하이라이트).
 */
export type ThemeId = "deep-navy" | "navy-gold" | "emerald-gold" | "forest-sage" | "deep-teal" | "onyx-gold" | "pure-white";

export interface ThemeDef {
  id: ThemeId;
  no: string;
  name: string;
  core: { shell: string; primary: string; secondary: string; accent: string; highlight: string; soft: string };
  shellLight: boolean;
  cta: keyof ThemeDef["core"];
  active: keyof ThemeDef["core"];
  wordmark: keyof ThemeDef["core"];
}

export const THEMES: ThemeDef[] = [
  { id: "deep-navy", no: "01", name: "Deep Navy Blue", core: { shell: "#0B1830", primary: "#2457D6", secondary: "#1687A7", accent: "#17A889", highlight: "#E7C873", soft: "#DCE8F7" }, shellLight: false, cta: "primary", active: "primary", wordmark: "highlight" },
  { id: "navy-gold", no: "02", name: "Navy Gold", core: { shell: "#111A2D", primary: "#2847A7", secondary: "#A37A28", accent: "#D0A84B", highlight: "#F0D995", soft: "#EFE8D7" }, shellLight: false, cta: "primary", active: "primary", wordmark: "highlight" },
  { id: "emerald-gold", no: "03", name: "Emerald Gold", core: { shell: "#11332B", primary: "#0E7663", secondary: "#2C9277", accent: "#B4862A", highlight: "#E8CE88", soft: "#E2F0EA" }, shellLight: false, cta: "primary", active: "primary", wordmark: "highlight" },
  { id: "forest-sage", no: "04", name: "Forest Sage", core: { shell: "#17352C", primary: "#356E58", secondary: "#73977E", accent: "#A58E4D", highlight: "#D9D2AA", soft: "#E5ECE5" }, shellLight: false, cta: "primary", active: "primary", wordmark: "highlight" },
  { id: "deep-teal", no: "05", name: "Deep Teal", core: { shell: "#08323A", primary: "#087A83", secondary: "#1597A3", accent: "#D2704C", highlight: "#E9B59B", soft: "#DDEDEF" }, shellLight: false, cta: "primary", active: "primary", wordmark: "highlight" },
  { id: "onyx-gold", no: "06", name: "Onyx Gold", core: { shell: "#15171C", primary: "#343942", secondary: "#6A717C", accent: "#B89032", highlight: "#E0C76F", soft: "#E6E8EC" }, shellLight: false, cta: "accent", active: "accent", wordmark: "highlight" },
  { id: "pure-white", no: "07", name: "Pure White", core: { shell: "#FFFFFF", primary: "#171B20", secondary: "#343B44", accent: "#6B7680", highlight: "#D47A4A", soft: "#FAFAF8" }, shellLight: true, cta: "primary", active: "highlight", wordmark: "highlight" },
];

export const DEFAULT_THEME: ThemeId = "pure-white";

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (c: number[]) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("").toUpperCase();
const lum = (c: number[]) => {
  const a = c.map((v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
};
export function contrast(a: string, b: string): number {
  const [l1, l2] = [lum(rgb(a)), lum(rgb(b))];
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
export const mix = (a: string, b: string, pA: number) => toHex(rgb(a).map((v, i) => v * pA + rgb(b)[i] * (1 - pA)));
/** 글자가 올라가는 파생 토큰만 대비 4.6:1 이상이 될 때까지 어둡게 (Core 6색은 그대로) */
export function ensureContrast(fg: string, bg: string, min = 4.6): string {
  let c = fg;
  for (let k = 0; k < 45 && contrast(c, bg) < min; k++) c = mix(fg, "#000000", 1 - (k + 1) * 0.02);
  return c;
}

export function themeTokens(t: ThemeDef) {
  const c = t.core;
  const active = c[t.active];
  const activeSoft = mix(active, "#FFFFFF", 0.12);
  return {
    cta: ensureContrast(c[t.cta], "#FFFFFF"),
    activeSolid: ensureContrast(active, "#FFFFFF"),
    activeSoft,
    // 강조 글자는 흰 배경이 아니라 옅은 강조 배경(배지·선택 탭) 위에서도 4.5:1 이상
    ink: ensureContrast(c[t.active === "highlight" && t.shellLight ? "highlight" : t.active], activeSoft, 4.6),
    wordmark: ensureContrast(c[t.wordmark], c.shell, 4.6),
    chart1: c.primary === "#171B20" ? "#2B3138" : c.primary,
    chart2: c.highlight,
    chart3: c.secondary,
  };
}

export function themeCss(): string {
  return THEMES.map((t) => {
    const c = t.core;
    const k = themeTokens(t);
    const dark = !t.shellLight;
    const v: Record<string, string> = {
      "--t-shell": c.shell,
      "--t-primary": c.primary,
      "--t-secondary": c.secondary,
      "--t-accent": c.accent,
      "--t-highlight": c.highlight,
      "--t-soft": c.soft,
      "--t-cta": k.cta,
      "--t-active": k.activeSolid,
      "--t-active-soft": k.activeSoft,
      "--t-ink": k.ink,
      "--t-wordmark": k.wordmark,
      "--t-chart-1": k.chart1,
      "--t-chart-2": k.chart2,
      "--t-chart-3": k.chart3,
      "--t-shell-text": dark ? "#F3F4F6" : "#171B20",
      "--t-shell-strong": dark ? "#FFFFFF" : "#0B0D10",
      "--t-shell-muted": dark ? "#AEB7C3" : "#5F6B77",
      "--t-shell-line": dark ? "rgba(255,255,255,0.10)" : "#E7EAEE",
      "--t-shell-hover": dark ? "rgba(255,255,255,0.07)" : "#F3F4F6",
      "--t-shell-active-bg": dark ? `color-mix(in srgb, ${c[t.active]} 26%, ${c.shell})` : mix(c[t.active], "#FFFFFF", 0.1),
      "--t-icon-mix": dark ? "22%" : "13%",
    };
    return `[data-theme="${t.id}"]{${Object.entries(v).map(([a, b]) => `${a}:${b}`).join(";")}}`;
  }).join("\n");
}
