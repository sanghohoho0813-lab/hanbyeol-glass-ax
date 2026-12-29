/** 화면 다듬기 재발 방지: 문장 속 날짜 · 노트북 폭 배치 · 강화로 전체 보기 · 휴대폰 재고표 */
import { devices, expect, test } from "@playwright/test";
import { api, loginAs, noHorizontalOverflow, prefs } from "./helpers";

for (const who of ["ceo", "office", "production", "customer:0"] as const)
  test(`화면에 2026-12-30 같은 원본 날짜가 나오지 않는다 — ${who}`, async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, who);
    let urls: string[];
    if (who.startsWith("customer")) {
      const h = (await api<{ orders: { id: string }[]; rfqs: { id: string }[] }>(page, "portal.history")).body.data;
      urls = ["/portal", "/portal/history", ...h.orders.slice(0, 2).map((o) => `/portal/orders/${o.id}`), ...h.rfqs.slice(0, 2).map((r) => `/portal/rfq/${r.id}`)];
    } else {
      const b = (await api<{ orders: { id: string }[] }>(page, "prod.board")).body.data;
      urls = ["/ax", "/ax/production", "/ax/optimize?tab=needs", "/ax/quality", "/ax/finance", "/ax/coach", "/ax/evidence?tab=summary", ...b.orders.slice(0, 2).map((o) => `/ax/orders/${o.id}`)];
    }
    for (const u of urls) {
      const r = await page.goto(u);
      expect(r!.status(), u).toBeLessThan(400);
      await page.waitForLoadState("networkidle");
      await expect(page.locator("main h1, main h2, main h3").first()).toBeVisible({ timeout: 20_000 });
      const raw = await page.evaluate(() => document.querySelector("main")!.innerText.match(/.{0,30}\b20\d\d-\d\d-\d\d\b.{0,20}/g) ?? []);
      expect(raw, `${who} ${u}`).toEqual([]);
    }
  });

test("노트북 폭(1280·1366·1440)에서 첫 화면의 표가 오른쪽에서 잘리지 않고, 주문 화면은 금액이 옆에 나란히 놓인다", async ({ browser }) => {
  for (const width of [1280, 1366, 1440]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    await prefs(ctx);
    const page = await ctx.newPage();
    await loginAs(page, "ceo");
    await page.goto("/ax");
    await expect(page.locator("main table").first()).toBeVisible({ timeout: 20_000 });
    await noHorizontalOverflow(page);
    const cut = await page.evaluate(() => [...document.querySelectorAll("main table")].filter((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth > 1).map((t) => `${t.closest("section")?.querySelector("h2,h3")?.textContent}: ${t.parentElement!.scrollWidth} > ${t.parentElement!.clientWidth}`));
    expect(cut, `${width}px`).toEqual([]);
    const o = (await api<{ orders: { id: string }[] }>(page, "prod.board")).body.data.orders[0];
    await page.goto(`/ax/orders/${o.id}`);
    const left = (await page.getByRole("heading", { name: "줄별 진행" }).boundingBox())!;
    const right = (await page.getByRole("heading", { name: "금액", exact: true }).boundingBox())!;
    expect(right.x, `${width}px 두 단`).toBeGreaterThan(left.x + 300);
    await noHorizontalOverflow(page);
    await ctx.close();
  }
});

test("강화로 대기: 접힌 나머지까지 모두 볼 수 있고, 재단이 끝난 로드는 처음부터 다 보인다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "production");
  const loads = (await api<{ loads: { id: string; load_no: string; status: string }[] }>(page, "prod.board")).body.data.loads.filter((l) => l.status === "PLANNED");
  test.skip(loads.length <= 6, "데모에 강화로 대기가 적다");
  await page.goto("/ax/production");
  const rows = page.getByText(/^FL-\d{6}-\d+/);
  await expect(rows.first()).toBeVisible();
  const first = await rows.count();
  expect(first).toBeLessThan(loads.length);
  await page.getByTestId("furnace-more").click();
  await expect(rows).toHaveCount(loads.length);
  await page.getByTestId("furnace-more").click();
  await expect(rows).toHaveCount(first);
});

test("휴대폰 재고표: 규격 하나가 두 줄 안에 들어오고 재고 없는 규격은 접혀 있다", async ({ browser }) => {
  const { defaultBrowserType: _b, ...iphone } = devices["iPhone 13"];
  void _b;
  const ctx = await browser.newContext({ ...iphone, viewport: { width: 360, height: 700 } });
  await prefs(ctx);
  const page = await ctx.newPage();
  await loginAs(page, "production");
  await page.goto("/ax/optimize?tab=needs");
  const table = page.getByTestId("needs-free").locator("tbody tr");
  await expect(table.first()).toBeVisible();
  // 재고·예약·주문 몫·여유·들어올 것 다섯 숫자가 같은 줄에 있다
  const tops = await table.first().locator("td[data-label]").evaluateAll((c) => c.map((x) => Math.round(x.getBoundingClientRect().top)));
  expect(tops.length).toBe(5);
  expect(new Set(tops).size, tops.join(",")).toBe(1);
  await noHorizontalOverflow(page);
  await page.getByRole("tab", { name: /원판 재고/ }).click();
  const all = page.getByTestId("stock-empty-toggle");
  await expect(all).toBeVisible();
  const n = await page.locator("main table").first().locator("tbody tr").count();
  await all.click();
  expect(await page.locator("main table").first().locator("tbody tr").count()).toBeGreaterThan(n);
  await noHorizontalOverflow(page);
  await ctx.close();
});
