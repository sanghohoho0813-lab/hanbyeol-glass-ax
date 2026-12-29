/**
 * 클릭 전수 — 간편하게 보기 (휴대폰 컨텍스트 + PC) (v5.1 Q14 · v5.2 Q18 · B-05)
 * 기준은 14-walk-mobile과 같다: 막다른 길·오류·가로 넘침·가려진 버튼 0
 */
import { test } from "@playwright/test";
import { prefs, type Who } from "./helpers";
import { phoneCases, runWalk } from "./walker";

for (const c of phoneCases("simple")) test(c.name, c.run);

test("PC 간편하게 보기 클릭 전수 — 대표·거래처", async ({ browser }) => {
  test.setTimeout(300_000);
  for (const [who, paths] of [["ceo", ["/ax", "/ax/quotes", "/ax/production", "/ax/quality", "/ax/finance", "/ax/profit", "/ax/evidence"]], ["customer:0", ["/portal", "/portal/request", "/portal/history"]]] as [Who, string[]][]) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await prefs(ctx, { view: "simple" });
    const page = await ctx.newPage();
    await runWalk(page, who, [...paths], { fit: true });
    await ctx.close();
  }
});
