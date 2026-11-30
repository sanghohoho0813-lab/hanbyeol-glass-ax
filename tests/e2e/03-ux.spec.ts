/**
 * 화면 품질 E2E — PC·Mobile 동기화 · 테마 · 반응형(390px 가로 넘침 0) · 접근성(axe 치명 위반 0) · 투어 · 데모 초기화
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { api, cmd, loginAs, noHorizontalOverflow, prefs } from "./helpers";

test("PC+Mobile: 실제 390px 화면이 같은 주소로 양방향 동기화", async ({ page, context }) => {
  await prefs(context, { deviceView: "dual" });
  await loginAs(page, "ceo");
  await page.goto("/ax");
  await expect(page.getByTestId("dual-view")).toBeVisible();
  const iframe = page.getByTestId("device-frame");
  await expect(iframe).toBeVisible();
  expect(await iframe.evaluate((f: HTMLIFrameElement) => f.getBoundingClientRect().width)).toBeCloseTo(390, -1);
  const frame = page.frameLocator('[data-testid="device-frame"]');
  await expect(frame.getByTestId("bottom-tabs")).toBeVisible();
  // PC에서 이동 → 모바일도 같은 주소
  await page.getByTestId("nav-ax-quotes").click();
  await page.waitForURL(/\/ax\/quotes$/);
  await expect.poll(async () => page.frames().find((f) => f.url().includes("frame=mobile"))?.url() ?? "").toContain("/ax/quotes");
  // 모바일에서 이동 → PC도 같은 주소
  await frame.getByTestId("bottom-tabs").getByRole("link", { name: "생산" }).click();
  await page.waitForURL(/\/ax\/production/);
  // 미리보기 안에서는 기기 전환·데모 바를 다시 만들지 않는다 (재귀 금지)
  await expect(frame.getByTestId("device-frame")).toHaveCount(0);
  await expect(frame.getByTestId("demo-bar")).toHaveCount(0);
});

test("PC+Mobile: 한쪽에서 저장하면 다른 쪽 화면도 갱신 (같은 서버 데이터)", async ({ page, context }) => {
  await prefs(context, { deviceView: "dual" });
  await loginAs(page, "ceo");
  await page.goto("/ax/customers");
  const frame = page.frameLocator('[data-testid="device-frame"]');
  await expect(frame.getByRole("heading", { name: "거래처" })).toBeVisible();
  const name = `동기화 확인 ${Date.now() % 100000}`;
  await page.getByTestId("customer-create").click();
  await page.getByTestId("customer-create-name").fill(name);
  await page.getByTestId("customer-create-ok").click();
  await expect(page.locator("main")).toContainText(name);
  await expect(frame.locator("main")).toContainText(name, { timeout: 20_000 });
});

test("테마 7종 전환 · 새로고침 후 유지", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "ceo");
  await page.goto("/ax");
  await page.getByTestId("prefs-open").click();
  for (const t of ["deep-navy", "navy-gold", "emerald-gold", "forest-sage", "deep-teal", "onyx-gold", "pure-white"]) {
    await page.getByTestId(`theme-${t}`).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", t);
  }
  await page.getByTestId("theme-deep-teal").click();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "deep-teal");
  // 닫힌 뒤 스크롤·포인터 잠금이 남지 않는다
  expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
});

test.describe("모바일 390px", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  for (const [who, paths] of [
    ["ceo", ["/ax", "/ax/quotes", "/ax/production", "/ax/quality", "/ax/optimize", "/ax/profit", "/ax/evidence", "/ax/customers", "/ax/finance", "/ax/settings", "/ax/admin"]],
    ["customer:0", ["/portal", "/portal/request", "/portal/history", "/portal/inquiries", "/portal/account"]],
  ] as const)
    test(`${who}: 가로 넘침 없음 · 하단 메뉴`, async ({ page, context }) => {
      await prefs(context);
      await loginAs(page, who);
      for (const p of paths) {
        await page.goto(p);
        await page.waitForLoadState("networkidle");
        await noHorizontalOverflow(page);
      }
      if (who === "ceo") {
        await page.goto("/ax");
        await page.getByTestId("menu-open").click();
        await expect(page.getByTestId("menu-drawer")).toBeVisible();
        await page.getByTestId("menu-drawer").getByRole("link", { name: "원가·수익성" }).click();
        await page.waitForURL(/\/ax\/profit/);
        await expect(page.getByTestId("menu-drawer")).toHaveCount(0);
        expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
      }
    });
});

test("공개·로그인 화면: 가로 넘침 없음 (390px)", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await prefs(ctx);
  const page = await ctx.newPage();
  for (const p of ["/?public=1", "/login", "/products/tempered", "/products/laminated", "/quote"]) {
    await page.goto(p);
    await page.waitForLoadState("networkidle");
    await noHorizontalOverflow(page);
  }
  await ctx.close();
});

test("접근성: 심각(serious)·치명(critical) 위반 0 (색 대비 포함)", async ({ page, context }) => {
  await prefs(context);
  for (const [who, p] of [
    [null, "/login"],
    [null, "/?public=1"],
    ["ceo", "/ax"],
    ["ceo", "/ax/quotes"],
    ["ceo", "/ax/production"],
    ["ceo", "/ax/evidence"],
    ["customer:0", "/portal"],
    ["customer:0", "/portal/request"],
  ] as const) {
    if (who) await loginAs(page, who);
    await page.goto(p);
    await page.waitForLoadState("networkidle");
    const r = await new AxeBuilder({ page }).analyze();
    const critical = r.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(critical.map((v) => `${p} ${v.id}: ${v.nodes.length}`), p).toEqual([]);
  }
});

test("투어: 안내 단계 이동 · 종료 후 화면 잠금 없음", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "ceo");
  await page.goto("/ax");
  await page.getByTestId("tour-start").click();
  await expect(page.getByTestId("tour-overlay")).toBeVisible();
  for (let i = 0; i < 6; i++) await page.getByTestId("tour-next").click();
  await page.getByTestId("tour-done").click();
  await expect(page.getByTestId("tour-overlay")).toHaveCount(0);
  await page.getByTestId("nav-ax-quotes").click();
  await page.waitForURL(/\/ax\/quotes/);
});

test("데모 초기화: 바꾼 데이터가 처음 상태로 · 로그인 해제", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "ceo");
  const name = `초기화 확인 거래처 ${Date.now() % 10000}`;
  const c = await cmd(page, "customer.create", { name });
  expect(c.status).toBe(200);
  expect(JSON.stringify((await api(page, "customer.list")).body)).toContain(name);
  await page.goto("/ax");
  const before = (await context.cookies()).find((c) => c.name === "hb_session")?.value;
  expect(before).toBeTruthy();
  await page.getByTestId("demo-reset").click();
  await page.getByTestId("demo-reset-confirm").click();
  // 초기화 → 기존 세션 모두 끊김 → 같은 쪽(내부 AX)의 같은 역할로 바로 다시 들어온다 (로그인 화면 없이 · 새 세션)
  await expect.poll(async () => (await context.cookies()).find((c) => c.name === "hb_session")?.value, { timeout: 60_000 }).not.toBe(before);
  await expect(page).toHaveURL(/\/ax$/);
  await expect(page.getByTestId("sidebar")).toBeVisible({ timeout: 30_000 });
  const old = await page.request.get("/api/auth/me", { headers: { cookie: `hb_session=${before}` } });
  expect(((await old.json()) as { me: unknown }).me).toBeNull();
  expect(JSON.stringify((await api(page, "customer.list")).body)).not.toContain(name);
});

test("데모: 로그인 없이 AX 업무 화면 ↔ 거래처 포털 한 번에 전환 (실제 세션·서버 권한)", async ({ page, context }) => {
  await prefs(context);
  await page.goto("/");
  await page.getByTestId("switch-ax").click();
  await page.waitForURL(/\/ax$/);
  await expect(page.getByTestId("sidebar")).toBeVisible();
  await expect(page.getByTestId("switch-ax")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("switch-portal").click();
  await page.waitForURL(/\/portal$/);
  await expect(page.getByTestId("portal-customer")).toBeVisible();
  // 거래처 세션이면 내부 조회는 서버가 막는다
  expect((await api(page, "rfq.list")).status).toBe(403);
  // 마지막에 고른 내부 역할로 돌아간다
  await page.getByTestId("persona-switch").click();
  await page.getByTestId("persona-office").click();
  await page.waitForURL(/\/ax$/);
  await page.getByTestId("switch-portal").click();
  await page.waitForURL(/\/portal$/);
  await page.getByTestId("switch-ax").click();
  await page.waitForURL(/\/ax$/);
  const me = (await (await page.request.get("/api/auth/me")).json()) as { me: { role: string } };
  expect(me.me.role).toBe("office");
});

test("보기 방식: 간편하게 보기 — 핵심만 펼치고 나머지는 '펼쳐보기' · 새로고침·이동해도 유지 · 기본 보기로 돌아가면 그대로", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "ceo");
  await page.goto("/ax");
  await expect(page.getByTestId("sidebar")).toBeVisible();
  // 기본 보기: 처리할 일 6종이 바로 보이고 '전체 현황 보기' 버튼은 없다
  await expect(page.getByTestId("q-toplan")).toBeVisible();
  await expect(page.getByTestId("today-more-toggle")).toHaveCount(0);
  await page.getByTestId("view-simple").first().click();
  await expect(page.locator("html")).toHaveAttribute("data-view", "simple");
  await expect(page.getByTestId("simple-today")).toBeVisible();
  await expect(page.getByTestId("q-toplan")).toHaveCount(0);
  // 경고는 간편 보기에서도 접지 않는다 (데모 데이터에는 납기 지연 위험 주문이 있다)
  await expect(page.getByTestId("simple-risk").filter({ hasText: "납기 지연" })).toBeVisible();
  await page.getByTestId("today-more-toggle").click();
  await expect(page.getByTestId("q-toplan")).toBeVisible();
  // 새로고침 · 다른 화면으로 이동해도 간편 보기 유지
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-view", "simple");
  await expect(page.getByTestId("simple-today")).toBeVisible();
  await page.getByTestId("nav-ax-production").click();
  await expect(page.getByTestId("plan-builder")).toBeVisible();
  await expect(page.getByTestId("prod-more-toggle")).toBeVisible();
  // 접힌 Section은 같은 내용을 펼쳐 보여준다 (품질: 불량 유형 등)
  await page.goto("/ax/quality");
  const folded = page.locator("[data-folded=true]").first();
  await expect(folded).toBeVisible();
  const n = await page.locator("[data-folded=true]").count();
  await folded.getByRole("button").click();
  await expect(page.locator("[data-folded=true]")).toHaveCount(n - 1);
  // 기본 보기로 돌아가면 접힌 묶음이 없다
  await page.getByTestId("view-standard").first().click();
  await expect(page.locator("[data-folded=true]")).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-view", "standard");
});

test("거래처 포털 홈: 판매 품목 3종이 먼저 · 품목을 고르면 그 품목으로 견적 요청서가 열린다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "customer:0");
  await page.goto("/portal");
  const products = page.getByTestId("portal-products");
  await expect(products).toBeVisible();
  for (const slug of ["tempered", "heat-strengthened", "laminated"]) {
    await expect(page.getByTestId(`portal-product-${slug}`)).toBeVisible();
    // 품목 사진: 실제로 불러와지고, 참고 이미지임을 함께 표시 (실제 생산품 사진으로 오인 금지)
    const photo = page.getByTestId(`portal-product-photo-${slug}`);
    await expect(photo).toContainText("참고 이미지");
    const img = photo.locator("img");
    await expect(img).toHaveAttribute("alt", /참고 이미지.*실제 생산품 촬영 아님/);
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
  }
  // 품목이 거래 현황보다 위에
  const pY = (await products.boundingBox())!.y;
  const oY = (await page.getByRole("heading", { name: "내 거래 현황" }).boundingBox())!.y;
  expect(pY).toBeLessThan(oY);
  // 공개 범위만: 원가·단가 문구 없음
  await expect(products).not.toContainText(/원가|단가|마진/);
  await page.getByTestId("portal-request-laminated").click();
  await page.waitForURL(/\/portal\/request\?kind=LAMINATED/);
  await expect(page.locator("select").filter({ hasText: "접합유리" }).first()).toHaveValue("LAMINATED");
});

test("데모 첫 화면은 AX 업무 화면(PC) · 상단 데모 바에서 PC / Mobile / PC+Mobile 전환 · 새로 연 링크는 항상 PC", async ({ page, context }) => {
  await prefs(context);
  await page.goto("/");
  await page.waitForURL(/\/ax$/);
  await expect(page.getByTestId("sidebar")).toBeVisible({ timeout: 30_000 });
  const bar = page.getByTestId("demo-bar");
  await expect(bar.getByTestId("device-switch")).toBeVisible();
  await expect(page.getByTestId("device-switch")).toHaveCount(1);
  // Mobile 보기 → PC 쪽 화면이 가려져도(입력 보존을 위해 숨김만) 데모 바의 전환은 남아 있다
  await bar.getByTestId("device-mobile").click();
  await expect(page.getByTestId("device-frame")).toBeVisible();
  await expect(page.getByTestId("sidebar")).toBeHidden();
  await expect(bar.getByTestId("device-pc")).toBeVisible();
  await bar.getByTestId("device-dual").click();
  await expect(page.getByTestId("dual-view")).toBeVisible();
  await bar.getByTestId("device-pc").click();
  await expect(page.getByTestId("sidebar")).toBeVisible();
  // 새로 연 링크(새 탭)는 예전에 고른 보기와 상관없이 PC 화면부터
  await bar.getByTestId("device-mobile").click();
  const fresh = await context.newPage();
  await fresh.goto("/");
  await fresh.waitForURL(/\/ax$/);
  await expect(fresh.getByTestId("sidebar")).toBeVisible({ timeout: 30_000 });
  await expect(fresh.getByTestId("dual-view")).toHaveCount(0);
  await fresh.close();
  await bar.getByTestId("device-pc").click();
  // 공개 홈은 ?public=1 로 그대로 볼 수 있다
  await page.goto("/?public=1");
  await expect(page).toHaveURL(/public=1/);
  await expect(page.getByRole("link", { name: /거래처 로그인/ }).first()).toBeVisible();
});
