/** 출력 문서 — 견적서 · 작업지시서 · 거래명세서: 진입 버튼 → 화면 → 실제 PDF (PC · 휴대폰 · 역할별) */
import { devices, expect, test, type Page } from "@playwright/test";
import { api, BASE, cmd, loginAs, noHorizontalOverflow, prefs } from "./helpers";

const { defaultBrowserType: _ignore, ...IPHONE } = devices["iPhone 13"];
interface Rfq { id: string }
interface Detail { quotes: { id: string; status: string; supply_amount: number | null; total: number | null }[] }

/** 인쇄 결과(PDF)를 만들고 쪽수 반환 — 메뉴·도구 막대가 인쇄에서 빠지는지는 print 미디어로 따로 확인 */
async function pdfPages(page: Page) {
  const buf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  return (buf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
}

async function printHidesShell(page: Page) {
  await page.emulateMedia({ media: "print" });
  for (const id of ["doc-toolbar", "live-clock", "demo-bar"]) for (const el of await page.locator(`[data-testid="${id}"]`).all()) await expect(el, `${id} 인쇄 제외`).toBeHidden();
  await expect(page.locator(".doc-paper")).toBeVisible();
  // 종이 폭이 화면 배율(zoom)에 묶이지 않고 인쇄 폭을 채운다
  expect(await page.locator(".doc-paper").evaluate((e) => getComputedStyle(e).zoom)).toBe("1");
  await page.emulateMedia({ media: null });
}

test("AX 견적서: 상세 → 견적서 버튼 → 금액 일치 · 데모 표시 · PDF 1쪽 · 상단 뒤로가기로 견적 상세 복귀", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "ceo");
  const list = (await api<Rfq[]>(page, "rfq.list")).body.data;
  let hit: { rfqId: string; total: number } | null = null;
  for (const r of list) {
    const d = (await api<Detail>(page, "rfq.detail", { rfqId: r.id })).body.data;
    if ((d.quotes[0]?.supply_amount ?? 0) > 0) {
      hit = { rfqId: r.id, total: d.quotes[0].total! };
      break;
    }
  }
  expect(hit).toBeTruthy();
  await page.goto(`/ax/quotes/${hit!.rfqId}`);
  await page.getByTestId("quote-print").click();
  await expect(page.getByTestId("doc-quote")).toBeVisible();
  await expect(page.getByTestId("doc-total")).toHaveText(`${hit!.total.toLocaleString("ko-KR")}원`);
  await expect(page.getByTestId("doc-stamp")).toContainText("데모 · 거래 효력 없음");
  // QR은 이 사이트 주소의 거래처 화면을 가리킨다
  expect(await page.getByTestId("doc-qr").getAttribute("data-url")).toBe(`${BASE}/portal/rfq/${hit!.rfqId}`);
  await noHorizontalOverflow(page);
  await printHidesShell(page);
  expect(await pdfPages(page)).toBe(1);
  await page.locator('[data-testid="header-back"]:visible').click();
  await expect(page).toHaveURL(new RegExp(`/ax/quotes/${hit!.rfqId}$`));
});

test("회사 정보: 비어 있으면 안내 → 설정에서 입력 → 견적서 공급자 칸에 반영 (값을 지어내지 않음)", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "ceo");
  const list = (await api<Rfq[]>(page, "rfq.list")).body.data;
  const d = (await api<Detail>(page, "rfq.detail", { rfqId: list[0].id })).body.data;
  const url = d.quotes[0]?.supply_amount ? `/ax/quotes/${list[0].id}/print/${d.quotes[0].id}` : null;
  await page.goto("/ax/settings?tab=doc");
  await page.getByTestId("doc-bizNo").fill("123");
  await page.getByTestId("doc-info-save").click();
  await expect(page.getByText("숫자 10자리로 입력하세요")).toBeVisible();
  await page.getByTestId("doc-bizNo").fill("0000000000");
  await page.getByTestId("doc-ceoName").fill("시험 대표(가상)");
  await page.getByTestId("doc-address").fill("시험 주소(가상)");
  await page.getByTestId("doc-phone").fill("02-000-0000");
  await page.getByTestId("doc-info-save").click();
  await expect(page.getByText("견적서·거래명세서에 바로 반영됩니다")).toBeVisible();
  if (url) {
    await page.goto(url);
    await expect(page.getByTestId("doc-supplier")).toContainText("000-00-00000");
    await expect(page.getByTestId("doc-supplier")).toContainText("시험 대표(가상)");
    await expect(page.getByTestId("doc-missing-link")).toHaveCount(0);
  }
  // 다른 시험에 영향을 주지 않게 되돌린다
  const r = await cmd(page, "company.info", {});
  expect(r.status).toBe(200);
});

test("생산 담당: 작업지시서 PDF · 출고증에 금액 없음 · 견적서는 서버가 거부", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "production");
  const plans = (await api<{ plans: { id: string; metrics: { pieces: number } }[] }>(page, "prod.board")).body.data.plans;
  await page.goto(`/ax/production/plans/${plans[0].id}`);
  await page.getByTestId("plan-print").click();
  await expect(page.getByTestId("doc-worksheet")).toBeVisible();
  // 조각표 합계 = 계획의 실제 재단 조각 수
  const cells = await page.getByTestId("doc-lines").locator("tbody tr td:nth-child(5) b").allInnerTexts();
  expect(cells.reduce((t, x) => t + Number(x), 0)).toBe(plans[0].metrics.pieces);
  await expect(page.getByTestId("doc-worksheet")).not.toContainText(/원가|단가|판매가/);
  expect(await pdfPages(page)).toBeGreaterThan(0);

  const ships = (await api<{ shipments: { id: string; status: string }[] }>(page, "finance.overview")).body.data.shipments;
  await page.goto(`/ax/finance/shipments/${ships.find((s) => s.status !== "CANCELLED")!.id}/print`);
  await expect(page.getByTestId("doc-statement")).toBeVisible();
  await expect(page.getByTestId("doc-statement")).toContainText("출고증");
  await expect(page.getByTestId("doc-total")).toHaveCount(0);
  await expect(page.getByTestId("doc-statement")).not.toContainText(/단가|공급가액|부가세/);
  expect((await api(page, "doc.quote", { quoteId: "quo_xxxxxxxxxxxx" })).status).toBe(403);
});

test("거래처 휴대폰: 견적서·거래명세서 진입 → 한눈에/크게 보기 → 가로 넘침 없음 → PDF", async ({ browser }) => {
  const ctx = await browser.newContext({ ...IPHONE, baseURL: BASE, locale: "ko-KR", timezoneId: "Asia/Seoul" });
  await prefs(ctx);
  const page = await ctx.newPage();
  let shipped: string | null = null;
  let quoted: string | null = null;
  let statements = 0;
  for (let i = 0; i < 3 && !(statements && quoted); i++) {
    await loginAs(page, `customer:${i}`);
    // 거래처마다 처음부터 — 앞 거래처의 주문 번호가 남아 있으면 (당연히) 이 거래처는 열 수 없다
    shipped = null;
    const h = (await api<{ quotes: { rfq_id: string }[]; orders: { id: string }[] }>(page, "portal.history")).body.data as unknown as Record<string, { id: string }[]>;
    const orders = Object.values(h).filter(Array.isArray).flat().filter((x) => typeof x?.id === "string" && x.id.startsWith("ord_"));
    for (const o of orders) {
      const d = (await api<{ shipments: { status: string }[] }>(page, "portal.order", { orderId: o.id })).body.data;
      if (d?.shipments?.some((s) => ["DISPATCHED", "DELIVERED"].includes(s.status))) {
        shipped = o.id;
        break;
      }
    }
    if (!shipped) continue;
    const home = (await api<{ quotes: { rfq_id: string }[] }>(page, "portal.home")).body.data;
    quoted = home.quotes[0]?.rfq_id ?? null;
    await page.goto(`/portal/orders/${shipped}`);
    await page.getByTestId("portal-shipment-print").first().click();
    await expect(page.getByTestId("doc-statement")).toBeVisible();
    await expect(page.getByTestId("doc-total")).toBeVisible();
    await noHorizontalOverflow(page);
    await expect(page.getByTestId("doc-frame")).toBeInViewport();
    // 한눈에 보기: 종이가 화면 폭 안에 다 들어온다 → 크게 보기: 실제 크기 (상자 안에서만 좌우 스크롤)
    const w = () => page.locator(".doc-paper").evaluate((e) => e.getBoundingClientRect().width);
    const vw = page.viewportSize()!.width;
    await expect.poll(w).toBeLessThanOrEqual(vw);
    await page.getByTestId("doc-zoom").click();
    await expect.poll(w).toBeGreaterThan(700);
    await noHorizontalOverflow(page);
    await page.getByTestId("portal-back").click();
    await expect(page).toHaveURL(new RegExp(`/portal/orders/${shipped}`));
    statements++;
  }
  // 마지막 거래처가 아니라 '한 곳이라도 확인했는가' — 견적서를 찾느라 다음 거래처로 넘어가도 앞에서 확인한 것은 그대로다
  expect(statements, "거래명세서를 확인한 거래처").toBeGreaterThan(0);
  if (quoted) {
    await page.goto(`/portal/rfq/${quoted}`);
    await page.getByTestId("portal-quote-print").click();
    await expect(page.getByTestId("doc-quote")).toBeVisible();
    await expect(page.getByTestId("doc-stamp")).toContainText("데모");
    await noHorizontalOverflow(page);
    expect(await pdfPages(page)).toBeGreaterThan(0);
  }
  // 거래처가 내부용 문서 주소를 열어도 내용이 나오지 않는다
  await page.goto("/ax/finance");
  await expect(page.getByTestId("doc-statement")).toHaveCount(0);
  await ctx.close();
});

test("직원의 고객 화면 미리보기에서도 견적서를 열 수 있고, 돌아가도 미리보기가 유지된다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "ceo");
  const q = (await api<{ id: string; customer_id?: string; status: string }[]>(page, "rfq.list")).body.data;
  let done = false;
  for (const r of q) {
    const d = (await api<Detail & { rfq: { customer_id: string } }>(page, "rfq.detail", { rfqId: r.id })).body.data;
    if (d.quotes[0]?.status !== "SENT" || !d.rfq.customer_id) continue;
    await page.goto(`/portal/rfq/${r.id}?as=${d.rfq.customer_id}`);
    await page.getByTestId("portal-quote-print").click();
    await expect(page.getByTestId("doc-quote")).toBeVisible();
    const before = new URL(page.url()).search;
    await page.getByTestId("portal-back").click();
    await expect(page.getByTestId("portal-quote")).toBeVisible();
    expect(new URL(page.url()).search).toBe(before);
    done = true;
    break;
  }
  expect(done).toBe(true);
});
