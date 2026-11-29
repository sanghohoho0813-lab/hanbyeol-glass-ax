/**
 * 폐쇄 루프 E2E — 같은 사건번호로 끝까지 (모두 실제 화면 조작)
 * 거래처 요청 → 자동 접수·계산 → 내부 승인·발송 → 거래처 수락·발주 → 생산계획·작업지시·재단·강화 →
 * 검사 → 출하(운송비) → 거래처 인수 확인 → 청구 → 입금 → 원가 정산 → Proof Event
 */
import { expect, test, type Page } from "@playwright/test";
import { api, loginAs, okModal, prefs } from "./helpers";

test.describe.configure({ mode: "serial" });

let caseNo = "";
let rfqId = "";
let orderId = "";

async function asWho(page: Page, who: Parameters<typeof loginAs>[1]) {
  await prefs(page.context());
  await loginAs(page, who);
}

test("1. 거래처가 포털에서 견적 요청 → 사건번호 접수", async ({ page }) => {
  await asWho(page, "customer:0");
  await page.goto("/portal/request");
  await page.getByTestId("rfq-w-0").fill("1000");
  await page.getByTestId("rfq-h-0").fill("1500");
  await page.getByTestId("rfq-q-0").fill("6");
  await page.getByLabel("현장명").fill("E2E 검증 현장");
  await page.getByTestId("rfq-submit").click();
  await page.waitForURL(/\/portal\/rfq\/rfq_/);
  rfqId = page.url().split("/portal/rfq/")[1].split("?")[0];
  await expect(page.locator("main")).toContainText(/HB-\d{4}-\d{4}/);
  await expect(page.locator("main")).toContainText("요청 품목");
  const text = await page.locator("main").innerText();
  caseNo = text.match(/HB-\d{4}-\d{4}/)![0];
  expect(caseNo).toBeTruthy();
  // 거래처 화면에는 원가·마진이 없다
  expect(text).not.toMatch(/원가|마진/);
});

test("2. 내부: 자동 계산된 판단 근거 확인 → 승인·발송", async ({ page }) => {
  await asWho(page, "office");
  await page.goto("/ax/quotes");
  await expect(page.locator('[data-tour="quote-list"]')).toContainText(caseNo);
  await page.goto(`/ax/quotes/${rfqId}`);
  await expect(page.getByTestId("quote-decision")).toBeVisible();
  await expect(page.getByTestId("decision-reasons")).not.toBeEmpty();
  await expect(page.getByTestId("nesting-card")).toContainText("자동 검증 통과");
  await page.getByTestId("quote-approve").click();
  await okModal(page, "quote-approve-ok");
  await expect(page.locator("main")).toContainText("발송됨");
});

test("3. 거래처: 견적 확인 → 수락·발주 → 진행 단계", async ({ page }) => {
  await asWho(page, "customer:0");
  await page.goto("/portal");
  const card = page.getByTestId("portal-quote-card").filter({ hasText: caseNo });
  await expect(card).toBeVisible();
  await card.click();
  await page.getByTestId("portal-accept").click();
  await page.getByTestId("portal-accept-ok").click();
  await page.waitForURL(/\/portal\/orders\/ord_/);
  orderId = page.url().split("/portal/orders/")[1].split("?")[0];
  await expect(page.getByTestId("order-steps")).toBeVisible();
  await expect(page.locator("main")).toContainText("발주 확정");
});

test("4. 생산: 계획 → 작업 지시 → 재단 완료 → 강화 완료", async ({ page }) => {
  await asWho(page, "production");
  await page.goto("/ax/production");
  await page.getByLabel(`${caseNo} 선택`).check();
  await page.getByTestId("plan-build").click();
  await page.waitForURL(/\/ax\/production\/plans\/cpl_/);
  await expect(page.getByTestId("plan-layout")).toBeVisible();
  await page.getByTestId("plan-release").click();
  await expect(page.getByTestId("cut-done-form")).toBeVisible();
  await page.getByTestId("cut-done").click();
  // 재단 완료 후 강화로 적재마다 '강화 완료'
  const done = page.getByRole("button", { name: "강화 완료" });
  await expect(done.first()).toBeVisible();
  for (let i = 0; i < 20 && (await done.count()) > 0; i++) {
    await done.first().click();
    await page.waitForTimeout(400);
  }
  await expect(done).toHaveCount(0);
});

test("5. 품질 검사 → 출하 가능", async ({ page }) => {
  await asWho(page, "production");
  await page.goto("/ax/quality");
  const row = page.locator("li").filter({ hasText: caseNo }).filter({ has: page.getByTestId("inspection-open") });
  await row.getByTestId("inspection-open").click();
  await page.getByRole("button", { name: "나머지 합격" }).first().click();
  await okModal(page, "inspection-save");
  const r = await api<{ order: { status: string } }>(page, "order.detail", { orderId });
  expect(r.body.data.order.status).toBe("READY_TO_SHIP");
});

test("6. 출하 (실제 운송비) → 거래처 인수 확인", async ({ page }) => {
  await asWho(page, "office");
  await page.goto(`/ax/finance?order=${orderId}`);
  await okModal(page, "shipment-create-ok");
  await page.getByRole("tab", { name: /^출하$/ }).click();
  const li = page.locator("li").filter({ hasText: caseNo }).filter({ has: page.getByTestId("shipment-dispatch") });
  await li.getByTestId("shipment-dispatch").click();
  await page.getByTestId("shipment-dispatch-deliveryCost").fill("55000");
  await okModal(page, "shipment-dispatch-ok");

  await asWho(page, "customer:0");
  await page.goto(`/portal/orders/${orderId}`);
  await page.getByTestId("portal-deliver").click();
  await okModal(page, "portal-deliver-ok");
  await expect(page.locator("main")).toContainText("인수 완료");
});

test("7. 청구 → 입금 → 원가 정산 · Proof Event", async ({ page }) => {
  await asWho(page, "ceo");
  await page.goto("/ax/finance?tab=bill");
  const li = page.locator("li").filter({ hasText: caseNo }).filter({ has: page.getByTestId("invoice-issue") });
  await li.getByTestId("invoice-issue").click();
  await okModal(page, "invoice-issue-ok");
  const tr = page.locator("tr").filter({ hasText: caseNo }).filter({ has: page.getByTestId("payment-record") });
  await tr.getByTestId("payment-record").click();
  await okModal(page, "payment-record-ok");
  await expect(page.locator("tr").filter({ hasText: caseNo }).first()).toContainText("입금 완료");

  // 전량 인수 → 주문 종료 · 예상 vs 실제 원가
  await page.goto(`/ax/orders/${orderId}`);
  await expect(page.locator("main")).toContainText("예상 원가 vs 실제 원가");
  await expect(page.locator("main")).toContainText("종료(원가 정산)");
  // 같은 사건번호의 이벤트 타임라인
  await expect(page.getByTestId("case-timeline")).toContainText("견적 발송");
  await expect(page.getByTestId("case-timeline")).toContainText("인수 완료");

  // 증거: 견적 판단(결과=수주) · 원판 배치(결과=재단) · 원가 정산
  const ev = await api<{ proofs: { case_no: string; event_type: string; status: string; evidence_class: string }[] }>(page, "evidence.overview", {});
  const mine = ev.body.data.proofs.filter((p) => p.case_no === caseNo);
  expect(mine.find((p) => p.event_type === "QUOTE_DECISION")?.status).toBe("RESULT_CONFIRMED");
  expect(mine.find((p) => p.event_type === "COST_VARIANCE")).toBeTruthy();
  expect(mine.every((p) => p.evidence_class === "DEMO")).toBe(true);
});
