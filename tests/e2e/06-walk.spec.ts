/**
 * 클릭 전수 (v5.0 Q07): 역할별 주요 화면의 버튼·탭을 모두 눌러 본다 — 대화상자는 열리는 것까지 확인하고 닫는다 (격리된 임시 DB)
 * 실패 기준: 화면 오류(pageerror) · 콘솔 오류 · 서버 5xx · 빈 화면(dead-end)
 * 업무상 거부(400/403/409 등)는 정상 응답이다 (화면에 안내가 뜨는지 따로 본다).
 */
import { expect, test, type Page } from "@playwright/test";
import { api, loginAs, prefs, type Who } from "./helpers";

test.beforeEach(async ({ context }) => {
  await prefs(context);
});

const SKIP = /logout|portal-logout|demo-reset|course-|present-start|tour-start|menu-open|device-|prefs|att-input/;

async function walk(page: Page, path: string, problems: string[], stats: { clicks: number; pages: number }) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  stats.pages++;
  const main = page.locator("main");
  if ((await main.count()) && !((await main.innerText()).trim().length > 20)) problems.push(`${path}: 빈 화면`);
  const sel = "main button:visible:not([disabled]), main [role=tab]:visible";
  const n = Math.min(await page.locator(sel).count(), 45);
  for (let i = 0; i < n; i++) {
    const loc = page.locator(sel).nth(i);
    if (!(await loc.count())) break;
    const tid = (await loc.getAttribute("data-testid")) ?? "";
    if (SKIP.test(tid)) continue;
    try {
      await loc.click({ timeout: 3000 });
      stats.clicks++;
      await page.waitForTimeout(150);
      // 대화상자가 열렸으면 닫는다 (확정 버튼은 누르지 않음 — 열리는 것까지가 이 단계)
      const dlg = page.getByRole("dialog");
      if (await dlg.count()) {
        await page.keyboard.press("Escape");
        await page.waitForTimeout(100);
        if (await dlg.count()) {
          const close = dlg.getByRole("button", { name: /닫기|취소|아니오/ }).first();
          if (await close.count()) await close.click({ timeout: 2000 }).catch(() => undefined);
        }
      }
      if (new URL(page.url()).pathname !== path.split("?")[0]) {
        await page.waitForLoadState("networkidle").catch(() => undefined);
        await page.goto(path);
        await page.waitForLoadState("networkidle");
      }
    } catch {
      // 클릭 직전에 화면이 바뀌어 사라진 버튼 — 다음으로
    }
  }
}

async function run(page: Page, who: Who, paths: string[]) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`pageerror ${page.url()}: ${e.message.slice(0, 160)}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text())) problems.push(`console ${page.url()}: ${m.text().slice(0, 160)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500) problems.push(`HTTP ${r.status()} ${r.url()}`);
  });
  await loginAs(page, who);
  const stats = { clicks: 0, pages: 0 };
  for (const p of paths) await walk(page, p, problems, stats);
  console.log(`${who}: 화면 ${stats.pages} · 클릭 ${stats.clicks}`);
  expect(problems, problems.slice(0, 12).join("\n")).toEqual([]);
  expect(stats.clicks).toBeGreaterThan(paths.length);
}

test("클릭 전수 — 대표", async ({ page }) => {
  test.setTimeout(600_000);
  await loginAs(page, "ceo");
  const rfq = (await api<{ id: string }[]>(page, "rfq.list")).body.data[0].id;
  const order = (await api<{ orders: { id: string }[] }>(page, "prod.board")).body.data.orders[0]?.id;
  const cust = (await api<{ id: string }[]>(page, "customer.list")).body.data[0].id;
  await run(page, "ceo", ["/ax", "/ax/quotes", `/ax/quotes/${rfq}`, ...(order ? [`/ax/orders/${order}`] : []), "/ax/production", "/ax/quality", "/ax/optimize", "/ax/profit", "/ax/coach", "/ax/evidence", "/ax/customers", `/ax/customers/${cust}`, "/ax/finance", "/ax/settings", "/ax/admin", "/ax/why"]);
});

test("클릭 전수 — 영업·생산", async ({ page }) => {
  test.setTimeout(600_000);
  await run(page, "office", ["/ax", "/ax/quotes", "/ax/customers", "/ax/finance", "/ax/coach", "/ax/settings"]);
  await run(page, "production", ["/ax", "/ax/production", "/ax/quality", "/ax/optimize", "/ax/finance", "/ax/evidence"]);
});

test("클릭 전수 — 거래처 포털", async ({ page }) => {
  test.setTimeout(600_000);
  await loginAs(page, "customer:0");
  const home = (await api<{ orders: { id: string }[]; rfqs: { id: string }[] }>(page, "portal.home")).body.data;
  await run(page, "customer:0", ["/portal", "/portal/request", ...(home.rfqs[0] ? [`/portal/rfq/${home.rfqs[0].id}`] : []), ...(home.orders[0] ? [`/portal/orders/${home.orders[0].id}`] : []), "/portal/history", "/portal/inquiries", "/portal/account"]);
});
