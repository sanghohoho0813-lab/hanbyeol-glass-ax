/**
 * 휴대폰 컨텍스트 업무 사이클 (BACKLOG B-12 일부 · v5.2 Q18 "주요 업무 E2E는 모바일과 PC 모두")
 * 모든 단계를 휴대폰 화면(Chromium + iPhone 13 에뮬레이션: 390px·터치·모바일 UA)에서 실제로 누른다 — 실기기 아님
 * 거래처 요청 → 사무실 승인·발송 → 거래처 수락·발주 → 생산 계획·작업 지시·재단·강화 → 검사 → 출하 → 인수 확인 → 청구 → 입금 → 원가 정산
 * (2026-12-08: 출하 이후 단계까지 확장 — PC 폐쇄 루프 01과 같은 순서 · 휴대폰 클릭 전수는 B-12 남은 범위)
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

test("휴대폰 6. 사무실: 출하 등록(실제 운송비) → 거래처 휴대폰에서 인수 확인", async ({ page }) => {
  await asWho(page, "office");
  await page.goto(`/ax/finance?order=${orderId}`);
  await okModal(page, "shipment-create-ok");
  await page.getByRole("tab", { name: /^출하$/ }).click();
  const li = page.locator("li").filter({ hasText: caseNo }).filter({ has: page.getByTestId("shipment-dispatch") });
  await li.getByTestId("shipment-dispatch").click();
  await page.getByTestId("shipment-dispatch-deliveryCost").fill("55000");
  await okModal(page, "shipment-dispatch-ok");
  await noOverflow(page);

  await asWho(page, "customer:1");
  await page.goto(`/portal/orders/${orderId}`);
  // 운송 중: 상태·거래명세서·인수 확인이 한 줄에 안 들어가면 줄을 바꾼다 (좁은 휴대폰까지 버튼이 잘리지 않게)
  const deliver = page.getByTestId("portal-deliver");
  const size = page.viewportSize()!;
  for (const width of [size.width, 360]) {
    await page.setViewportSize({ width, height: size.height });
    await expect(deliver).toBeVisible();
    await noOverflow(page);
    const b = (await deliver.boundingBox())!;
    expect(b.x + b.width, `${width}px에서 '인수 확인' 버튼 오른쪽 끝`).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize(size);
  await deliver.click();
  await okModal(page, "portal-deliver-ok");
  await expect(page.locator("main")).toContainText("인수 완료");
  await noOverflow(page);
});

test("휴대폰 7. 대표: 청구 → 입금 기록 → 주문 종료(예상 vs 실제 원가) · 거래처 거래 내역 '완료'", async ({ page }) => {
  await asWho(page, "ceo");
  await page.goto("/ax/finance?tab=bill");
  const issue = page.locator("li").filter({ hasText: caseNo }).filter({ has: page.getByTestId("invoice-issue") });
  await issue.getByTestId("invoice-issue").click();
  await okModal(page, "invoice-issue-ok");
  // 입금 기록: 휴대폰에서도 같은 버튼 (표는 가로로 밀어 보기 · 버튼이 화면 안으로 들어오는지 확인)
  const pay = page.locator("tr, li").filter({ hasText: caseNo }).getByTestId("payment-record").first();
  await pay.scrollIntoViewIfNeeded();
  await expect(pay).toBeVisible();
  await pay.click();
  await okModal(page, "payment-record-ok");
  await expect(page.locator("tr, li").filter({ hasText: caseNo }).filter({ hasText: "입금 완료" }).first()).toBeVisible();
  await noOverflow(page);

  await page.goto(`/ax/orders/${orderId}`);
  await expect(page.locator("main")).toContainText("예상 원가 vs 실제 원가");
  await expect(page.locator("main")).toContainText("종료(원가 정산)");
  // 목차 '사건 이력'으로 이동 → 같은 사건번호의 기록
  await page.getByTestId("section-nav-item").filter({ hasText: "사건 이력" }).click();
  await expect(page.getByTestId("case-timeline")).toBeInViewport();
  await expect(page.getByTestId("case-timeline")).toContainText("인수 완료");

  await asWho(page, "customer:1");
  await page.goto("/portal/history?tab=done");
  await expect(page.locator(`[data-testid="history-row"][href*="${orderId}"]`)).toHaveCount(1);
  const text = await page.locator("main").innerText();
  expect(text).not.toMatch(/원가|마진/);
});

async function noOverflow(page: Page) {
  const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(o, "가로 넘침(px)").toBeLessThanOrEqual(1);
}
