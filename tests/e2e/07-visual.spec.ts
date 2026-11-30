/**
 * 시각 QA (v5.0 Q08): 화면 폭 8종 × 역할 × 주요 화면 — 가로 넘침·잘림 없음 · 7개 테마 색 대비 · 글자 크게 모드
 * 사람이 직접 볼 화면 캡처는 test-results/visual/ 에 저장한다 (저장소에는 넣지 않음).
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { api, loginAs, prefs, type Who } from "./helpers";

const WIDTHS = [360, 390, 430, 768, 1024, 1280, 1440, 1920];
const THEMES = ["deep-navy", "navy-gold", "emerald-gold", "forest-sage", "deep-teal", "onyx-gold", "pure-white"];

async function overflow(page: Page) {
  return page.evaluate(() => {
    const doc = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    // 화면 밖으로 삐져나간 요소 (스크롤 상자 안은 제외)
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("main *, header *"))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.right <= vw + 1) continue;
      let p: HTMLElement | null = el.parentElement;
      let clipped = false;
      while (p) {
        const s = getComputedStyle(p);
        if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) {
          clipped = true;
          break;
        }
        p = p.parentElement;
      }
      if (!clipped) out.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)}`);
      if (out.length > 3) break;
    }
    return { doc, out };
  });
}

async function routes(page: Page, who: Who): Promise<string[]> {
  if (who === "customer:0") {
    const h = (await api<{ orders: { id: string }[]; rfqs: { id: string }[] }>(page, "portal.home")).body.data;
    return ["/portal", "/portal/request", ...(h.rfqs[0] ? [`/portal/rfq/${h.rfqs[0].id}`] : []), ...(h.orders[0] ? [`/portal/orders/${h.orders[0].id}`] : []), "/portal/history", "/portal/inquiries"];
  }
  // 견적 화면은 상태(제조 불가·계산 완료·발송·수주)에 따라 그려지는 부분이 달라 앞쪽 여러 건을 본다 (전체 실행에서 원판 배치 검증 배지 넘침을 놓친 적 있음)
  const rfqs = (await api<{ id: string }[]>(page, "rfq.list")).body.data.slice(0, 4).map((r) => `/ax/quotes/${r.id}`);
  const board = (await api<{ orders: { id: string }[]; plans: { id: string }[] }>(page, "prod.board")).body.data;
  if (who === "production") return ["/ax", "/ax/production", ...(board.plans[0] ? [`/ax/production/plans/${board.plans[0].id}`] : []), "/ax/quality"];
  if (who === "office") return ["/ax", ...rfqs, "/ax/customers", "/ax/finance"];
  return ["/ax", "/ax/quotes", ...rfqs, ...(board.orders[0] ? [`/ax/orders/${board.orders[0].id}`] : []), "/ax/production", "/ax/optimize", "/ax/profit", "/ax/evidence", "/ax/evidence?tab=basis", "/ax/evidence?tab=setup", "/ax/coach", "/ax/finance", "/ax/settings", "/ax/admin"];
}

for (const who of ["ceo", "office", "production", "customer:0"] as Who[]) {
  test(`화면 폭 8종 × ${who}: 가로 넘침·잘림 없음`, async ({ browser }) => {
    test.setTimeout(600_000);
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await prefs(ctx);
    const page = await ctx.newPage();
    await loginAs(page, who);
    const paths = await routes(page, who);
    const bad: string[] = [];
    let n = 0;
    for (const w of WIDTHS) {
      await page.setViewportSize({ width: w, height: w < 768 ? 844 : 900 });
      for (const p of paths) {
        await page.goto(p);
        await page.waitForLoadState("networkidle");
        const o = await overflow(page);
        n++;
        if (o.doc > 1 || o.out.length) bad.push(`${w}px ${p}: 문서 ${o.doc}px ${o.out.join(" ")}`);
        if ((w === 390 || w === 1440) && p === paths[0]) await page.screenshot({ path: `test-results/visual/${who.replace(":", "")}-${w}-${p.replace(/\//g, "_")}.png`, fullPage: false });
      }
    }
    console.log(`${who}: ${n}개 화면·폭 조합 확인`);
    expect(bad, bad.slice(0, 10).join("\n")).toEqual([]);
    await ctx.close();
  });
}

test("7개 테마: 색 대비(심각·치명 0) · PC/모바일 · 대표·거래처 화면", async ({ browser }) => {
  test.setTimeout(600_000);
  const bad: string[] = [];
  for (const theme of THEMES) {
    for (const [who, w] of [["ceo", 1440], ["ceo", 390], ["customer:0", 390]] as [Who, number][]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: w < 768 ? 844 : 900 } });
      await prefs(ctx, { theme });
      const page = await ctx.newPage();
      await loginAs(page, who);
      const paths = who === "ceo" ? ["/ax", `/ax/quotes/${(await api<{ id: string }[]>(page, "rfq.list")).body.data[0].id}`] : ["/portal"];
      for (const p of paths) {
        await page.goto(p);
        await page.waitForLoadState("networkidle");
        expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
        const r = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
        for (const v of r.violations.filter((x) => x.impact === "serious" || x.impact === "critical")) bad.push(`${theme} ${w}px ${p} ${v.id}: ${v.nodes.slice(0, 2).map((x) => x.target.join(" ")).join(" | ")}`);
        if (p === paths[0]) await page.screenshot({ path: `test-results/visual/theme-${theme}-${who.replace(":", "")}-${w}.png` });
      }
      await ctx.close();
    }
  }
  expect(bad, bad.slice(0, 12).join("\n")).toEqual([]);
});

test("글자 크게 모드: 가로 넘침 없음 · 핵심 버튼 누르기 쉬운 크기(44px 이상)", async ({ browser }) => {
  test.setTimeout(300_000);
  const bad: string[] = [];
  for (const [who, w] of [["ceo", 390], ["ceo", 1440], ["customer:0", 390], ["production", 390]] as [Who, number][]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: w < 768 ? 844 : 900 }, hasTouch: w < 768 });
    await prefs(ctx, { font: "l" });
    const page = await ctx.newPage();
    await loginAs(page, who);
    for (const p of (await routes(page, who)).slice(0, 4)) {
      await page.goto(p);
      await page.waitForLoadState("networkidle");
      expect(await page.evaluate(() => document.documentElement.dataset.font)).toBe("l");
      const o = await overflow(page);
      if (o.doc > 1 || o.out.length) bad.push(`글자크게 ${who} ${w}px ${p}: ${o.doc}px ${o.out.join(" ")}`);
    }
    if (w < 768) {
      // 모바일 핵심 행동 버튼(주 버튼·하단 메뉴)의 높이
      const small = await page.evaluate(() =>
        Array.from(document.querySelectorAll<HTMLElement>("[data-testid=portal-new-request], nav[aria-label='하단 메뉴'] a, [data-testid=menu-open]"))
          .map((el) => ({ t: el.textContent?.trim().slice(0, 12), h: el.getBoundingClientRect().height }))
          .filter((x) => x.h > 0 && x.h < 44),
      );
      for (const s of small) bad.push(`${who} 모바일 핵심 버튼 높이 ${Math.round(s.h)}px < 44px: ${s.t}`);
    }
    await page.screenshot({ path: `test-results/visual/font-l-${who.replace(":", "")}-${w}.png` });
    await ctx.close();
  }
  expect(bad, bad.join("\n")).toEqual([]);
});
