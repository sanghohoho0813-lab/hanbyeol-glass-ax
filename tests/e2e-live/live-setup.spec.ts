/** 운영 배포: 빈 DB → 최초 설정(설정 코드 필수) → 대표 로그인 → 데모 기능 없음 → 직원 계정 발급 → 첫 견적 요청 계산 */
import { expect, test } from "@playwright/test";

const BASE = `http://localhost:${process.env.E2E_LIVE_PORT ?? 3200}`;
test.describe.configure({ mode: "serial" });
/** 첫 시험에서 만든 직원 계정의 임시 비밀번호 — 다음 시험(보기 저장)이 이어 쓴다 */
let officeTempPw = "";

test("빈 운영 DB 최초 설정 → 운영 데이터로 첫 견적", async ({ page, context }) => {
  await context.addInitScript(() => localStorage.setItem("hb.prefs.v1", JSON.stringify({ deviceView: "pc", tourDone: true })));
  // 운영 배포에는 데모 API가 없다
  expect((await page.request.get("/api/demo/accounts")).status()).toBe(404);
  expect((await page.request.post("/api/demo/reset", { headers: { origin: BASE } })).status()).toBe(404);
  // 운영: 로그인 없이 AX 주소로 오면 데모 자동 입장 없이 로그인(빈 DB면 최초 설정) 화면으로
  await page.goto("/ax");
  await page.waitForURL(/\/(login|setup)/);
  // 설정 코드 없이는 거부
  const bad = await page.request.post("/api/setup", { data: { companyName: "㈜테스트", ceoName: "대표", email: "ceo@test.local", password: "Passw0rd!x" }, headers: { origin: BASE } });
  expect(bad.status()).toBe(403);

  await page.goto("/login");
  await page.waitForURL(/\/setup/);
  await page.getByLabel("대표 이름").fill("운영 대표");
  await page.getByLabel("대표 이메일 (로그인 아이디)").fill("ceo@live.test");
  await page.locator("#s-pw").fill("LivePass123");
  await page.locator("#s-pw2").fill("LivePass123");
  await page.getByLabel("설정 코드").fill("e2e-setup-code-123");
  await page.getByRole("button", { name: "회사 만들고 시작" }).click();
  await page.waitForURL(/\/ax\/settings\?welcome=1/);
  await expect(page.getByText("최초 설정이 끝났습니다")).toBeVisible();
  // 운영 데이터 표시 · 데모 바 없음
  await expect(page.getByText("운영 데이터")).toBeVisible();
  await expect(page.getByTestId("demo-bar")).toHaveCount(0);
  // 시연 기능 제한 (v5.0): 시연 코스 API 없음 · 설명(프레젠테이션)은 이벤트가 와도 열리지 않음 · 대표는 PC+Mobile 미리보기 가능
  expect((await page.request.post("/api/demo/course", { data: { step: "request", ctx: {} }, headers: { origin: BASE } })).status()).toBe(404);
  await page.evaluate(() => window.dispatchEvent(new Event("hb:present")));
  await page.waitForTimeout(500);
  await expect(page.getByTestId("present-overlay")).toHaveCount(0);
  await expect(page.getByTestId("course-start")).toHaveCount(0);
  await expect(page.getByTestId("device-dual")).toBeVisible();
  // v5.2: 운영에서도 상단 시계(실제 시각 · DEMO 고정 문자 없음) · 기기 보기를 바꾼 뒤 데모 바 없이도 도구 막대로 복귀
  const clock = page.locator('[data-testid="live-clock"]:visible').first();
  await expect(clock).toBeVisible();
  expect(`${await clock.getByTestId("live-clock-date").innerText()} ${await clock.getByTestId("live-clock-time").innerText()}`.replace(/\s+/g, " ").trim()).toMatch(/^\d{4}\.\d{2}\.\d{2} \([월화수목금토일]\) \d{2}:\d{2}:\d{2}$/);
  await page.getByTestId("device-mobile").click();
  await expect(page.getByTestId("device-frame")).toBeVisible();
  await expect(page.getByTestId("stage-toolbar")).toBeVisible();
  await page.getByTestId("stage-device-dual").click();
  await expect(page.getByTestId("dual-view")).toBeVisible();
  await page.getByTestId("stage-device-auto").click();
  await expect(page.getByTestId("device-frame")).toHaveCount(0);
  await expect(page.getByTestId("sidebar")).toBeVisible();
  // 운영 · 휴대폰 폭(데모 바 없음): 상단 둘째 줄 시계 · 화면 설정에서 PC 미리보기 → 도구 막대로 복귀
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByTestId("header-sub").getByTestId("live-clock")).toBeVisible();
  await page.locator('[data-testid="prefs-open"]:visible').first().click();
  await page.getByTestId("prefs-device-pc").click();
  await expect(page.getByTestId("pc-preview")).toBeVisible();
  await expect(page.getByTestId("stage-device-switch")).toBeVisible();
  await page.getByTestId("stage-device-auto").click();
  await expect(page.getByTestId("pc-preview")).toHaveCount(0);
  await expect(page.getByTestId("bottom-tabs")).toBeVisible();
  await page.getByTestId("menu-open-bottom").click();
  await expect(page.getByTestId("menu-drawer").locator('[role="dialog"]')).toHaveAttribute("data-side", "left");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1440, height: 900 });

  // 두 번째 최초 설정은 거부
  const again = await page.request.post("/api/setup", { data: { companyName: "x", ceoName: "x", email: "x@x.x", password: "Passw0rd1", setupCode: "e2e-setup-code-123" }, headers: { origin: BASE } });
  expect(again.status()).toBeGreaterThanOrEqual(400);

  // 거래처 등록 → 사무실 계정 발급 (임시 비밀번호 1회 표시)
  const cmd = (name: string, args: unknown) => page.request.post("/api/commands", { data: { name, args }, headers: { origin: BASE, "Idempotency-Key": `live-${name}-${Date.now()}` } });
  const cu = await cmd("customer.create", { name: "실제 첫 거래처" });
  expect(cu.status()).toBe(200);
  const customerId = (await cu.json()).result.customerId as string;
  await page.goto("/ax/admin");
  await page.getByTestId("member-create").click();
  await page.getByTestId("member-email").fill("office@live.test");
  await page.getByTestId("member-name").fill("사무실 담당");
  await page.getByTestId("member-create-ok").click();
  await expect(page.getByTestId("temp-password")).toBeVisible();
  officeTempPw = (await page.getByTestId("temp-password").innerText()).trim();
  // 한 번만 보여 주는 창: 바깥을 누르거나 Esc를 눌러도 닫히지 않는다
  await page.keyboard.press("Escape");
  await page.getByTestId("modal-backdrop").click({ position: { x: 5, y: 5 } });
  await expect(page.getByTestId("temp-password")).toBeVisible();

  // 운영 첫 견적: 직원 대리 입력 → 자동 계산 → 증거 분류 LIVE
  const r = await cmd("rfq.submit", { customerId, channel: "PHONE", clientKey: `live-first-${Date.now()}`, lines: [{ kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 900, heightMm: 1800, qty: 3, edge: "FLAT_POLISH" }] });
  expect(r.status()).toBe(200);
  const rfqId = (await r.json()).result.rfqId as string;
  const d = await page.request.post("/api/query", { data: { name: "rfq.detail", args: { rfqId } }, headers: { origin: BASE } });
  const body = await d.json();
  expect(body.data.costing.verdict).toBeTruthy();
  expect(body.data.rfq.data_class).toBe("LIVE");
  const ev = await (await page.request.post("/api/query", { data: { name: "evidence.overview", args: {} }, headers: { origin: BASE } })).json();
  expect(ev.data.sampleClass).toBe("LIVE");
  expect(ev.data.readiness.find((x: { key: string }) => x.key === "LIVE_DATA").ok).toBe(true);
  // 제조조건은 아직 가설 → 준비 상태 미충족으로 정직하게 표시
  expect(ev.data.readiness.find((x: { key: string }) => x.key === "CONFIG").ok).toBe(false);
});

test("간편하게 보기는 계정에 저장된다 — 로그아웃·다른 기기에서도 유지, 다른 사용자에게는 영향 없음 (B-04)", async ({ browser }) => {
  expect(officeTempPw, "앞 시험에서 직원 계정을 만들어야 한다").toBeTruthy();
  const view = (p: import("@playwright/test").Page) => p.locator("html").getAttribute("data-view");
  const login = async (p: import("@playwright/test").Page, id: string, pw: string) => {
    await p.goto("/login");
    await p.getByTestId("login-email").fill(id);
    await p.locator("#pw").fill(pw);
    await p.getByTestId("login-submit").click();
    await p.waitForURL(/\/ax/);
  };
  const newDevice = async (viewport = { width: 1440, height: 900 }) => {
    const c = await browser.newContext({ viewport, locale: "ko-KR", timezoneId: "Asia/Seoul", baseURL: BASE });
    await c.addInitScript(() => localStorage.setItem("hb.prefs.v1", localStorage.getItem("hb.prefs.v1") ?? JSON.stringify({ tourDone: true })));
    return c.newPage();
  };

  // 기기 1(PC): 임시 비밀번호로 로그인 → 비밀번호 변경 강제 → 간편하게 보기 선택
  const a = await newDevice();
  await login(a, "office@live.test", officeTempPw);
  await a.locator("#pw-cur").fill(officeTempPw);
  await a.locator("#pw-new").fill("OfficePass9");
  await a.locator("#pw-again").fill("OfficePass9");
  // 꼭 끝내야 하는 창: 닫기 버튼이 없고, Esc·바깥을 눌러도 적던 것과 '변경하고 시작'이 그대로 있다
  await a.keyboard.press("Escape");
  await a.getByTestId("modal-backdrop").click({ position: { x: 5, y: 5 } });
  await expect(a.getByTestId("overlay-close")).toHaveCount(0);
  await expect(a.getByTestId("overlay-ask")).toHaveCount(0);
  await a.getByRole("button", { name: "변경하고 시작" }).click();
  await expect(a.locator("#pw-cur")).toHaveCount(0);
  expect(await view(a)).toBe("standard");
  const saved = a.waitForResponse((r) => r.url().includes("/api/auth/prefs") && r.request().method() === "POST");
  await a.locator('[data-testid="view-simple"]:visible').first().click();
  expect((await saved).status()).toBe(200);
  await expect.poll(() => view(a)).toBe("simple");

  // 로그아웃하고 같은 브라우저에서 대표가 로그인 → 앞사람의 선택을 이어받지 않는다
  await a.getByTestId("logout").click();
  await a.waitForURL(/\/login/);
  await login(a, "ceo@live.test", "LivePass123");
  await expect.poll(() => view(a)).toBe("standard");

  // 기기 2(휴대폰, 처음 쓰는 브라우저): 직원으로 로그인하면 간편하게 보기로 시작
  const b = await newDevice({ width: 390, height: 844 });
  await login(b, "office@live.test", "OfficePass9");
  await expect.poll(() => view(b)).toBe("simple");
  const got = await (await b.request.get("/api/auth/prefs")).json();
  expect(got).toMatchObject({ prefs: { view: "simple" }, stored: "account" });

  // 허용하지 않은 값은 저장되지 않고, 로그인하지 않으면 읽을 수 없다
  await b.request.post("/api/auth/prefs", { data: { view: "hacker", role: "ceo" }, headers: { origin: BASE } });
  expect((await (await b.request.get("/api/auth/prefs")).json()).prefs).toEqual({ view: "simple" });
  const out = await browser.newContext({ baseURL: BASE });
  expect((await out.request.get("/api/auth/prefs")).status()).toBe(401);
});
