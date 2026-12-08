/**
 * 휴대폰 컨텍스트 업무 사이클 (BACKLOG B-12 일부 · v5.2 Q18 "주요 업무 E2E는 모바일과 PC 모두")
 * 모든 단계를 휴대폰 화면(Chromium + iPhone 13 에뮬레이션: 390px·터치·모바일 UA)에서 실제로 누른다 — 실기기 아님
 * 거래처 요청 → 사무실 승인·발송 → 거래처 수락·발주 → 생산 계획·작업 지시·재단·강화 → 검사 → 출하 가능
 * (출하·청구·정산 이후 단계는 PC 폐쇄 루프 01에서 · 휴대폰 확장은 B-12 남은 범위)
 */
import { devices, expect, test, type Page } from "@playwright/test";
import { api, loginAs, okModal, prefs } from "./helpers";

const { defaultBrowserType: _ignore, ...IPHONE } = devices["iPhone 13"];
test.use({ ...IPHONE, locale: "ko-KR", timezoneId: "Asia/Seoul" });
test.describe.configure({ mode: "serial" });

let caseNo = "";
let rfqId = "";
let orderId = "";

async function asWho(page: Page, who: Parameters<typeof loginAs>[1]) {
  await prefs(page.context());
  await loginAs(page, who);
}

test("휴대폰 1. 거래처: 견적 요청서 작성 → 고정 '견적 요청 보내기'로 제출", async ({ page }) => {
  await asWho(page, "customer:1");
  await page.goto("/portal/request");
  await expect(page.getByTestId("portal-bottom-tabs")).toBeVisible();
  await page.getByTestId("rfq-w-0").fill("1100");
  await page.getByTestId("rfq-h-0").fill("1600");
  await page.getByTestId("rfq-q-0").fill("4");
  await page.getByLabel("현장명").fill("휴대폰 E2E 현장");
  await page.getByTestId("rfq-submit").click();
  await page.waitForURL(/\/portal\/rfq\/rfq_/);
  rfqId = page.url().split("/portal/rfq/")[1].split("?")[0];
  await expect(page.locator("main")).toContainText(/HB-\d{4}-\d{4}/);
  await expect(page.locator("main")).toContainText("요청 품목");
  const text = await page.locator("main").innerText();
  caseNo = text.match(/HB-\d{4}-\d{4}/)![0];
  expect(text).not.toMatch(/원가|마진/);
});

test("휴대폰 2. 사무실: 목록 카드 → 상세(목차) → 맨 위 처리 버튼으로 승인·발송", async ({ page }) => {
  await asWho(page, "office");
  await page.goto("/ax/quotes");
  await page.getByTestId("quote-card").filter({ hasText: caseNo }).click();
  await page.waitForURL(new RegExp(`/ax/quotes/${rfqId}`));
  await expect(page.getByTestId("quote-decision")).toBeVisible();
  await expect(page.getByTestId("section-nav")).toBeVisible();
  // 목차로 아래 섹션을 본 뒤 '맨 위 · 처리'로 돌아와 승인
  await page.getByTestId("section-nav-item").filter({ hasText: "품목" }).click();
  await page.getByTestId("section-nav-top").click();
  await page.getByTestId("quote-approve").click();
  await okModal(page, "quote-approve-ok");
  await expect(page.locator("main")).toContainText("발송됨");
});

test("휴대폰 3. 거래처: 홈 카드 → 수락·발주 → 진행 단계", async ({ page }) => {
  await asWho(page, "customer:1");
  await page.goto("/portal");
  await page.getByTestId("portal-quote-card").filter({ hasText: caseNo }).click();
  await page.getByTestId("portal-accept").click();
  await page.getByTestId("portal-accept-ok").click();
  await page.waitForURL(/\/portal\/orders\/ord_/);
  orderId = page.url().split("/portal/orders/")[1].split("?")[0];
  await expect(page.getByTestId("order-steps")).toBeVisible();
});

test("휴대폰 4. 생산: 계획 → 작업 지시 → 재단 완료 → 강화 완료", async ({ page }) => {
  await asWho(page, "production");
  await page.goto("/ax/production");
  await page.getByLabel(`${caseNo} 선택`).check();
  await page.getByTestId("plan-build").click();
  await page.waitForURL(/\/ax\/production\/plans\/cpl_/);
  await page.getByTestId("plan-release").click();
  await expect(page.getByTestId("cut-done-form")).toBeVisible();
  await page.getByTestId("cut-done").click();
  const done = page.getByRole("button", { name: "강화 완료" });
  await expect(done.first()).toBeVisible();
  for (let i = 0; i < 20 && (await done.count()) > 0; i++) {
    await done.first().click();
    await page.waitForTimeout(400);
  }
  await expect(done).toHaveCount(0);
});

test("휴대폰 5. 생산: 검사 합격 → 출하 가능 · 사무실 휴대폰에서 주문 상세(목차) 확인", async ({ page }) => {
  await asWho(page, "production");
  await page.goto("/ax/quality");
  const row = page.locator("li").filter({ hasText: caseNo }).filter({ has: page.getByTestId("inspection-open") });
  await row.getByTestId("inspection-open").click();
  await page.getByRole("button", { name: "나머지 합격" }).first().click();
  await okModal(page, "inspection-save");
  const r = await api<{ order: { status: string } }>(page, "order.detail", { orderId });
  expect(r.body.data.order.status).toBe("READY_TO_SHIP");
  await asWho(page, "office");
  await page.goto(`/ax/orders/${orderId}`);
  await expect(page.getByTestId("section-nav")).toBeVisible();
  await expect(page.locator("main")).toContainText(caseNo);
  const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(o).toBeLessThanOrEqual(1);
});
