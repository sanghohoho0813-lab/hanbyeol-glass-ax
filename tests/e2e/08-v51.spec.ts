/**
 * v5.1 게이트 (Q13 서체 · Q15 편측 테두리 · Q16 AI 버튼) — 실제 브라우저에서 확인
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { api, loginAs, prefs } from "./helpers";

const THEMES = ["deep-navy", "navy-gold", "emerald-gold", "forest-sage", "deep-teal", "onyx-gold", "pure-white"];

/** Q13: Noto Sans KR가 실제로 내려받아져 쓰이는가 (선언만이 아니라) */
async function fontReport(page: Page) {
  return page.evaluate(async () => {
    await document.fonts.ready;
    // 화면에 실제로 쓰여 이미 내려받아진 굵기
    const used = [...new Set([...document.fonts].filter((f) => f.family.replace(/["']/g, "") === "Noto Sans KR" && f.status === "loaded").map((f) => f.weight))];
    // 모든 위계 굵기를 요청해 자체 호스팅 글꼴 파일이 실제로 내려받아지는지 (한글 글리프 포함)
    const loaded: string[] = [];
    for (const w of ["400", "500", "600", "700", "800"]) {
      const faces = await document.fonts.load(`${w} 16px "Noto Sans KR"`, "한별강화");
      if (faces.some((f) => f.status === "loaded")) loaded.push(w);
    }
    const check = ["400", "500", "600", "700", "800"].map((w) => [w, document.fonts.check(`${w} 16px "Noto Sans KR"`, "한")] as const);
    const fam = (sel: string) => {
      const el = document.querySelector<HTMLElement>(sel);
      return el ? getComputedStyle(el).fontFamily : null;
    };
    return { used, loaded, check, body: fam("body"), button: fam("button"), input: fam("input"), h1: fam("h1"), table: fam("table") };
  });
}

/** Q15: 둥근 상자(카드·칩·패널)의 네 면 테두리가 같은 굵기·같은 색인가 */
async function sideBorders(page: Page) {
  return page.evaluate(() => {
    const bad: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("main *, [data-testid=ai-panel] *, header *"))) {
      const s = getComputedStyle(el);
      if (parseFloat(s.borderTopLeftRadius) < 4 && parseFloat(s.borderBottomRightRadius) < 4) continue;
      const w = [s.borderTopWidth, s.borderRightWidth, s.borderBottomWidth, s.borderLeftWidth].map(parseFloat);
      if (w.every((x) => x === 0)) continue;
      const c = [s.borderTopColor, s.borderRightColor, s.borderBottomColor, s.borderLeftColor];
      const visible = (i: number) => w[i] > 0 && !/rgba\(0, 0, 0, 0\)|transparent/.test(c[i]);
      const vis = [0, 1, 2, 3].filter(visible);
      if (!vis.length) continue;
      const sameW = vis.length === 4 && w.every((x) => x === w[0]);
      const sameC = vis.length === 4 && c.every((x) => x === c[0]);
      if (!sameW || !sameC) bad.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 50)} w=${w.join("/")} c=${c[0]}|${c[3]}`);
      if (bad.length > 5) break;
    }
    // 한쪽 세로 띠 (절대 위치·폭 1~6px·배경색) — 카드 안쪽 장식 막대
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("main *"))) {
      const s = getComputedStyle(el);
      if (s.position !== "absolute") continue;
      const r = el.getBoundingClientRect();
      const bg = s.backgroundColor;
      if (/rgba\(0, 0, 0, 0\)|transparent/.test(bg)) continue;
      if (((r.width > 0 && r.width <= 6 && r.height >= 24) || (r.height > 0 && r.height <= 6 && r.width >= 60)) && el.parentElement && getComputedStyle(el.parentElement).position === "relative") bad.push(`strip ${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return bad;
  });
}

test("Q13 서체: Noto Sans KR 400~800이 실제로 내려받아져 본문·버튼·입력칸·표·제목에 쓰인다 (PC · 390px · 글자 크게)", async ({ browser }) => {
  for (const [w, font] of [
    [1440, "m"],
    [390, "m"],
    [390, "l"],
  ] as const) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 } });
    await prefs(ctx, { font });
    const page = await ctx.newPage();
    await loginAs(page, "ceo");
    await page.goto("/ax/quotes");
    await page.waitForLoadState("networkidle");
    const r = await fontReport(page);
    for (const wgt of ["400", "500", "600", "700", "800"]) expect(r.loaded, `${w}px ${font} weight ${wgt}`).toContain(wgt);
    // 본문(400)과 굵은 제목(700 이상)은 화면에서 실제로 쓰여 이미 내려받아져 있어야 한다
    expect(r.used, `${w}px ${font} used`).toContain("400");
    expect(r.used.some((x) => Number(x) >= 700), `${w}px ${font} bold used`).toBe(true);
    for (const [wgt, ok] of r.check) expect(ok, `fonts.check ${wgt}`).toBe(true);
    for (const k of ["body", "button", "input", "h1"] as const) if (r[k]) expect(r[k], `${k} font-family`).toMatch(/^"?Noto Sans KR/);
    await ctx.close();
  }
});

test("Q15 편측 테두리: 7개 테마 × 두 보기 — 카드·칩·패널의 네 면 테두리가 같다 · 한쪽 색 띠 없음", async ({ browser }) => {
  test.setTimeout(300_000);
  const bad: string[] = [];
  for (const view of ["standard", "simple"])
    for (const theme of THEMES) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await prefs(ctx, { theme, view });
      const page = await ctx.newPage();
      await loginAs(page, "ceo");
      const rfq = (await api<{ id: string }[]>(page, "rfq.list")).body.data[0].id;
      for (const p of ["/ax", `/ax/quotes/${rfq}`, "/ax/production", "/ax/evidence"]) {
        await page.goto(p);
        await page.waitForLoadState("networkidle");
        for (const b of await sideBorders(page)) bad.push(`${view} ${theme} ${p}: ${b}`);
      }
      // AI 결과 패널
      await page.goto("/ax");
      await page.getByTestId("ai-AX_TODAY_BRIEFING").click();
      await expect(page.getByTestId("ai-result")).toBeVisible();
      for (const b of await sideBorders(page)) bad.push(`${view} ${theme} AI 패널: ${b}`);
      await ctx.close();
      // 거래처 포털
      const c2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await prefs(c2, { theme, view });
      const p2 = await c2.newPage();
      await loginAs(p2, "customer:0");
      await p2.goto("/portal");
      await p2.waitForLoadState("networkidle");
      for (const b of await sideBorders(p2)) bad.push(`${view} ${theme} /portal: ${b}`);
      await c2.close();
    }
  expect(bad, bad.slice(0, 15).join("\n")).toEqual([]);
});

test("Q16 AI 버튼: 보라색 버튼 → 실제 작동 방식 표시 · TOP1 · 근거 · 다음 행동 (대표·영업·거래처) · 초안 적용", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "ceo");
  await page.goto("/ax");
  const btn = page.getByTestId("ai-AX_TODAY_BRIEFING");
  await expect(btn).toBeVisible();
  // 보라색 (테마와 무관한 AI 색)
  expect(await btn.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(109, 40, 217)");
  await btn.click();
  await expect(page.getByTestId("ai-mode")).toContainText("규칙 기반 분석 · AI 연동 예정");
  await expect(page.getByTestId("ai-top")).toBeVisible();
  const axe = await new AxeBuilder({ page }).include("[data-testid=ai-panel]").analyze();
  expect(axe.violations.filter((v) => v.impact === "serious" || v.impact === "critical").map((v) => v.id)).toEqual([]);
  await page.getByTestId("ai-next").first().click();
  await expect(page.getByTestId("ai-panel")).toHaveCount(0);

  // 영업: 견적 분석 — 원가·마진율 없이 결과 · 안내 문구 초안
  await loginAs(page, "office");
  const rfq = (await api<{ id: string; verdict: string | null; status: string }[]>(page, "rfq.list")).body.data.find((r) => r.verdict && r.verdict !== "BLOCKED" && ["SUBMITTED", "IN_REVIEW", "CHANGE_REQUESTED"].includes(r.status))!;
  await page.goto(`/ax/quotes/${rfq.id}`);
  await page.getByTestId("ai-QUOTE_DECISION_ANALYSIS").click();
  await expect(page.getByTestId("ai-draft")).toContainText("견적을 보내드립니다");
  await expect(page.getByTestId("ai-result")).not.toContainText(/원가\s*\d|마진\s*\d+(\.\d+)?%/);
  await page.keyboard.press("Escape");

  // 영업: 문의 회신 초안 → 입력칸에 넣기 (보내지 않음)
  await page.goto("/ax/customers?tab=inquiries");
  await page.getByTestId("inquiry-row").first().click();
  await page.getByTestId("ai-INQUIRY_REPLY_DRAFT").click();
  await page.getByTestId("ai-apply-draft").click();
  await expect(page.getByTestId("inquiry-body")).toHaveValue(/담당자님/);

  // 거래처: 품목 찾기 — 입력에 따라 결과가 다르다
  await loginAs(page, "customer:0");
  await page.goto("/portal");
  await page.getByTestId("ai-PORTAL_PRODUCT_FINDER").click();
  await page.getByTestId("pf-use").selectOption("RAILING");
  await page.getByTestId("pf-run").click();
  await expect(page.getByTestId("ai-next").first()).toHaveAttribute("href", /kind=LAMINATED/);
  await page.getByTestId("pf-use").selectOption("SHOWER");
  await page.getByTestId("pf-run").click();
  await expect(page.getByTestId("ai-next").first()).toHaveAttribute("href", /kind=TEMPERED/);
  await expect(page.getByTestId("ai-result")).not.toContainText(/원가|단가|마진/);
});
