/**
 * 2026-12 UI·UX 회차 — 실제 화면 점검에서 나온 문제의 재발 방지
 * 1) 출하 가능일이 지난 견적: 거래처는 발주 대신 '새 출하일 요청', 내부는 '새 출하일로 다시 견적'
 * (휴대폰 컨텍스트 = Chromium + iPhone 13 에뮬레이션 · 실기기 아님)
 */
import { devices, expect, test, type Browser, type Page } from "@playwright/test";
import { api, BASE, loginAs, noHorizontalOverflow, prefs } from "./helpers";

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
    const list = (await api<{ id: string; case_no: string; site_name: string; ship_passed: boolean; quote_status: string; customer_name: string }[]>(page, "rfq.list")).body.data;
    const stale = list.find((r) => r.ship_passed && r.quote_status === "SENT" && r.site_name.includes("청주"));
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

test.describe("출하 가능일이 지난 견적 — 내부에서 바로 다시 견적", () => {
  test("AX 상세 '새 출하일로 다시 견적'(확인 창) → 같은 품목 새 차수 초안 · 출하일 오늘 이후 · 경고 사라지고 승인 가능", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "office");
    const list = (await api<{ id: string; site_name: string; ship_passed: boolean; quote_status: string }[]>(page, "rfq.list")).body.data;
    const stale = list.find((r) => r.ship_passed && r.quote_status === "SENT" && r.site_name.includes("진천"));
    expect(stale, "시드에 내부 재견적용 두 번째 사례(진천)가 있어야 함").toBeTruthy();
    // 오늘의 업무: '회신 기다리는 견적' 칸에 출하일 지남 건수
    await page.goto("/ax");
    await expect(page.getByTestId("q-quotes-open")).toContainText("출하일 지남");
    const before = (await api<{ lines: { width_mm: number; height_mm: number; qty: number }[] }>(page, "rfq.detail", { rfqId: stale!.id })).body.data;
    const pick = (ls: { width_mm: number; height_mm: number; qty: number }[]) => ls.map((l) => [l.width_mm, l.height_mm, l.qty]);
    await page.goto(`/ax/quotes/${stale!.id}`);
    await expect(page.getByTestId("quote-ship-passed-notice")).toContainText("발주할 수 없습니다");
    await page.getByTestId("quote-requote").click();
    await expect(page.getByRole("dialog")).toContainText("다시");
    await page.getByTestId("quote-requote-ok").click();
    await expect.poll(async () => (await api<{ quotes: { revision: number }[] }>(page, "rfq.detail", { rfqId: stale!.id })).body.data.quotes[0].revision).toBe(2);
    const d = (await api<{ quotes: { status: string; ship_date: string }[]; shipPassed: boolean; lines: { width_mm: number; height_mm: number; qty: number }[] }>(page, "rfq.detail", { rfqId: stale!.id })).body.data;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
    expect(d.quotes[0].status).toBe("DRAFT");
    expect(d.quotes[0].ship_date >= today).toBe(true);
    expect(d.shipPassed).toBe(false);
    expect(pick(d.lines)).toEqual(pick(before.lines));
    await expect(page.getByTestId("quote-ship-passed-notice")).toHaveCount(0);
    await expect(page.getByTestId("quote-approve-stale")).toHaveCount(0);
    await expect(page.getByTestId("quote-approve")).toBeVisible();
  });
});

test.describe("휴대폰 상단 고정 영역 · 화면 이동 후 제목 위치", () => {
  test("휴대폰: 가설 안내는 한 줄(자세히로 전체 문장) · 고정 상단이 화면의 30%를 넘지 않음 · PC는 전체 문장", async ({ page, context, browser }) => {
    const m = await phone(browser);
    await loginAs(m.page, "ceo");
    await m.page.goto("/ax");
    const banner = m.page.getByTestId("hypothesis-banner");
    await expect(banner).toContainText("가설 설정값");
    const vh = m.page.viewportSize()!.height;
    const headBottom = await m.page.locator("header").first().evaluate((e) => e.getBoundingClientRect().bottom);
    expect(headBottom, "고정 상단 높이(px)").toBeLessThanOrEqual(vh * 0.3);
    await m.page.getByTestId("hypothesis-toggle").click();
    await expect(m.page.getByTestId("hypothesis-full")).toContainText("가설(수정 가능한 데모 설정값)");
    await m.ctx.close();
    await prefs(context);
    await loginAs(page, "ceo");
    await page.goto("/ax");
    await expect(page.getByTestId("hypothesis-banner")).toContainText("공장 확인 전에는 계산 결과를 참고용으로만");
  });

  test("휴대폰: 내린 목록에서 견적을 열면 제목·처리 버튼이 고정 상단 밑에 가려지지 않는다", async ({ browser }) => {
    const m = await phone(browser);
    await loginAs(m.page, "ceo");
    await m.page.goto("/ax/quotes");
    const cards = m.page.getByTestId("quote-card");
    await expect(cards.nth(2)).toBeVisible();
    await cards.nth(2).scrollIntoViewIfNeeded();
    await m.page.mouse.wheel(0, 300);
    await cards.nth(2).click();
    await m.page.waitForURL(/\/ax\/quotes\/rfq_/);
    const title = m.page.locator("main h1").first();
    await expect(title).toBeVisible();
    const headBottom = await m.page.locator("header").first().evaluate((e) => e.getBoundingClientRect().bottom);
    await expect.poll(async () => (await title.boundingBox())!.y).toBeGreaterThanOrEqual(headBottom - 1);
    await m.ctx.close();
  });
});

test.describe("긴 상세 화면 목차", () => {
  test("휴대폰 견적 상세: 목차가 상단에 붙어 있고, 누르면 그 섹션이 목차 바로 아래로 · 지금 섹션 표시", async ({ browser }) => {
    const m = await phone(browser);
    const p = m.page;
    await loginAs(p, "ceo");
    const r = (await api<{ id: string; verdict: string | null }[]>(p, "rfq.list")).body.data.find((x) => x.verdict && x.verdict !== "BLOCKED")!;
    await p.goto(`/ax/quotes/${r.id}`);
    const nav = p.getByTestId("section-nav");
    await expect(nav).toBeVisible();
    const items = await p.getByTestId("section-nav-item").allInnerTexts();
    for (const want of ["수주 판단", "가격 · 원가", "출하일 계산", "요청 내용", "품목"]) expect(items).toContain(want);
    for (const h of await p.getByTestId("section-nav-item").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44);
    // 내려서 확인 (시험 대상은 고정 위치 — 휠 이벤트 처리 속도와 무관하게 같은 위치로)
    await p.evaluate(() => window.scrollTo({ top: 2500, behavior: "instant" as ScrollBehavior }));
    // 스크롤이 끝나 목차가 상단 바 바로 밑에 붙을 때까지 기다린다 (CI처럼 느린 환경에서 스크롤 전에 위치를 읽지 않게 · 기준은 같음 ±2px)
    const gap = () => p.evaluate(() => {
      const nav = document.querySelector('[data-testid="section-nav"]')!.getBoundingClientRect().top;
      const head = document.querySelector("header")!.getBoundingClientRect().bottom;
      return Math.abs(nav - head);
    });
    await expect.poll(gap, { timeout: 10_000 }).toBeLessThanOrEqual(2);
    expect(await p.evaluate(() => window.scrollY), "실제로 내려간 상태에서 확인").toBeGreaterThan(300);
    // 고정 영역 예산 (HEADER_NAV_SETTINGS_CONTRACT §1): 상단 + 목차 ≤ 37% (데모 바 포함) · 데모 바(데모 전용)를 뺀 운영 기준 ≤ 30%
    const fixed = await nav.evaluate((e) => ({ bottom: e.getBoundingClientRect().bottom, demo: parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--demo-h")) || 0, vh: innerHeight }));
    expect(fixed.bottom / fixed.vh, "데모: 상단+목차 비율").toBeLessThanOrEqual(0.37);
    expect((fixed.bottom - fixed.demo) / fixed.vh, "운영 기준: 상단+목차 비율").toBeLessThanOrEqual(0.3);
    await expect(p.locator('[data-testid="section-nav-item"][aria-current="true"]')).toHaveCount(1);
    await p.getByTestId("section-nav-item").filter({ hasText: "출하일 계산" }).click();
    const target = p.getByTestId("schedule-card");
    await expect.poll(async () => {
      const nb = await nav.evaluate((e) => e.getBoundingClientRect().bottom);
      const tt = await target.evaluate((e) => e.getBoundingClientRect().top);
      return tt >= nb - 2 && tt <= nb + 40;
    }).toBe(true);
    await expect(p.locator('[data-testid="section-nav-item"][aria-current="true"]')).toHaveText("출하일 계산");
    await m.ctx.close();
  });

  test("PC 간편 보기: 접혀 있는 '상세 계산'을 목차에서 누르면 펼친 뒤 이동 · 주문 상세에도 목차", async ({ page, context }) => {
    await prefs(context, { view: "simple" });
    await loginAs(page, "ceo");
    const r = (await api<{ id: string; verdict: string | null }[]>(page, "rfq.list")).body.data.find((x) => x.verdict && x.verdict !== "BLOCKED")!;
    await page.goto(`/ax/quotes/${r.id}`);
    await expect(page.getByTestId("quote-more-toggle")).toHaveAttribute("aria-expanded", "false");
    await page.getByTestId("section-nav-item").filter({ hasText: "상세 계산" }).click();
    await expect(page.getByTestId("quote-more-toggle")).toHaveAttribute("aria-expanded", "true");
    await expect(page.getByTestId("nesting-card")).toBeVisible();
    // 펼친 뒤에는 안쪽 섹션 이름이 목차에 나온다
    await expect(page.getByTestId("section-nav-item").filter({ hasText: "원판·잔재 배치" })).toHaveCount(1);
    const order = (await api<{ orders: { id: string }[] }>(page, "prod.board")).body.data.orders[0];
    await page.goto(`/ax/orders/${order.id}`);
    await expect(page.getByTestId("section-nav")).toBeVisible();
    expect(await page.getByTestId("section-nav-item").count()).toBeGreaterThanOrEqual(3);
  });
});

test.describe("거래처 거래 내역", () => {
  test("견적 요청·주문을 한곳에 · 진행 중/완료/전체 탭 건수 = 목록 · 완료 주문 '같은 품목 다시 요청'(확인 후) · 상세는 돌아가기 링크만", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "customer:0");
    const h = (await api<{ orders: { id: string; status: string }[]; rfqs: { id: string; open: boolean }[] }>(page, "portal.history")).body.data;
    // 거래처 응답에 원가·마진 같은 내부 값이 없다
    expect(JSON.stringify(h)).not.toMatch(/cost|margin|원가|마진/i);
    await page.goto("/portal/history");
    const tab = (name: string) => page.getByRole("tab", { name: new RegExp(`^${name}`) });
    const openN = h.rfqs.filter((r) => r.open).length + h.orders.filter((o) => !["CLOSED", "SHIPPED"].includes(o.status)).length;
    const doneN = h.rfqs.length + h.orders.length - openN;
    await expect(tab("진행 중")).toContainText(String(openN));
    await expect(page.getByTestId("history-list").locator(":scope > li")).toHaveCount(openN);
    await tab("완료").click();
    await expect(page.getByTestId("history-list").locator(":scope > li")).toHaveCount(doneN);
    await tab("전체").click();
    await expect(page.getByTestId("history-list").locator(":scope > li")).toHaveCount(openN + doneN);
    expect(await page.getByTestId("history-rfq").count()).toBeGreaterThanOrEqual(1);
    // 특정 건: 완료 주문은 '완료'에만, 진행 중 주문은 '진행 중'에만
    const closed = h.orders.find((o) => o.status === "CLOSED");
    const running = h.orders.find((o) => !["CLOSED", "SHIPPED"].includes(o.status));
    const rowOf = (id: string) => page.locator(`[data-testid="history-row"][href*="${id}"]`);
    await tab("진행 중").click();
    if (closed) await expect(rowOf(closed.id)).toHaveCount(0);
    if (running) await expect(rowOf(running.id)).toHaveCount(1);
    // 탭은 주소에 남는다 (새로 고침·돌아가기 후에도 같은 탭)
    await tab("완료").click();
    await expect(page).toHaveURL(/\?tab=done/);
    await page.reload();
    await expect(tab("완료")).toHaveAttribute("aria-selected", "true");
    if (closed) await expect(rowOf(closed.id)).toHaveCount(1);
    if (running) await expect(rowOf(running.id)).toHaveCount(0);
    // 완료 주문 → 같은 품목 다시 요청 (확인 창 → 새 견적 요청 화면)
    await page.getByTestId("history-reorder").first().click();
    await expect(page.getByRole("dialog", { name: "같은 품목 다시 요청" })).toBeVisible();
    await page.getByRole("dialog").getByRole("button", { name: "견적 요청 보내기" }).click();
    await page.waitForURL(/\/portal\/rfq\/rfq_/);
    // 상세 화면: 현재 위치는 상단 둘째 줄 · 본문에는 돌아가기 링크만 (같은 경로 두 번 표시 안 함)
    await expect(page.getByTestId("portal-place")).toContainText("견적 요청 상세");
    await expect(page.getByTestId("portal-breadcrumb")).toHaveText(/^\s*거래 내역\s*$/);
    await page.getByTestId("portal-back").click();
    await page.waitForURL(/\/portal\/history$/);
  });
});

test.describe("휴대폰 대시보드 목차 · 카드", () => {
  test("오늘의 업무·생산계획에도 목차 · 견적 판단 대기는 휴대폰에서 카드(사건번호 한 줄)", async ({ browser }) => {
    const m = await phone(browser);
    const p = m.page;
    await loginAs(p, "ceo");
    await p.goto("/ax");
    await expect(p.getByTestId("section-nav")).toBeVisible();
    const items = await p.getByTestId("section-nav-item").allInnerTexts();
    for (const want of ["지금 할 일", "처리할 일", "견적 판단 대기"]) expect(items).toContain(want);
    const cards = p.getByTestId("pending-cards");
    await expect(cards).toBeVisible();
    const badge = cards.locator("li").first().locator(".num").first();
    const lineH = await badge.evaluate((e) => parseFloat(getComputedStyle(e).lineHeight) || e.getBoundingClientRect().height);
    expect((await badge.boundingBox())!.height).toBeLessThanOrEqual(lineH * 1.6);
    await p.getByTestId("section-nav-item").filter({ hasText: "견적 판단 대기" }).click();
    await expect(p.locator('[data-testid="section-nav-item"][aria-current="true"]')).toHaveText("견적 판단 대기");
    await p.goto("/ax/production");
    await expect(p.getByTestId("section-nav")).toBeVisible();
    expect(await p.getByTestId("section-nav-item").allInnerTexts()).toContain("계획 전 주문");
    await m.ctx.close();
  });
});

test.describe("견적 유효기간 남은 날", () => {
  test("AX 목록 '유효 D-n' · 거래처 홈 카드·상세에 같은 남은 날 (서버 한국 날짜 기준)", async ({ page, context, browser }) => {
    await prefs(context);
    await loginAs(page, "office");
    const list = (await api<{ id: string; case_no: string; customer_name: string; valid_left: number | null; ship_passed: boolean }[]>(page, "rfq.list")).body.data;
    const sent = list.find((r) => r.valid_left != null && r.valid_left >= 0 && !r.ship_passed);
    expect(sent, "발송했고 유효기간이 남은 견적").toBeTruthy();
    const label = sent!.valid_left === 0 ? "오늘까지" : `D-${sent!.valid_left}`;
    await page.goto("/ax/quotes");
    await page.getByRole("tab", { name: /회신 대기/ }).click();
    await expect(page.getByRole("row", { name: new RegExp(sent!.case_no) }).getByTestId("quote-valid-left")).toHaveText(`유효 ${label}`);
    const m = await phone(browser);
    const acc = (await (await m.page.request.get("/api/demo/accounts")).json()).accounts as { id: string; role: string; customerName: string | null }[];
    await m.page.request.post("/api/demo/login", { data: { memberId: acc.find((a) => a.role === "customer" && a.customerName === sent!.customer_name)!.id }, headers: { origin: BASE } });
    await m.page.goto("/portal");
    const card = m.page.getByTestId("portal-quote-card").filter({ hasText: sent!.case_no });
    await expect(card.getByTestId("valid-left")).toHaveText(`유효기간 ${label}`);
    await card.click();
    await expect(m.page.getByTestId("valid-left")).toContainText(label);
    await m.ctx.close();
  });
});

test("첫 접속이 오래 걸리면: 첫 응답이 오기 전부터 무엇을 하는 중인지와 경과 시간이 보이고, 빨리 열리면 나오지 않는다", async ({ browser }) => {
  for (const path of ["/ax", "/portal"]) {
    const ctx = await browser.newContext({ ...devices["iPhone 13"] });
    await prefs(ctx);
    const page = await ctx.newPage();
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    // 새로 켜진 서버처럼 '내가 누구인지' 첫 응답을 붙잡아 둔다
    await page.route("**/api/auth/me", async (route) => {
      await gate;
      await route.continue();
    });
    await page.goto(path);
    const note = page.getByTestId("demo-entering");
    await expect(note).toContainText("데모 데이터를 준비하고 있습니다");
    await expect(note).toContainText(/[3-9]초째/, { timeout: 8000 });
    await noHorizontalOverflow(page);
    release();
    await expect(note).toHaveCount(0, { timeout: 30_000 });
    await expect(page.locator("main h1, main h2").first()).toBeVisible();
    await ctx.close();
  }
});
