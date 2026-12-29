/**
 * 클릭 전수 (v5.0 Q07): 역할별 주요 화면의 버튼·탭을 모두 눌러 본다 — 대화상자는 열리는 것까지 확인하고 닫는다 (격리된 임시 DB)
 * 실패 기준: 화면 오류(pageerror) · 콘솔 오류 · 서버 5xx · 빈 화면(dead-end)
 * 업무상 거부(400/403/409 등)는 정상 응답이다 (화면에 안내가 뜨는지 따로 본다).
 */
import { test } from "@playwright/test";
import { api, loginAs, prefs } from "./helpers";
import { runWalk as run } from "./walker";

test.beforeEach(async ({ context }) => {
  await prefs(context);
});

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
