/** 원판 소요·발주: 모자란 원판 안내 → 발주 기록 → 예정일 변경 → 입고 → 주문의 출하 예상이 따라간다 · 휴대폰 같은 경로 · 거래처 차단 */
import { devices, expect, test, type Page } from "@playwright/test";
import { api, cmd, loginAs, noHorizontalOverflow, prefs } from "./helpers";

const SKU = "CL6-3660x2440";
type Needs = {
  today: string;
  arrivalIfToday: string;
  toOrderSheets: number;
  skus: { skuId: string; toOrder: number; incoming: number; onHand: number }[];
  waiting: { id: string; case_no: string; material_on: string; forecast_ship: string; sheets: number }[];
  purchases: { id: string; sku_id: string; expected_on: string; left: number }[];
};
const needs = async (page: Page) => (await api<Needs>(page, "material.needs")).body.data;
const sku = (n: Needs) => n.skus.find((s) => s.skuId === SKU)!;
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

test("PC: 생산계획의 안내에서 시작해 발주를 기록하고, 입고하면 기다리던 주문이 풀린다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "production");
  const before = await needs(page);
  const short = sku(before).toOrder;
  expect(short, "데모에 모자란 원판이 있다").toBeGreaterThan(0);
  const wait = before.waiting[0];

  await page.goto("/ax/production");
  await expect(page.getByTestId("sheet-notice")).toContainText("원판을 발주해야");
  await page.getByTestId("sheet-needs-link").click();
  await expect(page).toHaveURL(/tab=needs/);
  const card = page.getByTestId(`need-${SKU}`);
  await expect(card).toContainText(`${short}장`);
  await expect(card).toContainText(wait.case_no);

  // 발주 기록: 모자란 장수와 예상 입고일이 미리 들어 있다
  await page.getByTestId(`purchase-${SKU}`).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg.getByLabel(/수량/)).toHaveValue(String(short));
  await expect(dlg.getByLabel(/입고 예정일/)).toHaveValue(before.arrivalIfToday);
  await dlg.getByLabel(/입고 예정일/).fill(shift(before.today, -1));
  await dlg.getByRole("button", { name: "기록", exact: true }).click();
  await expect(dlg.getByRole("alert").first()).toBeInViewport();
  await dlg.getByLabel(/입고 예정일/).fill(before.arrivalIfToday);
  await dlg.getByRole("button", { name: "기록", exact: true }).click();
  await expect(dlg).toBeHidden({ timeout: 20_000 });
  await expect(page.getByTestId(`need-${SKU}`)).toHaveCount(0);
  await expect(page.getByTestId("needs-waiting")).toContainText(wait.case_no);
  const ordered = await needs(page);
  expect(sku(ordered)).toMatchObject({ toOrder: 0, incoming: short });

  // 주문 화면도 같은 말을 한다
  await page.goto(`/ax/orders/${wait.id}`);
  await expect(page.getByTestId("order-sheet-needs").first()).toBeVisible();
  await expect(page.locator("main")).toContainText(/발주한 원판/);
  await page.getByTestId("order-sheet-needs").first().click();

  // 입고 → 기다리는 주문이 사라지고 출하 예상이 늦어지지 않는다
  const row = page.getByTestId("purchase-row").filter({ hasText: "투명 6mm" });
  await row.getByTestId("purchase-receive").click();
  const rec = page.getByRole("dialog");
  await rec.getByLabel(/LOT/).fill("E2E-PU-1");
  await page.getByTestId("purchase-receive-ok").click();
  await expect(rec).toBeHidden({ timeout: 20_000 });
  await expect(page.getByTestId("needs-waiting")).toHaveCount(0);
  const after = await needs(page);
  expect(after.waiting).toEqual([]);
  expect(after.purchases.some((p) => p.sku_id === SKU)).toBe(false);
});

test("휴대폰: 같은 탭에서 발주 기록·예정일 변경·취소까지 할 수 있고 넘치지 않는다", async ({ browser }) => {
  const { defaultBrowserType: _b, ...iphone } = devices["iPhone 13"];
  void _b;
  const ctx = await browser.newContext({ ...iphone, viewport: { width: 360, height: 700 } });
  await prefs(ctx);
  const page = await ctx.newPage();
  await loginAs(page, "office");
  const n = await needs(page);
  await page.goto("/ax/optimize");
  await page.getByRole("tab", { name: /원판 소요·발주/ }).click();
  await noHorizontalOverflow(page);
  await page.getByTestId("purchase-new").click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel(/원판 규격/).selectOption("CL8-3660x2440");
  await dlg.getByLabel(/수량/).fill("4");
  await dlg.getByLabel(/공급사/).fill("휴대폰 시험");
  await dlg.getByRole("button", { name: "기록", exact: true }).click();
  await expect(dlg).toBeHidden({ timeout: 20_000 });
  const row = page.getByTestId("purchase-row").filter({ hasText: "휴대폰 시험" });
  await expect(row).toBeVisible();
  for (const id of ["purchase-cancel", "purchase-move", "purchase-receive"]) {
    const box = (await row.getByTestId(id).boundingBox())!;
    expect(box.height, id).toBeGreaterThanOrEqual(43.5);
    expect(box.x + box.width, id).toBeLessThanOrEqual(360);
  }
  const later = shift(n.arrivalIfToday, 3);
  await row.getByTestId("purchase-move").click();
  await page.getByRole("dialog").getByLabel(/입고 예정일/).fill(later);
  await page.getByRole("dialog").getByLabel(/이유|사유/).fill("공급사 출고 지연");
  await page.getByTestId("purchase-move-ok").click();
  await expect(page.getByRole("dialog")).toBeHidden({ timeout: 20_000 });
  expect((await needs(page)).purchases.find((p) => p.sku_id === "CL8-3660x2440")!.expected_on).toBe(later);
  await row.getByTestId("purchase-cancel").click();
  await page.getByRole("dialog").getByRole("textbox").fill("시험 정리");
  await page.getByTestId("purchase-cancel-ok").click();
  await expect(row).toHaveCount(0, { timeout: 20_000 });
  await noHorizontalOverflow(page);
  await ctx.close();
});

test("원판 재고 화면의 입고: 기다리는 발주와 잇고, 잘못 적은 입고는 취소하면 발주가 되살아난다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "production");
  const n = await needs(page);
  const made = await cmd<{ purchaseId: string }>(page, "purchase.order", { skuId: "CL12-3660x2440", qty: 3, expectedOn: n.arrivalIfToday, supplier: "입고 취소 시험" });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  const stock = async () => (await needs(page)).skus.find((s) => s.skuId === "CL12-3660x2440")!;
  const before = await stock();
  expect(before.incoming).toBe(3);

  await page.goto("/ax/optimize");
  await page.getByRole("tab", { name: /원판 재고/ }).click();
  await page.getByTestId("stock-receive").click();
  const dlg = page.getByRole("dialog");
  // 발주를 고르기 전에는 규격·공급사를 묻지 않는다 (발주에 이미 있다)
  await expect(dlg.getByLabel(/원판 규격/)).toHaveCount(0);
  await dlg.getByLabel(/어느 발주/).selectOption(made.body.result.purchaseId);
  await expect(dlg.getByLabel(/원판 규격/)).toHaveCount(0);
  await dlg.getByLabel(/LOT/).fill("E2E-UNDO-1");
  await dlg.getByLabel(/수량/).fill("4");
  await expect(dlg.getByText("발주보다 많이 들어왔습니다")).toBeVisible();
  await dlg.getByLabel(/수량/).fill("3");
  await expect(dlg.getByText("발주보다 많이 들어왔습니다")).toHaveCount(0);
  await dlg.getByRole("button", { name: "저장", exact: true }).click();
  await expect(dlg).toBeHidden({ timeout: 20_000 });
  expect(await stock()).toMatchObject({ onHand: before.onHand + 3, incoming: 0 });

  const row = page.getByRole("row").filter({ hasText: "E2E-UNDO-1" });
  await expect(row).toContainText("입고 취소 시험");
  await row.getByTestId("receipt-cancel").click();
  await page.getByRole("dialog").getByRole("textbox").fill("다른 규격을 잘못 적음");
  await page.getByTestId("receipt-cancel-ok").click();
  await expect(page.getByRole("dialog")).toBeHidden({ timeout: 20_000 });
  expect(await stock()).toMatchObject({ onHand: before.onHand, incoming: 3 });
  await cmd(page, "purchase.cancel", { purchaseId: made.body.result.purchaseId, reason: "시험 정리" });
});

test("거래처 계정은 원판 소요·발주를 조회할 수 없다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "customer:0");
  expect((await api(page, "material.needs")).status).toBe(403);
});
