/** 거래처별 실제 마진 — 대표: 원가·수익성 비교표(정렬)와 견적 상세의 지난 정산 · 사무실: 응답과 화면 모두에 없음 (PC·휴대폰) */
import { devices, expect, test, type Page } from "@playwright/test";
import { api, loginAs, noHorizontalOverflow, prefs } from "./helpers";

const quoteWithHistory = async (page: Page) => {
  const margins = (await api<{ customers: { customerId: string }[] }>(page, "profit.overview", {})).body.data.customers.map((c) => c.customerId);
  const list = (await api<{ id: string; customer_id: string; verdict: string | null }[]>(page, "rfq.list", {})).body.data;
  const r = list.find((x) => margins.includes(x.customer_id) && x.verdict && x.verdict !== "BLOCKED");
  if (!r) throw new Error("정산 이력이 있는 거래처의 견적이 데모에 없습니다");
  return r.id;
};

for (const [name, device] of [["PC", {}], ["휴대폰", devices["iPhone 13"]]] as const) {
  test.describe(name, () => {
    const { defaultBrowserType: _omit, ...use } = device as (typeof devices)[string];
    void _omit;
    test.use(use);
    test("대표: 거래처별 예상→실제 마진을 비교하고 정렬한다 · 견적에서 지난 정산을 본다", async ({ page, context }) => {
      await prefs(context);
      await loginAs(page, "ceo");
      await page.goto("/ax/profit");
      const box = page.getByTestId("customer-margins");
      await expect(box).toBeVisible();
      const margins = async () => (await box.locator("tbody tr b").allInnerTexts()).map((x) => parseFloat(x.replace("−", "-")));
      const first = await margins();
      expect(first.length).toBeGreaterThan(1);
      await box.getByRole("tab", { name: "마진 낮은 순" }).click();
      await expect.poll(margins).toEqual([...first].sort((a, b) => a - b));
      await expect(box).toContainText("데모 가상 기록");
      await noHorizontalOverflow(page);

      const id = await quoteWithHistory(page);
      await page.goto(`/ax/quotes/${id}`);
      const card = page.getByTestId("customer-history");
      await expect(card).toContainText("견적 때 예상 마진");
      await expect(card).toContainText("실제 마진");
      // 데모 거래처는 정산 5건이 안 된다 → 이번 견적에 대 본 숫자를 만들지 않는다
      await expect(card.getByTestId("history-short")).toBeVisible();
      await expect(card.getByTestId("history-outlook")).toHaveCount(0);
      await noHorizontalOverflow(page);

      await loginAs(page, "office");
      const d = (await api<{ history: unknown }>(page, "rfq.detail", { rfqId: id })).body.data;
      expect(d.history ?? null).toBeNull();
      await page.goto(`/ax/quotes/${id}`);
      await expect(page.getByTestId("quote-steps")).toBeVisible();
      await expect(page.getByTestId("customer-history")).toHaveCount(0);
    });
  });
}
