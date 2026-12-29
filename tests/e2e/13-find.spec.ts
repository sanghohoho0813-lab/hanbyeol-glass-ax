/** 통합 검색 · 알림 센터 — PC·휴대폰 같은 기능 · 역할·거래처 차단 · 키보드 · 읽음 */
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { api, cmd, loginAs, noHorizontalOverflow, prefs } from "./helpers";

const vis = (p: Page, id: string) => p.locator(`[data-testid="${id}"]:visible`);
async function phone(browser: Browser, width = 390) {
  const { defaultBrowserType: _b, ...iphone } = devices["iPhone 13"];
  void _b;
  const ctx = await browser.newContext({ ...iphone, viewport: { width, height: 664 } });
  await prefs(ctx);
  return { ctx, page: await ctx.newPage() };
}
const LINE = { kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 900, heightMm: 1500, qty: 4, edge: "SEAMED" };

test.beforeEach(async ({ context }) => prefs(context));

test("통합 검색(PC): Ctrl+K → 번호 일부 → ↓·Enter로 이동 → 초성·메뉴 이름 → Esc면 연 버튼으로 복귀", async ({ page }) => {
  await loginAs(page, "ceo");
  const list = (await api<{ id: string; case_no: string; customer_name?: string }[]>(page, "rfq.list")).body.data;
  const target = list[3];
  await page.goto("/ax");
  await expect(vis(page, "live-clock").first()).toBeVisible();
  await page.keyboard.press("Control+k");
  const input = page.getByTestId("search-input");
  await expect(input).toBeFocused();
  // 처음에는 바로 갈 수 있는 화면
  await expect(page.getByTestId("search-palette").getByText("바로 가기")).toBeVisible();
  await input.fill(target.case_no.slice(-4));
  const hits = page.getByTestId("search-hit");
  await expect(hits.filter({ hasText: target.case_no }).first()).toBeVisible();
  const n = await hits.count();
  if (n > 1) {
    await input.press("ArrowDown");
    await expect(hits.nth(1)).toHaveAttribute("aria-selected", "true");
    await input.press("ArrowUp");
  }
  await expect(hits.first()).toHaveAttribute("aria-selected", "true");
  await input.press("Enter");
  await expect(page).toHaveURL(/\/ax\/(orders|quotes)\/[\w-]+$/);
  await expect(page.getByTestId("search-palette")).toHaveCount(0);

  await vis(page, "search-open").click();
  await input.fill("ㅈㄱㅎ");
  await expect(page.getByTestId("search-palette").getByRole("group", { name: "화면" })).toHaveCount(0);
  await input.fill("ㅅㅅㄱㅎ");
  await expect(hits.filter({ hasText: "생산계획" }).first()).toBeVisible();
  await input.fill("없는검색어입니다");
  await expect(page.getByTestId("search-empty")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("search-palette")).toHaveCount(0);
  await expect(vis(page, "search-open")).toBeFocused();
});

test("통합 검색: 생산 담당에게는 거래처 카드·청구서가 없고, 다른 거래처 번호는 포털에서 찾을 수 없다", async ({ page }) => {
  await loginAs(page, "ceo");
  const orders = (await api<{ id: string; case_no: string; customer_id: string }[]>(page, "rfq.list")).body.data;
  await loginAs(page, "production");
  await page.goto("/ax");
  await vis(page, "search-open").click();
  await page.getByTestId("search-input").fill("가상");
  await expect(page.getByTestId("search-hit").first()).toBeVisible();
  for (const name of ["거래처", "청구서", "문의"]) await expect(page.getByTestId("search-palette").getByRole("group", { name, exact: true })).toHaveCount(0);
  const me = await loginAs(page, "customer:0");
  const mine = new Set((await api<{ case_no: string }[]>(page, "portal.history")).body.data instanceof Array ? (await api<{ case_no: string }[]>(page, "portal.history")).body.data.map((x) => x.case_no) : []);
  const home = JSON.stringify((await api(page, "portal.home")).body.data);
  const other = orders.find((o) => !mine.has(o.case_no) && !home.includes(o.case_no))!;
  expect(other, me.name).toBeTruthy();
  await page.goto("/portal");
  await vis(page, "search-open").click();
  await page.getByTestId("search-input").fill(other.case_no);
  await expect(page.getByTestId("search-empty")).toBeVisible();
  expect((await api(page, "ax.search", { q: "HB-" })).status).toBe(403);
});

test("알림: 거래처 휴대폰 요청 → 대표 종에 숫자 → 열어서 누르면 그 견적으로 · 읽음 → 모두 읽음", async ({ page, browser }) => {
  await loginAs(page, "ceo");
  await cmd(page, "notify.read", { all: true });
  await page.goto("/ax");
  await expect(vis(page, "notify-open")).toBeVisible();
  await expect(vis(page, "notify-badge")).toHaveCount(0);

  const m = await phone(browser);
  await loginAs(m.page, "customer:0");
  const sent = await cmd<{ rfqId: string; caseNo: string }>(m.page, "rfq.submit", { clientKey: `find-${Date.now()}`, siteName: "알림 확인 현장", lines: [LINE] });
  expect(sent.status, JSON.stringify(sent.body)).toBe(200);
  await m.ctx.close();

  await page.reload();
  await expect(vis(page, "notify-badge")).toHaveText("1");
  await vis(page, "notify-open").click();
  const drawer = page.getByTestId("notify-drawer");
  const item = drawer.getByTestId("notify-item").first();
  await expect(item).toContainText("새 견적 요청");
  await expect(item).toContainText(sent.body.result.caseNo);
  await expect(item).toHaveAttribute("data-read", "false");
  await expect(drawer.getByTestId("notify-scope")).toContainText("문자·카카오톡");
  await item.click();
  await expect(page).toHaveURL(new RegExp(`/ax/quotes/${sent.body.result.rfqId}$`));
  await expect(drawer).toHaveCount(0);
  await expect(vis(page, "notify-badge")).toHaveCount(0);
  await vis(page, "notify-open").click();
  await expect(drawer.getByTestId("notify-item").first()).toHaveAttribute("data-read", "true");
  await expect(drawer.getByTestId("notify-read-all")).toBeDisabled();
});

test("알림: 문의 답변 → 거래처 휴대폰 종 → 누르면 그 문의가 바로 열린다 · 직원 미리보기에는 숫자·읽음 버튼이 없다", async ({ page, browser }) => {
  const m = await phone(browser);
  const me = await loginAs(m.page, "customer:1");
  const made = await cmd<{ inquiryId?: string; id?: string }>(m.page, "inquiry.create", { subject: "알림 답변 시험", body: "답변 부탁드립니다." });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  await cmd(m.page, "notify.read", { all: true });
  await loginAs(page, "office");
  const inq = (await api<{ id: string; subject: string }[]>(page, "inquiry.list", {})).body.data.find((x) => x.subject === "알림 답변 시험")!;
  const rep = await cmd(page, "inquiry.reply", { inquiryId: inq.id, body: "확인했습니다." });
  expect(rep.status, JSON.stringify(rep.body)).toBe(200);

  await m.page.goto("/portal");
  await expect(vis(m.page, "notify-badge")).toHaveText("1");
  for (const id of ["search-open", "notify-open", "prefs-open", "menu-open"]) {
    const b = (await vis(m.page, id).first().boundingBox())!;
    expect(Math.min(b.width, b.height), id).toBeGreaterThanOrEqual(44);
  }
  await vis(m.page, "notify-open").click();
  await expect(m.page.getByTestId("notify-item").first()).toContainText("답변이 도착");
  await noHorizontalOverflow(m.page);
  await m.page.getByTestId("notify-item").first().click();
  await expect(m.page).toHaveURL(/\/portal\/inquiries\?i=/);
  await expect(m.page.getByText("확인했습니다.")).toBeVisible();
  await m.ctx.close();

  const customers = (await api<{ customers: { id: string; name: string }[] }>(page, "form.options")).body.data.customers;
  const cus = customers.find((c) => me.customerName && c.name === me.customerName)!;
  await page.goto(`/portal?as=${cus.id}`);
  await expect(page.getByTestId("preview-banner")).toBeVisible();
  await expect(vis(page, "notify-badge")).toHaveCount(0);
  await vis(page, "notify-open").click();
  await expect(page.getByTestId("notify-item").first()).toBeVisible();
  await expect(page.getByTestId("notify-read-all")).toHaveCount(0);
  await page.getByTestId("notify-item").first().click();
  await expect(page).toHaveURL(new RegExp(`as=${cus.id}`));
});

for (const w of [360, 390, 430])
  test(`휴대폰 ${w}px: 검색·알림이 상단에 있고 화면이 넘치지 않는다 (AX·포털) · 검색창은 화면 전체`, async ({ browser }) => {
    const m = await phone(browser, w);
    for (const [who, url] of [["ceo", "/ax"], ["customer:0", "/portal"]] as const) {
      await loginAs(m.page, who);
      await m.page.goto(url);
      for (const id of ["search-open", "notify-open", "prefs-open"]) {
        const b = (await vis(m.page, id).first().boundingBox())!;
        expect(Math.min(b.width, b.height), `${who} ${id}`).toBeGreaterThanOrEqual(44);
        expect(b.x + b.width, `${who} ${id} 오른쪽`).toBeLessThanOrEqual(w);
      }
      await noHorizontalOverflow(m.page);
      await vis(m.page, "search-open").tap();
      const box = (await m.page.getByRole("dialog", { name: "통합 검색" }).boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(w - 1);
      await m.page.getByTestId("search-input").fill("HB-");
      await expect(m.page.getByTestId("search-hit").first()).toBeVisible();
      await noHorizontalOverflow(m.page);
      await m.page.getByTestId("search-hit").first().tap();
      await expect(m.page).toHaveURL(who === "ceo" ? /\/ax\/(orders|quotes)\// : /\/portal\/(orders|rfq)\//);
    }
    await m.ctx.close();
  });
