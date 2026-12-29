/**
 * v5.2 강제 검증 Q18~Q23 (Q24 배포 대조는 scripts/verify-deploy.mjs)
 * 두 시험 환경을 구분한다:
 *  - 실제 휴대폰 환경: Playwright 기기 에뮬레이션(iPhone 13 · 390px · 터치 · 모바일 UA) 새 컨텍스트 — 앱이 직접 휴대폰 화면을 그림
 *  - PC에서 띄운 모바일 미리보기: 1440px PC 화면 안의 390px iframe (device-frame)
 */
import { devices, expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { api, BASE, loginAs, noHorizontalOverflow, prefs, type Who } from "./helpers";

const CLOCK_RE = /^\d{4}\.\d{2}\.\d{2} \([월화수목금토일]\) \d{2}:\d{2}:\d{2}$/;
const { defaultBrowserType: _ignore, ...IPHONE } = devices["iPhone 13"];

async function phone(browser: Browser, width?: number) {
  const ctx = await browser.newContext({ ...IPHONE, ...(width ? { viewport: { width, height: 740 }, screen: { width, height: 740 } } : {}), baseURL: BASE, locale: "ko-KR", timezoneId: "Asia/Seoul" });
  await prefs(ctx);
  const page = await ctx.newPage();
  return { ctx, page };
}
const vis = (page: Page, id: string) => page.locator(`[data-testid="${id}"]:visible`);
const texts = async (l: Locator) => (await l.allInnerTexts()).map((t) => t.replace(/\s+\d+\+?$/, "").replace(/\s+/g, " ").trim());

async function settingsIds(page: Page) {
  await vis(page, "prefs-open").first().click();
  const modal = page.getByTestId("prefs-modal");
  await expect(modal).toBeVisible();
  const ids = await modal.locator('[data-testid^="prefs-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!).sort());
  await page.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  return ids;
}

test.describe("Q18 PC·휴대폰 기능 접근 동등성", () => {
  for (const who of ["ceo", "production"] as Who[]) {
    test(`내부 ${who}: 같은 메뉴(순서·권한) · 같은 화면 설정 · 같은 도구`, async ({ page, context, browser }) => {
      await prefs(context);
      await loginAs(page, who);
      await page.goto("/ax");
      await expect(page.getByTestId("sidebar")).toBeVisible();
      const pcMenu = await texts(page.getByTestId("sidebar").locator("nav a"));
      const pcGroups = await texts(page.getByTestId("sidebar").locator("nav > div > p"));
      const pcSettings = await settingsIds(page);

      const m = await phone(browser);
      await loginAs(m.page, who);
      await m.page.goto("/ax");
      await expect(m.page.getByTestId("bottom-tabs")).toBeVisible();
      await expect(m.page.getByTestId("sidebar")).toBeHidden();
      await m.page.getByTestId("menu-open").click();
      const drawer = m.page.getByTestId("menu-drawer");
      await expect(drawer.getByTestId("drawer-nav").locator("a").last()).toBeAttached();
      expect(await texts(drawer.getByTestId("drawer-nav").locator("a"))).toEqual(pcMenu);
      expect(await texts(drawer.getByTestId("drawer-nav").locator("div > p"))).toEqual(pcGroups);
      await m.page.keyboard.press("Escape");
      expect(await settingsIds(m.page)).toEqual(pcSettings);
      // PC 상단에 있는 기능이 휴대폰에서도 열린다 (고객 화면 미리보기는 대표·사무실)
      if (who === "ceo") {
        await expect(page.getByTestId("preview-open")).toBeVisible();
        await m.page.getByTestId("menu-open").click();
        await m.page.getByTestId("drawer-preview").click();
        await expect(m.page.getByRole("dialog", { name: "어느 거래처의 화면을 볼까요?" })).toBeVisible();
        await expect(m.page.getByTestId("preview-customer").first()).toBeVisible();
      } else {
        expect(pcSettings).not.toContain("prefs-preview");
      }
      // 데모 바의 투어·설명·시연 코스(PC) = 휴대폰 화면 설정
      for (const id of ["prefs-tour", "prefs-present", "prefs-course", "prefs-device"]) expect(pcSettings).toContain(id);
      await m.ctx.close();
    });
  }

  test("거래처: PC 상단 메뉴 = 휴대폰 왼쪽 전체 메뉴 (같은 순서) · 같은 화면 설정", async ({ page, context, browser }) => {
    await prefs(context);
    await loginAs(page, "customer:0");
    await page.goto("/portal");
    const pcNav = page.getByRole("navigation", { name: "포털 메뉴" });
    await expect(pcNav.getByRole("link", { name: "내 정보" })).toBeVisible();
    const pcMenu = await texts(pcNav.locator("a"));
    expect(pcMenu).toEqual(["홈", "견적 요청", "거래 내역", "문의", "내 정보"]);
    const pcSettings = await settingsIds(page);
    expect(pcSettings).not.toContain("prefs-preview");
    // PC 데모 바에 있는 투어·설명·시연 코스(거래처에게도 보임) = 화면 설정
    for (const id of ["tour-start", "present-start", "course-start"]) await expect(page.getByTestId(id)).toBeVisible();
    for (const id of ["prefs-tour", "prefs-present", "prefs-course"]) expect(pcSettings).toContain(id);

    const m = await phone(browser);
    await loginAs(m.page, "customer:0");
    await m.page.goto("/portal");
    await m.page.getByTestId("menu-open-bottom").click();
    await expect(m.page.getByTestId("drawer-nav").getByRole("link", { name: "내 정보" })).toBeVisible();
    expect(await texts(m.page.getByTestId("drawer-nav").locator("a"))).toEqual(pcMenu);
    await m.page.keyboard.press("Escape");
    expect(await settingsIds(m.page)).toEqual(pcSettings);
    await m.ctx.close();
  });

  test("휴대폰에서 화면 설정으로 시연 코스·투어 실제 실행", async ({ browser }) => {
    const m = await phone(browser);
    await loginAs(m.page, "ceo");
    await m.page.goto("/ax");
    await vis(m.page, "prefs-open").first().click();
    await m.page.getByTestId("prefs-tour").click();
    await expect(m.page.getByTestId("tour-overlay")).toBeVisible();
    // 첫 단계(메뉴)는 휴대폰에서 ☰ 자리를 강조한다 (강조 없이 덮개만 뜨는 것이 아님)
    await expect(m.page.getByTestId("tour-hole")).toBeVisible({ timeout: 6000 });
    await m.page.keyboard.press("Escape");
    await expect(m.page.getByTestId("tour-overlay")).toHaveCount(0);
    await vis(m.page, "prefs-open").first().click();
    await m.page.getByTestId("prefs-course").click();
    await expect(m.page.getByTestId("course-card")).toBeVisible();
    await m.ctx.close();
  });
});

test.describe("Q19 모든 기기 보기 전환 및 복귀", () => {
  test("PC: 기기 맞춤 → 모바일 → (새로고침) → PC → PC+모바일 → 기기 맞춤 · 어느 보기에서도 전환 버튼이 남는다", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "ceo");
    await page.goto("/ax");
    const bar = page.getByTestId("demo-bar");
    await expect(bar.getByTestId("device-auto")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await bar.getByTestId("device-mobile").click();
    await expect(page.getByTestId("device-frame")).toBeVisible();
    await expect(page.getByTestId("sidebar")).toBeHidden();
    await page.reload();
    await expect(page.getByTestId("device-frame")).toBeVisible();
    await expect(bar.getByTestId("device-mobile")).toHaveAttribute("aria-pressed", "true");
    // 모바일 미리보기(iframe) 안의 화면 설정에서 PC로 복귀 → 바깥 화면이 바뀐다
    const frame = page.frameLocator('[data-testid="device-frame"]');
    await frame.getByTestId("prefs-open").first().click();
    await frame.getByTestId("prefs-device-pc").click();
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(page.getByTestId("device-frame")).toHaveCount(0);
    await bar.getByTestId("device-dual").click();
    await expect(page.getByTestId("dual-view")).toBeVisible();
    await bar.getByTestId("device-auto").click();
    await expect(page.getByTestId("dual-view")).toHaveCount(0);
    await expect(page.getByTestId("sidebar")).toBeVisible();
  });

  test("실제 휴대폰: 기기 맞춤(모바일) → PC 미리보기 → (새로고침) → PC+모바일 탭 → 모바일 → 기기 맞춤", async ({ browser }) => {
    const m = await phone(browser);
    const p = m.page;
    await loginAs(p, "ceo");
    await p.goto("/ax");
    await expect(p.getByTestId("bottom-tabs")).toBeVisible();
    await vis(p, "prefs-open").first().click();
    await expect(p.getByTestId("prefs-device-auto")).toHaveAttribute("aria-checked", "true");
    await p.getByTestId("prefs-device-pc").click();
    // PC 화면이 1280px로 열리고 축소되어 보인다 · 도구 막대에 복귀 버튼
    await expect(p.getByTestId("pc-preview")).toBeVisible();
    const pcFrame = p.frameLocator('[data-testid="pc-frame"]');
    await expect(pcFrame.getByTestId("sidebar")).toBeVisible({ timeout: 30_000 });
    expect(await p.getByTestId("pc-frame").evaluate((f: HTMLIFrameElement) => f.offsetWidth)).toBe(1280);
    await expect(p.getByTestId("stage-device-switch")).toBeVisible();
    await noHorizontalOverflow(p);
    await p.reload();
    await expect(p.getByTestId("pc-preview")).toBeVisible();
    // PC 미리보기 안에서 메뉴 이동 → 바깥 주소도 따라감
    await pcFrame.getByTestId("nav-ax-quotes").click();
    await p.waitForURL(/\/ax\/quotes$/);
    await p.getByTestId("stage-device-dual").click();
    await expect(p.getByTestId("dual-tabs-view")).toBeVisible();
    await p.getByTestId("dual-tab-mobile").click();
    await expect(p.getByTestId("bottom-tabs")).toBeVisible();
    await p.getByTestId("dual-tab-pc").click();
    await expect(p.getByTestId("pc-frame")).toBeVisible();
    await p.getByTestId("stage-device-mobile").click();
    await expect(p.getByTestId("stage-toolbar")).toHaveCount(0);
    await expect(p.getByTestId("bottom-tabs")).toBeVisible();
    await vis(p, "prefs-open").first().click();
    await p.getByTestId("prefs-device-auto").click();
    await expect(p.getByTestId("bottom-tabs")).toBeVisible();
    await expect(p).toHaveURL(/\/ax\/quotes$/);
    await m.ctx.close();
  });

  test("실제 휴대폰: PC 미리보기 안의 화면 설정에서도 모바일로 복귀", async ({ browser }) => {
    const m = await phone(browser);
    await loginAs(m.page, "office");
    await m.page.goto("/ax");
    await vis(m.page, "prefs-open").first().click();
    await m.page.getByTestId("prefs-device-pc").click();
    const pcFrame = m.page.frameLocator('[data-testid="pc-frame"]');
    await expect(pcFrame.getByTestId("sidebar")).toBeVisible({ timeout: 30_000 });
    await pcFrame.getByTestId("prefs-open").first().click();
    await pcFrame.getByTestId("prefs-device-auto").click();
    await expect(m.page.getByTestId("pc-preview")).toHaveCount(0);
    await expect(m.page.getByTestId("bottom-tabs")).toBeVisible();
    await m.ctx.close();
  });

  test("기기 보기를 바꿨다가 돌아와도 입력 중인 내용·주소 유지 (PC · 실제 휴대폰 430px · 설정 순서: 테마 → 간편 → 기기)", async ({ page, context, browser }) => {
    await prefs(context);
    await loginAs(page, "ceo");
    await page.goto("/ax/quotes/new");
    await page.getByTestId("rfq-w-0").fill("1234");
    const bar = page.getByTestId("demo-bar");
    await bar.getByTestId("device-mobile").click();
    await expect(page.getByTestId("device-frame")).toBeVisible();
    await bar.getByTestId("device-dual").click();
    await expect(page.getByTestId("rfq-w-0")).toHaveValue("1234");
    await bar.getByTestId("device-auto").click();
    await expect(page.getByTestId("rfq-w-0")).toHaveValue("1234");
    await expect(page).toHaveURL(/\/ax\/quotes\/new$/);

    const m = await phone(browser, 430);
    const p = m.page;
    await loginAs(p, "customer:0");
    await p.goto("/portal/request");
    await p.getByTestId("rfq-w-0").fill("987");
    await vis(p, "prefs-open").first().click();
    const before = await p.locator("html").getAttribute("data-theme");
    await p.getByTestId("prefs-modal").locator('[data-testid^="theme-"]:not([aria-pressed="true"])').first().click();
    await expect.poll(() => p.locator("html").getAttribute("data-theme")).not.toBe(before);
    await p.getByTestId("prefs-modal").getByTestId("view-simple").click();
    await expect(p.locator("html")).toHaveAttribute("data-view", "simple");
    await p.keyboard.press("Escape");
    // 거래처(데모)도 기기 보기를 바꿀 수 있다 → PC 미리보기 → 실제 기기에 맞게 복귀
    await vis(p, "prefs-open").first().click();
    await p.getByTestId("prefs-device-pc").click();
    await expect(p.getByTestId("pc-preview")).toBeVisible();
    await p.getByTestId("stage-device-auto").click();
    await expect(p.getByTestId("rfq-w-0")).toHaveValue("987");
    await expect(p).toHaveURL(/\/portal\/request/);
    await expect(p.locator("html")).toHaveAttribute("data-view", "simple");
    await m.ctx.close();
  });

  test("태블릿 768px → 1024px 회전·폭 변경에도 전환 제어가 남는다", async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 768, height: 1024 }, isMobile: true, hasTouch: true, baseURL: BASE, locale: "ko-KR", timezoneId: "Asia/Seoul" });
    await prefs(ctx);
    const p = await ctx.newPage();
    await loginAs(p, "ceo");
    await p.goto("/ax");
    await vis(p, "prefs-open").first().click();
    await p.getByTestId("prefs-device-pc").click();
    await expect(p.getByTestId("pc-preview")).toBeVisible();
    await expect(p.getByTestId("stage-device-switch")).toBeVisible();
    // 가로로 돌리면(1024px) PC 화면을 그대로 그린다 — 데모 바의 전환 버튼이 남는다
    await p.setViewportSize({ width: 1024, height: 768 });
    await expect(p.getByTestId("pc-preview")).toHaveCount(0);
    await expect(p.getByTestId("sidebar")).toBeVisible();
    await expect(p.getByTestId("demo-bar").getByTestId("device-pc")).toHaveAttribute("aria-pressed", "true");
    await p.getByTestId("demo-bar").getByTestId("device-mobile").click();
    await expect(p.getByTestId("device-frame")).toBeVisible();
    // 다시 세로(768px) — 모바일 선택은 이 폭에서 그대로 그린 화면
    await p.setViewportSize({ width: 768, height: 1024 });
    await expect(p.getByTestId("device-frame")).toHaveCount(0);
    await expect(p.getByTestId("bottom-tabs")).toBeVisible();
    await ctx.close();
  });

  test("미리보기 iframe 안에서 시작한 투어는 바깥 업무 화면에서 강조 · 다른 창의 메시지는 무시", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "ceo");
    await page.goto("/ax");
    // 내 iframe이 아닌 창(자기 자신)이 보낸 기기 전환 요청은 무시
    await page.evaluate(() => window.postMessage({ type: "hb:device", view: "mobile" }, window.location.origin));
    await page.waitForTimeout(500);
    await expect(page.getByTestId("device-frame")).toHaveCount(0);
    await expect(page.getByTestId("demo-bar").getByTestId("device-auto")).toHaveAttribute("aria-pressed", "true");
    // 모바일 미리보기 안 화면 설정 → 투어: 바깥이 업무 화면으로 돌아와 강조한다
    await page.getByTestId("demo-bar").getByTestId("device-mobile").click();
    const frame = page.frameLocator('[data-testid="device-frame"]');
    await frame.getByTestId("prefs-open").first().click();
    await frame.getByTestId("prefs-tour").click();
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(page.getByTestId("tour-overlay")).toBeVisible();
    await expect(page.getByTestId("tour-hole")).toBeVisible({ timeout: 6000 });
  });

  test("포털 미리보기(대표) 화면 설정의 '고객 화면 미리보기'는 거래처 고르기로 이어진다", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "ceo");
    const opts = await api<{ customers: { id: string }[] }>(page, "form.options");
    await page.goto(`/portal?as=${opts.body.data.customers[0].id}`);
    await expect(page.getByTestId("preview-banner")).toBeVisible();
    await vis(page, "prefs-open").first().click();
    await page.getByTestId("prefs-preview").click();
    await page.waitForURL(/\/ax\/customers$/);
  });

  test("미리보기 주소(?frame=mobile)를 새 창으로 열어도 갇히지 않는다", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "ceo");
    await page.goto("/ax?frame=mobile");
    await expect(page).toHaveURL(/\/ax$/);
    await expect(page.getByTestId("demo-bar")).toBeVisible();
    await expect(page.getByTestId("demo-bar").getByTestId("device-switch")).toBeVisible();
    await expect(page.getByTestId("sidebar")).toBeVisible();
  });
});

test.describe("Q20 상단 날짜·요일·실시간 시계", () => {
  async function clockOk(page: Page, headerMaxY: number) {
    const c = vis(page, "live-clock").first();
    await expect(c).toBeVisible();
    // 화면에 보이는 숫자 (화면 읽기용 문장은 따로 숨김)
    const text = `${await c.getByTestId("live-clock-date").innerText()} ${await c.getByTestId("live-clock-time").innerText()}`.replace(/\s+/g, " ").trim();
    expect(text).toMatch(CLOCK_RE);
    expect(await c.locator(".sr-only").innerText()).toMatch(/^현재 한국 시간 \d{4}년/);
    const box = (await c.boundingBox())!;
    expect(box.y).toBeLessThan(headerMaxY);
    const vw = page.viewportSize()!.width;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(vw + 0.5);
    // 잘리지 않음: 시계가 담긴 줄 안에 다 들어가고, 그 줄이 넘치지 않음
    const fits = await c.evaluate((el) => {
      const row = el.parentElement!;
      const a = el.getBoundingClientRect();
      const b = row.getBoundingClientRect();
      return a.left >= b.left - 0.5 && a.right <= b.right + 0.5 && row.scrollWidth <= row.clientWidth + 1;
    });
    expect(fits).toBe(true);
    const t1 = await c.getByTestId("live-clock-time").innerText();
    await expect.poll(async () => c.getByTestId("live-clock-time").innerText(), { timeout: 3000 }).not.toBe(t1);
  }
  test("PC: 내부 AX · 거래처 포털 상단", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "ceo");
    await page.goto("/ax");
    await clockOk(page, 140);
    await loginAs(page, "customer:0");
    await page.goto("/portal");
    await clockOk(page, 160);
  });
  for (const w of [360, 390, 430]) {
    test(`실제 휴대폰 ${w}px: 메뉴를 열지 않아도 상단에 보인다 (AX · 포털)`, async ({ browser }) => {
      const m = await phone(browser, w);
      await loginAs(m.page, "production");
      await m.page.goto("/ax/production");
      await expect(m.page.getByTestId("menu-drawer")).toHaveCount(0);
      await clockOk(m.page, 200);
      await loginAs(m.page, "customer:0");
      await m.page.goto("/portal/history");
      await clockOk(m.page, 200);
      await m.ctx.close();
    });
  }
});

test.describe("Q21 왼쪽 전체 메뉴 통일", () => {
  test("휴대폰 AX: ☰ 과 하단 '전체'가 같은 왼쪽 서랍 · 현재 위치 · 마지막 항목까지 스크롤 · 닫기", async ({ browser }) => {
    const m = await phone(browser);
    const p = m.page;
    await loginAs(p, "ceo");
    await p.goto("/ax/quotes");
    const open = async (id: string) => {
      await p.getByTestId(id).click();
      const d = p.getByTestId("menu-drawer");
      await expect(d).toBeVisible();
      const panel = d.locator('[role="dialog"]');
      await expect(panel).toHaveAttribute("data-side", "left");
      // 왼쪽에서 들어오는 애니메이션 (오른쪽·아래에서 올라오지 않음)
      expect(await panel.evaluate((e) => getComputedStyle(e).animationName)).toBe("hb-drawer-left");
      // 열림 애니메이션이 끝난 뒤의 위치 (왼쪽 끝에 붙어 있어야 함)
      await expect.poll(async () => (await panel.boundingBox())!.x, { timeout: 3000 }).toBeLessThanOrEqual(1);
      const b = (await panel.boundingBox())!;
      expect(b.x).toBeLessThanOrEqual(1);
      expect(b.y).toBeLessThanOrEqual(1);
      expect(b.height).toBeGreaterThan(p.viewportSize()!.height - 2);
      expect(b.width).toBeLessThanOrEqual(Math.min(p.viewportSize()!.width * 0.88, 340) + 1);
      await expect(d.getByTestId("drawer-place")).toContainText("견적·수주");
      await expect(d.getByTestId("drawer-nav").locator('a[aria-current="page"]')).toHaveText(/견적·수주/);
      return { d, items: await texts(d.getByTestId("drawer-nav").locator("a")) };
    };
    const a = await open("menu-open");
    const last = a.d.getByTestId("drawer-nav").locator("a").last();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await p.keyboard.press("Escape");
    await expect(p.getByTestId("menu-drawer")).toHaveCount(0);
    const b = await open("menu-open-bottom");
    expect(b.items).toEqual(a.items);
    await p.getByTestId("drawer-backdrop").click({ position: { x: p.viewportSize()!.width - 10, y: 300 } });
    await expect(p.getByTestId("menu-drawer")).toHaveCount(0);
    // 메뉴로 이동하면 서랍이 닫힌다
    await p.getByTestId("menu-open").click();
    await p.getByTestId("drawer-nav").getByRole("link", { name: /생산계획/ }).click();
    await p.waitForURL(/\/ax\/production$/);
    await expect(p.getByTestId("menu-drawer")).toHaveCount(0);
    await m.ctx.close();
  });

  test("휴대폰 포털·공개 화면: ☰ 과 '전체'가 같은 왼쪽 메뉴", async ({ browser }) => {
    const m = await phone(browser);
    const p = m.page;
    await loginAs(p, "customer:0");
    await p.goto("/portal");
    await p.getByTestId("menu-open").click();
    const first = await texts(p.getByTestId("drawer-nav").locator("a"));
    await p.keyboard.press("Escape");
    await p.getByTestId("menu-open-bottom").click();
    expect(await texts(p.getByTestId("drawer-nav").locator("a"))).toEqual(first);
    await expect(p.getByTestId("menu-drawer").locator('[role="dialog"]')).toHaveAttribute("data-side", "left");
    await p.getByTestId("drawer-nav").getByRole("link", { name: "내 정보" }).click();
    await p.waitForURL(/\/portal\/account$/);
    await p.goto("/?public=1");
    await p.getByTestId("public-menu-open").click();
    await expect(p.getByTestId("public-menu").getByRole("link", { name: "견적 요청 안내" })).toBeVisible();
    await m.ctx.close();
  });
});

test.describe("Q22 화면 설정 동등성 · 보기 색상", () => {
  test("기본 보기 블루 · 간편하게 보기 민트 (색 + 테두리 + 선택 표시) — PC와 휴대폰 같음", async ({ page, context, browser }) => {
    await prefs(context);
    await loginAs(page, "ceo");
    const check = async (p: Page) => {
      const t = vis(p, "view-toggle").first();
      const std = t.getByTestId("view-standard");
      const simple = t.getByTestId("view-simple");
      const css = (l: Locator, k: "backgroundColor" | "color") => l.evaluate((e, key) => getComputedStyle(e)[key as "color"], k);
      await std.click();
      await expect(std).toHaveAttribute("aria-checked", "true");
      // 색 전환 애니메이션이 끝난 뒤 값
      await expect.poll(() => css(std, "backgroundColor")).toBe("rgb(234, 241, 255)");
      await expect.poll(() => css(std, "color")).toBe("rgb(49, 91, 157)");
      expect(await std.evaluate((e) => getComputedStyle(e).boxShadow)).not.toBe("none");
      await simple.click();
      await expect(simple).toHaveAttribute("aria-checked", "true");
      await expect(std).toHaveAttribute("aria-checked", "false");
      await expect.poll(() => css(simple, "backgroundColor")).toBe("rgb(229, 245, 239)");
      await expect.poll(() => css(simple, "color")).toBe("rgb(23, 101, 79)");
      await std.click();
    };
    await page.goto("/ax");
    await check(page);
    const m = await phone(browser);
    await loginAs(m.page, "ceo");
    await m.page.goto("/ax");
    await m.page.getByTestId("menu-open").click();
    await check(m.page);
    await m.ctx.close();
  });
});

test.describe("Q23 휴대폰 화면 잘림·터치 크기", () => {
  for (const w of [360, 390, 430]) {
    test(`${w}px: 가로 넘침 0 · 상단·하단·서랍 조작 44px 이상`, async ({ browser }) => {
      const m = await phone(browser, w);
      const p = m.page;
      await loginAs(p, "ceo");
      for (const path of ["/ax", "/ax/quotes", "/ax/production", "/ax/customers"]) {
        await p.goto(path);
        await expect(p.getByTestId("bottom-tabs")).toBeVisible();
        await noHorizontalOverflow(p);
        for (const id of ["menu-open", "search-open", "notify-open", "prefs-open", "menu-open-bottom"]) {
          const b = (await vis(p, id).first().boundingBox())!;
          expect(b.height, `${path} ${id} 높이`).toBeGreaterThanOrEqual(44);
          expect(b.width, `${path} ${id} 폭`).toBeGreaterThanOrEqual(44);
        }
        const sub = p.getByTestId("header-sub");
        expect(await sub.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
      }
      await p.getByTestId("menu-open").click();
      for (const h of await p.getByTestId("drawer-nav").locator("a").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44);
      expect((await p.getByTestId("drawer-close").boundingBox())!.height).toBeGreaterThanOrEqual(44);
      for (const h of await p.getByTestId("menu-drawer").getByTestId("view-toggle").locator("button").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height))) expect(h).toBeGreaterThanOrEqual(44);
      await p.keyboard.press("Escape");
      // 기기 보기 도구 막대(PC 미리보기)의 버튼·설정 창 닫기도 44px
      await vis(p, "prefs-open").first().click();
      expect((await p.getByTestId("prefs-modal").getByTestId("overlay-close").boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await p.getByTestId("prefs-device-dual").click();
      for (const id of ["dual-tab-pc", "dual-tab-mobile", "stage-device-auto", "stage-device-pc", "pc-zoom-fit"]) {
        const b = (await vis(p, id).first().boundingBox())!;
        expect(b.height, `${id} 높이`).toBeGreaterThanOrEqual(44);
      }
      // 축소된 PC 미리보기 대신 바깥 막대에도 시계
      await expect(p.getByTestId("stage-toolbar").getByTestId("live-clock")).toBeVisible();
      await p.getByTestId("stage-device-auto").click();
      await loginAs(p, "customer:0");
      for (const path of ["/portal", "/portal/history", "/portal/request"]) {
        await p.goto(path);
        await expect(p.getByTestId("portal-bottom-tabs")).toBeVisible();
        await noHorizontalOverflow(p);
        for (const id of ["menu-open", "search-open", "notify-open", "prefs-open", "menu-open-bottom"]) {
          const b = (await vis(p, id).first().boundingBox())!;
          expect(b.height, `${path} ${id} 높이`).toBeGreaterThanOrEqual(44);
          expect(b.width, `${path} ${id} 폭`).toBeGreaterThanOrEqual(44);
        }
        // 로그아웃은 휴대폰에서 전체 메뉴(왼쪽 서랍) 맨 아래 — 같은 기능에 항상 닿을 수 있어야 한다 (DECISIONS D-42)
        await p.getByTestId("menu-open").click();
        await p.getByTestId("drawer-logout").scrollIntoViewIfNeeded();
        expect((await p.getByTestId("drawer-logout").boundingBox())!.height, `${path} 로그아웃 높이`).toBeGreaterThanOrEqual(44);
        await p.keyboard.press("Escape");
        await expect(p.getByTestId("menu-drawer")).toHaveCount(0);
        expect(await p.getByTestId("header-sub").evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
      }
      await p.goto("/?public=1");
      await noHorizontalOverflow(p);
      await m.ctx.close();
    });
  }
});
