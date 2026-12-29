/** 화면 다듬기 재발 방지: 문장 속 날짜 · 노트북 폭 배치 · 강화로 전체 보기 · 휴대폰 재고표 */
import { devices, expect, test } from "@playwright/test";
import { api, cmd, loginAs, noHorizontalOverflow, prefs } from "./helpers";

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
    for (const u of ["/ax", "/ax/profit", "/ax/finance", "/ax/quality", "/ax/optimize?tab=needs", "/ax/optimize?tab=sheets", "/ax/evidence?tab=summary"]) {
      await page.goto(u);
      await expect(page.locator("main h1, main h2").first()).toBeVisible({ timeout: 20_000 });
      await page.waitForLoadState("networkidle");
      const cut = await page.evaluate(() => [...document.querySelectorAll("main table")].filter((t) => t.parentElement!.scrollWidth - t.parentElement!.clientWidth > 1).map((t) => `${t.closest("section")?.querySelector("h2,h3")?.textContent}: ${t.parentElement!.scrollWidth} > ${t.parentElement!.clientWidth}`));
      expect(cut, `${width}px ${u}`).toEqual([]);
    }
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

test("서버가 거절하면 버튼을 처음 눌렀을 때 바로 이유가 보인다 · 고르지 않은 칸은 그 자리에서 알려준다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "production");
  await page.goto("/ax/production");
  const again = page.getByRole("button", { name: /다시 계산/ }).first();
  await expect(again).toBeVisible();
  await page.route("**/api/commands", (r) => r.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ code: "STATE", error: "원판 부족: 투명 6mm 3660×2440 3장" }) }));
  await again.click();
  await expect(page.getByRole("status").filter({ hasText: "원판 부족: 투명 6mm 3660×2440 3장" })).toBeVisible();
  await page.unroute("**/api/commands");
  // 막힌 것이 없으면 결과 문장이 나온다
  await again.click();
  await expect(page.getByText("전체 일정을 다시 계산했습니다.").first()).toBeVisible();

  // 기다리는 발주가 있으면 어느 발주인지 골라야 한다
  const nextWeek = new Date(Date.now() + 9 * 3600_000 + 7 * 86400_000).toISOString().slice(0, 10);
  const made = await cmd<{ purchaseId: string }>(page, "purchase.order", { skuId: "CL12-3660x2440", qty: 1, expectedOn: nextWeek, supplier: "빈칸 시험" });
  expect(made.status, JSON.stringify(made.body)).toBe(200);
  await page.goto("/ax/optimize?tab=sheets");
  await page.getByTestId("stock-receive").click();
  await page.getByTestId("stock-receive-ok").click();
  await expect(page.getByRole("dialog").getByText("골라주세요", { exact: true }).last()).toBeVisible();
  await expect(page.getByRole("dialog")).not.toContainText("대상 번호가 올바르지 않습니다");
  await cmd(page, "purchase.cancel", { purchaseId: made.body.result.purchaseId, expectedVersion: 1, reason: "시험 정리" });
});

test("AX 코치 카드: 할 일이 먼저 보이고, 펼치면 완료로 치는 일·미검증 표시가 그대로 있다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "ceo");
  await page.goto("/ax/coach");
  const card = page.getByTestId("coach-missions");
  await expect(card).toContainText("AI 모델 아님");
  const why = card.getByTestId("mission-why").first();
  await expect(why).toBeVisible();
  // 카드가 떠오르는 움직임이 끝난 뒤의 높이로 잰다 (움직이는 중에는 43.99997px처럼 소수 오차가 낀다)
  await expect.poll(async () => (await why.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(card.getByTestId("mission-why-body")).toHaveCount(0);
  await why.click();
  const body = card.getByTestId("mission-why-body");
  await expect(body).toContainText("본인 계정으로 기록하면 완료");
  await expect(body).toContainText("기대 효과(미검증)");
  await expect(body).not.toContainText(/[A-Z]{3,}_[A-Z]+/);
});

test("휴대폰: 견적 조정 창에서 품목·단가가 창 밖으로 넘치지 않고, 단가 숫자가 끝까지 보인다", async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"] });
  await prefs(ctx);
  const page = await ctx.newPage();
  await loginAs(page, "customer:0");
  // 큰 접합 유리 — 단가가 일곱 자리에 가깝고 품목 이름도 길다
  const line = (w: number, h: number) => ({ label: "아주 긴 이름의 로비 전면 창", kind: "LAMINATED", plies: [{ materialId: "CL10", process: "TEMPER" }, { materialId: "CL10", process: "TEMPER" }], interlayer: "PVB_152", widthMm: w, heightMm: h, qty: 3, edge: "FLAT_POLISH", holes: [] });
  const { rfqId } = (await cmd<{ rfqId: string }>(page, "rfq.submit", { clientKey: `adj-${Date.now()}`, siteName: "조정 창 시험", lines: [line(1800, 2300), line(1500, 2200)] })).body.result;
  await loginAs(page, "ceo");
  const quote = (await cmd<{ verdict: string }>(page, "quote.compute", { rfqId })).body.result;
  expect(quote.verdict).not.toBe("BLOCKED");
  await page.goto(`/ax/quotes/${rfqId}`);
  await page.getByRole("button", { name: "금액·날짜 조정" }).first().click();
  const box = page.getByRole("dialog");
  await expect(box.locator("table input").first()).toBeVisible();
  const m = await box.evaluate((e) => ({
    table: e.querySelector("table")!.parentElement!.scrollWidth - e.querySelector("table")!.parentElement!.clientWidth,
    inputs: [...e.querySelectorAll("table input")].map((i) => ({ digits: (i as HTMLInputElement).value.length, cut: i.scrollWidth - i.clientWidth, h: Math.round(i.getBoundingClientRect().height) })),
  }));
  expect(m.table, "표가 창보다 넓다").toBeLessThanOrEqual(1);
  expect(m.inputs).toHaveLength(2);
  for (const i of m.inputs) {
    expect(i.digits, "큰 단가로 시험한다").toBeGreaterThanOrEqual(6);
    expect(i.cut, "단가 숫자가 잘린다").toBeLessThanOrEqual(1);
    expect(i.h).toBeGreaterThanOrEqual(44);
  }
  await ctx.close();
});

test("현장 입력 창: 자판으로 두 자리 수량을 끝까지 칠 수 있고, 휠에 값이 바뀌지 않으며, 남은 수량보다 많으면 바로 알린다 (PC·휴대폰)", async ({ browser }) => {
  for (const [name, view] of [["PC", { viewport: { width: 1280, height: 900 } }], ["휴대폰", { ...devices["iPhone 13"] }]] as const) {
    const ctx = await browser.newContext(view);
    await prefs(ctx);
    const page = await ctx.newPage();
    await loginAs(page, "production");
    const orders = (await api<{ orders: { id: string }[] }>(page, "prod.board")).body.data.orders;
    let opened = false;
    for (const o of orders) {
      await page.goto(`/ax/orders/${o.id}`);
      const btn = page.getByTestId("result-CUT");
      await expect(page.locator("main h1, main h2").first()).toBeVisible();
      if (!(await btn.isVisible().catch(() => false)) || !(await btn.isEnabled())) continue;
      await btn.click();
      opened = true;
      break;
    }
    expect(opened, `${name}: 재단 실적을 넣을 수 있는 주문`).toBe(true);
    const box = page.getByRole("dialog");
    const good = box.locator('input[id^="g-"]').first();
    // 처음 커서: PC는 바로 칠 수 있는 첫 입력칸, 휴대폰은 자판이 창을 가리지 않게 입력칸이 아닌 곳
    if (name === "PC") await expect(good).toBeFocused();
    else await expect(box.getByRole("button", { name: "닫기" }).first()).toBeFocused();
    await good.click();
    for (const ch of "125") {
      await page.keyboard.type(ch);
      await page.waitForTimeout(80);
    }
    // 창이 열리며 0이 선택돼 있던 칸을 한 번 더 눌러도 '0125'로 보이지 않는다
    await expect(good).toHaveValue("125");
    await expect(good).toBeFocused();
    await expect(box.getByTestId("qty-rest").first()).toContainText("많이 적었습니다");
    if (name === "PC") {
      const b = (await good.boundingBox())!;
      await page.mouse.move(b.x + 10, b.y + 10);
      for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 100);
      await expect(good).toHaveValue("125");
    }
    // 여러 글자 메모도 끊기지 않는다
    await box.locator("#rn").click();
    await page.keyboard.type("외주 재단분", { delay: 40 });
    await expect(box.locator("#rn")).toHaveValue("외주 재단분");
    await ctx.close();
  }
});

test("입력 창: 적던 내용이 있으면 바깥 누르기·Esc·닫기로 바로 닫히지 않고 먼저 묻는다 · 적은 것이 없으면 바로 닫힌다 (PC·휴대폰)", async ({ browser }) => {
  for (const view of [{ viewport: { width: 1280, height: 900 } }, { ...devices["iPhone 13"] }]) {
    const ctx = await browser.newContext(view);
    await prefs(ctx);
    const page = await ctx.newPage();
    await loginAs(page, "office");
    await page.goto("/ax/customers");
    const openBtn = page.getByRole("button", { name: "거래처 등록" }).first();
    const box = page.getByRole("dialog");
    const ask = page.getByTestId("overlay-ask");
    const outside = () => page.getByTestId("modal-backdrop").click({ position: { x: 5, y: 5 } });

    // 아무것도 안 적었으면 바로 닫힌다
    await openBtn.click();
    await expect(box).toBeVisible();
    await outside();
    await expect(box).toHaveCount(0);

    await openBtn.click();
    const name = box.locator("input").first();
    await name.click();
    await page.keyboard.type("적던 거래처", { delay: 20 });
    await outside();
    await expect(ask).toContainText("닫으면 사라집니다");
    await noHorizontalOverflow(page);
    expect((await page.getByTestId("overlay-ask-keep").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await page.getByTestId("overlay-ask-keep").click();
    await expect(ask).toHaveCount(0);
    await expect(name).toHaveValue("적던 거래처");
    await expect(name).toBeFocused(); // 적던 자리로 돌아간다

    // Esc: 묻는다 → 다시 Esc: 계속 적기 · 한글 조합 중의 Esc는 창과 상관없다
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true })));
    await expect(ask).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(ask).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(ask).toHaveCount(0);
    await expect(box).toBeVisible();

    // 닫기(X) → 묻고 → 지우고 닫기
    await page.getByTestId("overlay-close").click();
    await page.getByTestId("overlay-ask-close").click();
    await expect(box).toHaveCount(0);

    // 적었다가 원래대로 지웠으면 묻지 않는다
    await openBtn.click();
    await box.locator("input").first().click();
    await page.keyboard.type("가");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await ctx.close();
  }
});

test.describe("10차 검토 — 입력 창", () => {
  const FILL_PRICE = '[role="dialog"] input[type="number"]';
  test("단가 첫 자리를 고쳐도 뒤의 0이 사라지지 않는다 (100000 → 200000)", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "ceo");
    const rfqs = (await api<{ id: string }[]>(page, "rfq.list")).body.data;
    let opened = false;
    for (const r of rfqs.slice(0, 20)) {
      await page.goto(`/ax/quotes/${r.id}`);
      await expect(page.locator("main h1, main h2").first()).toBeVisible();
      const b = page.getByTestId("quote-adjust");
      if (!(await b.isVisible().catch(() => false))) continue;
      await b.click();
      opened = true;
      break;
    }
    expect(opened, "금액을 조정할 수 있는 견적").toBe(true);
    const price = page.locator(FILL_PRICE).first();
    await price.fill("100000");
    await price.press("Home");
    await page.keyboard.press("Delete");
    await page.keyboard.type("2");
    await expect(price).toHaveValue("200000");
    // '0'만 있던 칸은 바로 쳐도 05가 되지 않고, 소수도 그대로
    await price.fill("0");
    await price.press("End");
    await page.keyboard.type("50");
    await expect(price).toHaveValue("50");
    // 다 지우고(0으로 채워짐) 다시 쳐도 05로 보이지 않는다
    await price.fill("12");
    await price.press("End");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("5");
    await expect(price).toHaveValue("5");
  });

  test("'지우고 닫기'는 정말 지운다 — 다시 열면 비어 있고, 다음 실적에 섞이지 않는다", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "production");
    const orders = (await api<{ orders: { id: string }[] }>(page, "prod.board")).body.data.orders;
    let opened = false;
    for (const o of orders) {
      await page.goto(`/ax/orders/${o.id}`);
      await expect(page.locator("main h1, main h2").first()).toBeVisible();
      const btn = page.getByTestId("result-CUT");
      if (!(await btn.isVisible().catch(() => false)) || !(await btn.isEnabled())) continue;
      await btn.click();
      opened = true;
      break;
    }
    expect(opened).toBe(true);
    const box = page.getByRole("dialog");
    await box.locator('input[id^="d-"]').first().click();
    await page.keyboard.type("3");
    await box.locator("#wm").click();
    await page.keyboard.type("45");
    await page.getByTestId("overlay-close").click();
    await page.getByTestId("overlay-ask-close").click();
    await expect(box).toHaveCount(0);
    await page.getByTestId("result-CUT").click();
    await expect(box.locator('input[id^="d-"]').first()).toHaveValue("0");
    await expect(box.locator("#wm")).toHaveValue("0");
    // 버튼이 채운 값도 적던 내용이다
    await page.getByTestId("fill-rest").first().click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("overlay-ask")).toBeVisible();
    await page.getByTestId("overlay-ask-close").click();
    await expect(box).toHaveCount(0);
  });

  test("검사 정정: 불량 줄을 더하거나 빼기만 해도 닫기 전에 묻고, 버리면 원래 줄로 돌아온다", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "production");
    const orders = (await api<{ orders: { id: string }[] }>(page, "prod.board")).body.data.orders;
    const box = page.getByRole("dialog");
    let found = false;
    for (const o of orders) {
      await page.goto(`/ax/orders/${o.id}`);
      await expect(page.locator("main h1, main h2").first()).toBeVisible();
      const fix = page.getByTestId("correct-inspection");
      for (let i = 0; i < (await fix.count()); i++) {
        if (!(await fix.nth(i).isVisible())) continue;
        await fix.nth(i).click();
        await expect(box).toBeVisible();
        if ((found = (await box.getByRole("button", { name: "불량 유형 추가" }).count()) > 0)) break;
        await page.keyboard.press("Escape");
        await expect(box, "손대지 않았으면 묻지 않고 닫힌다").toHaveCount(0);
      }
      if (found) break;
    }
    expect(found, "불량이 기록된 검사").toBe(true);
    const lines = await box.locator("select").count();
    await box.getByRole("button", { name: "불량 유형 추가" }).first().click();
    await expect.poll(() => box.locator("select").count()).toBeGreaterThan(lines);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("overlay-ask")).toBeVisible();
    await page.getByTestId("overlay-ask-close").click();
    await expect(box).toHaveCount(0);
  });

  test("창 위에 창이 열려 있으면 Esc는 맨 위 창에만 — 사유를 적던 중이면 묻고, 아래 창은 그대로", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "ceo");
    await page.goto("/ax/production");
    await page.getByTestId("rush-preview").first().click();
    await expect(page.getByTestId("rush-modal")).toBeVisible();
    await page.getByTestId("rush-modal").getByRole("button", { name: /최우선/ }).click();
    const reason = page.locator('[role="dialog"] textarea').last();
    await reason.click();
    await page.keyboard.type("급한 현장", { delay: 20 });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("overlay-ask")).toHaveCount(1);
    await expect(page.getByTestId("rush-modal")).toBeVisible();
    await page.getByTestId("overlay-ask-keep").click();
    await expect(reason).toHaveValue("급한 현장");
    // 창 아래의 '닫기'도 X와 똑같이 묻는다
    await page.locator('[role="dialog"]').last().getByRole("button", { name: "닫기", exact: true }).last().click();
    await page.getByTestId("overlay-ask-close").click();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("휴대폰: 재고 줄이기는 방향을 고르고 장수만 적는다 — 고른 대로 줄어든다", async ({ browser }) => {
    const ctx = await browser.newContext({ ...devices["iPhone 13"] });
    await prefs(ctx);
    const page = await ctx.newPage();
    await loginAs(page, "production");
    const stock = async () => (await api<{ skus: { id: string; onHand: number; available: number }[] }>(page, "inventory.overview", {})).body.data.skus;
    await page.goto("/ax/optimize?tab=sheets");
    await page.getByRole("button", { name: "조정", exact: true }).first().click();
    const box = page.getByRole("dialog");
    const before = await stock();
    await box.locator("#adj-d").click();
    await page.keyboard.type("1");
    await expect(box.getByTestId("adj-after")).toContainText("골라주세요");
    await box.getByTestId("adj-minus").click();
    const text = await box.getByTestId("adj-after").innerText();
    const [, a, b] = text.match(/지금 (\d+)장 → 조정 후 (\d+)장/)!;
    expect(Number(b)).toBe(Number(a) - 1);
    expect((await box.getByTestId("adj-minus").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await noHorizontalOverflow(page);
    await box.locator("textarea").fill("자동 시험 · 파손 1장");
    await box.getByRole("button", { name: "저장" }).click();
    await expect(box).toHaveCount(0);
    // 저장 알림이 떠 있는 동안 다음 창을 열어도 알림이 창의 버튼을 가리지 않는다
    await page.getByRole("button", { name: "조정", exact: true }).first().click();
    const toast = page.getByTestId("toasts").getByRole("status").first();
    await expect(toast).toBeVisible();
    await expect(toast).toBeInViewport();
    const inner = page.viewportSize()!.height;
    const save = (await box.getByRole("button", { name: "저장" }).boundingBox())!;
    const t = (await toast.boundingBox())!;
    expect(t.y + t.height, "알림이 저장 버튼보다 위").toBeLessThan(save.y);
    await box.getByRole("button", { name: "닫기", exact: true }).last().click({ timeout: 1500 });
    await expect(box).toHaveCount(0);
    // 아래쪽 버튼이 없는 메뉴에서는 알림이 제목·닫기를 가리지 않게 아래에 그대로
    if (await toast.isVisible()) {
      const down = await toast.boundingBox();
      if (down) expect(down.y).toBeGreaterThan(inner / 2);
    }
    const after = await stock();
    const moved = after.filter((s) => s.onHand !== before.find((x) => x.id === s.id)!.onHand);
    expect(moved.map((s) => s.onHand - before.find((x) => x.id === s.id)!.onHand)).toEqual([-1]);
    await ctx.close();
  });

  test("문의 답변: AI 초안을 넣기만 하고 닫아도 먼저 묻는다", async ({ page, context }) => {
    await prefs(context);
    await loginAs(page, "customer:0");
    await cmd(page, "inquiry.create", { subject: "닫기 확인 시험", body: "납기를 알려주세요." });
    await loginAs(page, "office");
    const inq = (await api<{ id: string; subject: string }[]>(page, "inquiry.list", {})).body.data.find((x) => x.subject === "닫기 확인 시험")!;
    await page.goto(`/ax/customers?tab=inquiries&i=${inq.id}`);
    await expect(page.getByTestId("inquiry-thread")).toBeVisible();
    await page.getByTestId("ai-INQUIRY_REPLY_DRAFT").click();
    await page.getByTestId("ai-apply-draft").click();
    const drawer = page.getByTestId("drawer");
    await expect(drawer.getByRole("textbox", { name: "메시지" })).not.toHaveValue("");
    if (await page.getByTestId("ai-panel").count()) await page.keyboard.press("Escape"); // AI 창만 닫힌다
    await expect(page.getByTestId("ai-panel")).toHaveCount(0);
    await expect(drawer).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("overlay-ask")).toBeVisible();
    await page.getByTestId("overlay-ask-close").click();
    await expect(drawer).toHaveCount(0);
  });
});

test("화면 파일을 못 받으면 빈 화면 대신 이유와 '다시 불러오기'가 보이고, 누르면 정상 화면이 뜬다 (휴대폰)", async ({ browser }) => {
  const ctx = await browser.newContext({ ...devices["iPhone 13"] });
  await prefs(ctx);
  const page = await ctx.newPage();
  await loginAs(page, "production");
  let blocked = 0;
  await page.route("**/_next/static/**/*.js", (r) => (blocked++ < 3 ? r.fulfill({ status: 403, body: "Forbidden" }) : r.continue()));
  await page.goto("/ax/production");
  const alert = page.locator("#load-fail");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("화면을 다 불러오지 못했습니다");
  await expect(alert.getByRole("button", { name: "닫기" }), "시작하지 못한 화면에는 닫기를 주지 않는다").toHaveCount(0);
  const btn = alert.getByRole("button", { name: "다시 불러오기" });
  expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await noHorizontalOverflow(page);
  await btn.click();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("#load-fail")).toHaveCount(0);
  // 쓰던 화면에서 파일 하나만 실패하면: 저절로 다시 불러오지 않고, 닫고 하던 일을 마칠 수 있다
  await page.evaluate(() => {
    const s = document.createElement("script");
    s.src = "/_next/static/chunks/not-here.js";
    document.head.append(s);
  });
  await expect(alert).toBeVisible();
  await alert.getByRole("button", { name: "닫기" }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // 스타일 파일만 실패해도 알린다
  await page.unrouteAll();
  await page.route("**/_next/static/**/*.css", (r) => r.fulfill({ status: 403, body: "Forbidden" }));
  await page.goto("/ax/production");
  await expect(alert).toBeVisible();
  // 공개 첫 화면: 서버가 보낸 내용이 보여도 앱이 시작되지 못했으면 '다시 불러오기'만
  await page.unrouteAll();
  await page.route("**/_next/static/**/*.js", (r) => r.fulfill({ status: 403, body: "Forbidden" }));
  await page.goto("/");
  await expect(alert).toBeVisible();
  await expect(alert.getByRole("button")).toHaveCount(1);
  await ctx.close();
});
