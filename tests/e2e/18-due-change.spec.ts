/** 납기 약속: 늦는 주문 → 거래처와 합의한 새 출하일 기록 → 거래처 화면 안내 (내부 사유 비노출) · 휴대폰 동등 · 출하 약속 설정 · 상세 화면 제목 */
import { devices, expect, test, type Page } from "@playwright/test";
import { api, loginAs, noHorizontalOverflow, prefs } from "./helpers";

type Board = { orders: { id: string; case_no: string; customer_name: string; late: boolean; late_days: number; forecast_ship: string | null; promised_date: string | null }[] };
const board = async (page: Page) => (await api<Board>(page, "prod.board")).body.data.orders;
const INTERNAL = "강화로 정비로 밀림 — 내부 사정 기록";

test("PC: 늦는 주문의 새 출하일을 합의로만 바꾸고, 거래처에는 날짜와 안내문만 보인다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "office");
  const late = (await board(page)).filter((o) => o.late);
  expect(late.length, "데모에 늦는 주문이 있다").toBeGreaterThan(0);
  const o = late[0];
  await page.goto(`/ax/orders/${o.id}`);
  await page.getByTestId("due-change-notice").click();
  const dlg = page.getByRole("dialog");
  // 지금 계산으로 지킬 수 있는 가장 빠른 날이 미리 들어 있다
  await expect(dlg.getByLabel(/새 출하일/)).toHaveValue(o.forecast_ship!);
  await dlg.getByLabel(/합의 내용/).fill(INTERNAL);
  await dlg.getByLabel(/거래처에 보이는 안내/).fill("1월 초 오전에 도착하도록 준비합니다");
  // 합의 표시 없이 저장하면 막고, 이유가 화면 안에 보인다 (창 아래에 가려지지 않는다)
  await page.getByTestId("due-change-notice-ok").click();
  const err = dlg.getByRole("alert").filter({ hasText: "합의" });
  await expect(err).toBeInViewport();
  await dlg.getByText("거래처와 합의했습니다", { exact: true }).click();
  await page.getByTestId("due-change-notice-ok").click();
  await expect(dlg).toBeHidden({ timeout: 20_000 });
  await expect(page.getByTestId("due-change-notice")).toHaveCount(0);
  await expect(page.getByText(/이전 약속/).first()).toBeVisible();
  expect((await board(page)).find((x) => x.id === o.id)!.late).toBe(false);

  // 거래처 화면
  const customers = (await (await page.request.get("/api/demo/accounts")).json()).accounts.filter((a: { role: string }) => a.role === "customer") as { customerName: string }[];
  const idx = customers.findIndex((c) => c.customerName === o.customer_name);
  if (idx >= 0) {
    await loginAs(page, `customer:${idx}`);
    await page.goto(`/portal/orders/${o.id}`);
    const box = page.getByTestId("due-changed");
    await expect(box).toContainText("1월 초 오전에 도착하도록 준비합니다");
    const raw = JSON.stringify((await api(page, "portal.order", { orderId: o.id })).body);
    for (const bad of [INTERNAL, "kpi_due_date", "due_change_cause", "우리 사정"]) expect(raw).not.toContain(bad);
    await expect(page.locator("body")).not.toContainText("내부 사정 기록");
    // 알림에도 내부 사유가 없다
    expect(JSON.stringify((await api(page, "portal.notifications")).body)).not.toContain("내부 사정 기록");
  }
});

test("휴대폰: 생산계획 → 주문 → 출하일 변경까지 같은 경로 · 생산 담당에게는 변경 버튼이 없다", async ({ browser }) => {
  const { defaultBrowserType: _b, ...iphone } = devices["iPhone 13"];
  void _b;
  const ctx = await browser.newContext({ ...iphone, viewport: { width: 360, height: 700 } });
  await prefs(ctx);
  const page = await ctx.newPage();
  await loginAs(page, "office");
  const o = (await board(page)).find((x) => x.promised_date)!;
  await page.goto(`/ax/orders/${o.id}`);
  const btn = page.getByTestId("due-change").first();
  await expect(btn).toBeVisible();
  expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await noHorizontalOverflow(page);
  await btn.click();
  const dlg = page.getByRole("dialog");
  // 지난 날짜는 서버가 거절한다
  await dlg.getByLabel(/새 출하일/).fill("2020-01-02");
  await dlg.getByLabel(/합의 내용/).fill("지난 날짜 시험");
  await dlg.getByText("거래처와 합의했습니다", { exact: true }).click();
  await page.getByTestId("due-change-ok").click();
  await expect(dlg.getByRole("alert").first()).toBeInViewport();
  expect((await board(page)).find((x) => x.id === o.id)!.promised_date).toBe(o.promised_date);
  await loginAs(page, "production");
  await page.goto(`/ax/orders/${o.id}`);
  await expect(page.getByText("줄별 진행").first()).toBeVisible();
  await expect(page.getByTestId("due-change")).toHaveCount(0);
  await ctx.close();
});

test("PC 폭 1100~1440px: 상세 화면 제목이 잘리거나 여러 줄로 짜부라지지 않는다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "ceo");
  const o = (await board(page))[0];
  await page.goto(`/ax/orders/${o.id}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  for (const width of [1100, 1280, 1366, 1440]) {
    await page.setViewportSize({ width, height: 760 });
    const m = await page.evaluate(() => {
      const t = document.querySelector('[data-testid="page-title"]')!;
      const h = document.querySelector("h1")!;
      return { cut: t.scrollWidth - t.clientWidth, lines: Math.round(h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight)) };
    });
    expect(m.cut, `${width}px 상단 제목 잘림`).toBeLessThanOrEqual(1);
    expect(m.lines, `${width}px 제목 줄 수`).toBeLessThanOrEqual(2);
  }
});
