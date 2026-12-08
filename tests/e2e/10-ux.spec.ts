/**
 * 2026-12 UI·UX 회차 — 실제 화면 점검에서 나온 문제의 재발 방지
 * 1) 출하 가능일이 지난 견적: 거래처는 발주 대신 '새 출하일 요청', 내부는 '새 출하일로 다시 견적'
 * (휴대폰 컨텍스트 = Chromium + iPhone 13 에뮬레이션 · 실기기 아님)
 */
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { api, BASE, loginAs, prefs } from "./helpers";

const { defaultBrowserType: _ignore, ...IPHONE } = devices["iPhone 13"];
async function phone(browser: Browser, width?: number) {
  const ctx = await browser.newContext({ ...IPHONE, ...(width ? { viewport: { width, height: 740 }, screen: { width, height: 740 } } : {}), baseURL: BASE, locale: "ko-KR", timezoneId: "Asia/Seoul" });
  await prefs(ctx);
  return { ctx, page: await ctx.newPage() };
}
const vis = (page: Page, id: string) => page.locator(`[data-testid="${id}"]:visible`);

test.describe("출하 가능일이 지난 견적", () => {
  test("AX 목록·상세 표시 → 거래처(휴대폰) 발주 대신 새 출하일 요청 → AX 다시 계산하면 새 차수 출하일은 오늘 이후", async ({ page, context, browser }) => {
    await prefs(context);
    await loginAs(page, "office");
    const list = (await api<{ id: string; case_no: string; site_name: string; ship_passed: boolean; customer_name: string }[]>(page, "rfq.list")).body.data;
    const stale = list.find((r) => r.ship_passed);
    expect(stale, "시드에 출하 가능일이 지난 발송 견적이 있어야 함").toBeTruthy();
    // AX 목록: 출하일 지남 표시
    await page.goto("/ax/quotes");
    await page.getByRole("tab", { name: /회신 대기/ }).click();
    await expect(page.getByRole("row", { name: new RegExp(stale!.case_no) }).getByTestId("quote-ship-passed")).toBeVisible();
    // AX 상세: 경고 · 발주 대신 재견적이 주 행동
    await page.goto(`/ax/quotes/${stale!.id}`);
    await expect(page.getByTestId("quote-ship-passed-notice")).toBeVisible();
    await expect(page.getByTestId("quote-requote")).toBeVisible();
    await expect(page.getByTestId("phone-order")).toHaveCount(0);

    // 거래처(휴대폰): 홈 카드에 지남 표시 → 상세에서 발주 버튼 없음 → 새 출하일 요청(확인 후)
    const m = await phone(browser);
    const acc = (await (await m.page.request.get("/api/demo/accounts")).json()).accounts as { id: string; role: string; customerName: string | null }[];
    const cust = acc.find((a) => a.role === "customer" && a.customerName === stale!.customer_name)!;
    await m.page.request.post("/api/demo/login", { data: { memberId: cust.id }, headers: { origin: BASE } });
    await m.page.goto("/portal");
    const card = m.page.getByTestId("portal-quote-card").filter({ hasText: stale!.case_no });
    await expect(card).toContainText("출하일 지남");
    await card.click();
    await expect(m.page.getByTestId("portal-ship-passed")).toBeVisible();
    await expect(m.page.getByTestId("portal-accept")).toHaveCount(0);
    await m.page.getByTestId("portal-new-ship-date").click();
    await m.page.getByTestId("portal-new-ship-date-ok").click();
    await expect(m.page.getByText("변경 요청을 반영한 견적을 준비하고 있습니다")).toBeVisible();
    await m.ctx.close();

    // AX: 변경 요청 상태 → 다시 계산 → 새 차수(초안)의 출하일은 오늘 이후
    await page.reload();
    await expect(page.getByTestId("quote-ship-passed-notice")).toHaveCount(0);
    await page.getByTestId("quote-recompute").click();
    await expect.poll(async () => (await api<{ quotes: { revision: number; status: string; ship_date: string }[] }>(page, "rfq.detail", { rfqId: stale!.id })).body.data.quotes[0].revision).toBe(2);
    const d = (await api<{ quotes: { status: string; ship_date: string }[] }>(page, "rfq.detail", { rfqId: stale!.id })).body.data;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
    expect(d.quotes[0].status).toBe("DRAFT");
    expect(d.quotes[0].ship_date >= today).toBe(true);
  });
});
