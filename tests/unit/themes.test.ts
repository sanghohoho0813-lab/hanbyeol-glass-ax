/** 테마 7종: 글자가 올라가는 색 조합은 모두 WCAG AA(4.5:1) 이상 */
import { describe, expect, it } from "vitest";
import { THEMES, contrast, themeTokens } from "@/lib/theme/themes";

describe("테마 대비", () => {
  for (const t of THEMES)
    it(`${t.no} ${t.name}`, () => {
      const k = themeTokens(t);
      expect(contrast(k.cta, "#FFFFFF"), "버튼 글자(흰색) vs 버튼 배경").toBeGreaterThanOrEqual(4.5);
      expect(contrast(k.activeSolid, "#FFFFFF"), "강조색 vs 흰 배경").toBeGreaterThanOrEqual(4.5);
      expect(contrast(k.ink, k.activeSoft), "강조 글자 vs 옅은 강조 배경").toBeGreaterThanOrEqual(4.5);
      expect(contrast(k.ink, "#FFFFFF"), "강조 글자 vs 흰 배경").toBeGreaterThanOrEqual(4.5);
      expect(contrast(k.wordmark, t.core.shell), "로고 강조 vs 메뉴 배경").toBeGreaterThanOrEqual(4.5);
      const shellText = t.shellLight ? "#171B20" : "#F3F4F6";
      expect(contrast(shellText, t.core.shell), "메뉴 글자 vs 메뉴 배경").toBeGreaterThanOrEqual(4.5);
    });
});
