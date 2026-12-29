/** 개선 조치 등록 → 전후 비교 → 결정 (휴대폰) · 불량 원인 분석에서 등록으로 이어짐 (PC) · 거래처 지체상금 조건 → 화면 반영 (PC) */
import { devices, expect, test } from "@playwright/test";
import { api, loginAs, noHorizontalOverflow, prefs } from "./helpers";

test("휴대폰: 개선 조치 등록 → 기간 부족이면 판단하지 않음 → 중단 결정", async ({ browser }) => {
  const { defaultBrowserType: _b, ...iphone } = devices["iPhone 13"];
  void _b;
  const ctx = await browser.newContext({ ...iphone, viewport: { width: 360, height: 700 } });
  await prefs(ctx);
  const page = await ctx.newPage();
  await loginAs(page, "production");
  await page.goto("/ax/quality");
  // 데모 예시에는 데모라고 적혀 있고, 조치 덕분이라고 단정하지 않는다
  const box = page.getByTestId("improvements");
  await expect(box).toContainText("데모(가상) 검사 기록으로 계산한 예시");
  await expect(box).toContainText("단정하지 않습니다");
  await page.getByTestId("improve-add").click();
  await expect(page.getByTestId("improve-save")).toBeDisabled();
  await page.getByTestId("improve-cause").selectOption("HANDLING");
  const title = `적재대 보호재 교체 ${Date.now() % 100000}`;
  await page.getByTestId("improve-title").fill(title);
  await page.getByTestId("improve-save").click();
  const card = page.getByTestId("improvement").filter({ hasText: title });
  await expect(card).toContainText("원인 취급·운반");
  await expect(card).toContainText("기간 부족");
  await noHorizontalOverflow(page);
  for (const b of [page.getByTestId("improve-add"), card.getByTestId("improve-decide")]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  await card.getByTestId("improve-decide").click();
  await page.getByTestId("improve-decision").selectOption("STOPPED");
  await page.getByTestId("improve-note").fill("시험 종료");
  await page.getByTestId("improve-decide-save").click();
  await expect(card).toContainText("중단");
  await expect(card).toContainText("결정 이유: 시험 종료");
  await expect(card.getByTestId("improve-decide")).toHaveCount(0);
  // 사무실은 볼 수만 있다
  await loginAs(page, "office");
  await page.goto("/ax/quality");
  await expect(page.getByTestId("improvement").first()).toBeVisible();
  await expect(page.getByTestId("improve-add")).toHaveCount(0);
  await expect(page.getByTestId("improve-decide")).toHaveCount(0);
  await ctx.close();
});

test("PC: 주소로 원인을 받으면 그 원인이 골라진 등록 창이 열리고, 닫은 뒤 새로고침해도 다시 열리지 않는다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "production");
  await page.goto("/ax/quality?improve=CUTTING");
  await expect(page.getByTestId("improve-cause")).toHaveValue("CUTTING");
  await expect(page).toHaveURL(/\/ax\/quality$/);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("improve-form")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("improvements")).toBeVisible();
  await expect(page.getByTestId("improve-form")).toHaveCount(0);
});

test("PC: 거래처 지체상금 조건 입력 → 거래처 화면 반영, 긴급 미리보기는 역할에 맞게", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "office");
  const list = (await api<{ id: string; name: string }[]>(page, "customer.list", {})).body.data;
  const target = list.find((x) => x.name.startsWith("바른유리시공"))!;
  await page.goto(`/ax/customers/${target.id}`);
  // 첫 화면(탭과 상관없이)에서 조건이 보인다 — 입력하기 전에는 지어내지 않는다
  await expect(page.getByRole("heading", { level: 1, name: /바른유리시공/ })).toBeVisible();
  await expect(page.getByText(/지체상금/)).toHaveCount(0);
  await page.getByRole("button", { name: "정보 수정" }).click();
  await page.getByLabel(/지체상금률/).fill("0.1");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByText(/지체상금 하루 0\.1%/)).toBeVisible();
  // 다시 비우면 0원이 아니라 '모름'으로 돌아간다
  await page.getByRole("button", { name: "정보 수정" }).click();
  await expect(page.getByLabel(/지체상금률/)).toHaveValue("0.1");
  await page.getByLabel(/지체상금률/).fill("");
  await page.getByRole("button", { name: "저장" }).click();
  await expect(page.getByText(/지체상금 하루/)).toHaveCount(0);
  await page.getByRole("tab", { name: /영업 활동/ }).or(page.getByRole("button", { name: /영업 활동/ })).first().click();
  await expect(page.getByText("미입력 (모름)")).toBeVisible();
  // 긴급 미리보기: 영업에게는 금액 칸(변화가 있을 때), 생산에게는 금액 자체를 보내지 않는다
  const board = (await api<{ orders: { id: string; status: string }[] }>(page, "prod.board", {})).body.data;
  const o = board.orders.find((x) => ["CONFIRMED", "SCHEDULED", "IN_PRODUCTION"].includes(x.status))!;
  expect((await api<{ fee?: unknown }>(page, "schedule.rushPreview", { orderId: o.id })).body.data.fee).toBeTruthy();
  await loginAs(page, "production");
  expect((await api<{ fee?: unknown }>(page, "schedule.rushPreview", { orderId: o.id })).body.data.fee).toBeUndefined();
});

test("PC: 거래처 정보를 고친 직후 다시 열면 고친 값이 들어 있다 (옛 값으로 되돌리지 않는다)", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "office");
  const list = (await api<{ id: string; name: string }[]>(page, "customer.list", {})).body.data;
  const target = list.find((x) => x.name.startsWith("새솔창호"))!;
  await page.goto(`/ax/customers/${target.id}`);
  const dlg = page.getByRole("dialog");
  await page.getByRole("button", { name: "정보 수정" }).click();
  await dlg.getByLabel(/^전화/).fill("010-0000-7777");
  await dlg.getByRole("button", { name: "저장" }).click();
  await expect(dlg).toBeHidden();
  await expect.poll(async () => (await api<{ customer: { phone: string } }>(page, "customer.detail", { customerId: target.id })).body.data.customer.phone).toBe("010-0000-7777");
  await page.getByRole("button", { name: "정보 수정" }).click();
  await expect(dlg.getByLabel(/^전화/)).toHaveValue("010-0000-7777");
  // 실수로 Esc를 눌러도 적던 내용은 그대로다 — 먼저 묻고, '계속 적기'면 값이 남는다 (D-56)
  await dlg.getByLabel(/^전화/).fill("010-0000-8888");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("overlay-ask")).toBeVisible();
  await page.getByTestId("overlay-ask-keep").click();
  await expect(dlg.getByLabel(/^전화/)).toHaveValue("010-0000-8888");
  // '지우고 닫기'를 고르면 다시 열었을 때 저장된 값이다 (버린 값이 다음 저장에 섞이지 않는다)
  await page.keyboard.press("Escape");
  await page.getByTestId("overlay-ask-close").click();
  await expect(dlg).toBeHidden();
  await page.getByRole("button", { name: "정보 수정" }).click();
  await expect(dlg.getByLabel(/^전화/)).toHaveValue("010-0000-7777");
});
