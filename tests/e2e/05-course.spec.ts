/**
 * 시연 코스 (데모 · 3~5분): 거래처 포털 ↔ 내부 AX를 오가며 한 사건을 끝까지 — 실제 화면에서 '실행 → 다음'으로 완주
 * 각 단계에서 역할이 자동 전환되고(거래처·영업·생산·대표), 화면이 그 사건으로 이동하는지 확인한다.
 */
import { expect, test } from "@playwright/test";
import { loginAs, prefs } from "./helpers";

test.beforeEach(async ({ context }) => {
  await prefs(context);
});

const EXPECT: { who: string; url: RegExp; text?: RegExp }[] = [
  { who: "거래처 포털", url: /\/portal\/rfq\/rfq_/, text: /회신 예정/ },
  { who: "한별강화 · 영업", url: /\/ax$/ },
  { who: "한별강화 · 영업", url: /\/ax\/quotes\/rfq_/ },
  { who: "거래처 포털", url: /\/portal\/orders\/ord_/ },
  { who: "한별강화 · 생산", url: /\/ax\/production\/plans\/cpl_/ },
  { who: "한별강화 · 생산", url: /\/ax\/orders\/ord_/ },
  { who: "한별강화 · 생산", url: /\/ax\/orders\/ord_/ },
  { who: "한별강화 · 영업", url: /\/ax\/finance/ },
  { who: "거래처 포털", url: /\/portal\/orders\/ord_/ },
  { who: "한별강화 · 대표", url: /\/ax\/orders\/ord_/, text: /예상 원가 vs 실제 원가/ },
];

test("시연 코스 10단계 완주 — 같은 사건번호 · 역할 자동 전환 · 원가 정산까지", async ({ page }) => {
  test.setTimeout(240_000);
  await loginAs(page, "ceo");
  await page.goto("/ax");
  const t0 = Date.now();
  await page.getByTestId("course-start").click();
  const card = page.getByTestId("course-card");
  await expect(card).toBeVisible();
  let caseNo = "";
  for (let i = 0; i < EXPECT.length; i++) {
    await expect(card).toContainText(`${i + 1}/10`);
    await expect(card).toContainText(EXPECT[i].who);
    const action = card.getByTestId("course-action");
    if (await action.count()) {
      await action.click();
      await expect(action).toHaveText(/실행됨/, { timeout: 60_000 });
    }
    await expect(page).toHaveURL(EXPECT[i].url, { timeout: 20_000 });
    if (EXPECT[i].text) await expect(page.getByText(EXPECT[i].text!).first()).toBeVisible({ timeout: 20_000 });
    await expect(card.getByTestId("course-error")).toHaveCount(0);
    if (i === 0) caseNo = ((await card.textContent()) ?? "").match(/HB-\d{4}-\d{4}/)?.[0] ?? "";
    if (i > 0) expect(await card.textContent()).toContain(caseNo);
    if (i < EXPECT.length - 1) await card.getByTestId("course-next").click();
  }
  expect(caseNo).toMatch(/^HB-/);
  // 대표 화면: 사건 이력에 요청부터 종료까지
  await expect(page.getByTestId("case-timeline")).toBeVisible();
  await card.getByTestId("course-done").click();
  await expect(card).toHaveCount(0);
  const ms = Date.now() - t0;
  console.log(`시연 코스 자동 완주 ${Math.round(ms / 1000)}초 (설명 시간 제외)`);
  expect(ms).toBeLessThan(150_000);
});

test("시연 코스: 역할 전환이 느려도 실행한 결과 화면으로 간다 (늦게 끝난 전환이 화면을 되돌리지 않는다)", async ({ page }) => {
  await loginAs(page, "ceo");
  await page.goto("/ax");
  await expect(page.getByTestId("course-start")).toBeVisible();
  // 서버가 느린 상황: 역할을 바꾼 뒤의 세션 확인만 2.5초 늦춘다
  await page.route("**/api/auth/me", async (r) => {
    await new Promise((ok) => setTimeout(ok, 2500));
    await r.continue();
  });
  await page.getByTestId("course-start").click();
  const card = page.getByTestId("course-card");
  await card.getByTestId("course-action").click();
  await expect(card.getByTestId("course-action")).toHaveText(/실행됨/, { timeout: 30_000 });
  await expect(page).toHaveURL(/\/portal\/rfq\/rfq_/, { timeout: 10_000 });
  await page.waitForTimeout(3500);
  await expect(page, "늦게 끝난 전환이 화면을 되돌리지 않는다").toHaveURL(/\/portal\/rfq\/rfq_/);
  await expect(card.getByTestId("course-error")).toHaveCount(0);
});
