/**
 * 오류 복구 (v5.0 Q04·Q12): 응답이 사라진 저장 · 네트워크 끊김 → 입력 보존 → 다시 저장 → 한 번만 기록
 */
import { expect, test } from "@playwright/test";
import { api, loginAs, prefs } from "./helpers";

test.beforeEach(async ({ context }) => {
  await prefs(context);
});

test("저장 응답이 중간에 사라져도(서버는 처리됨) 자동 재시도가 같은 요청 번호로 → 거래처 1건만", async ({ page }) => {
  await loginAs(page, "office");
  await page.goto("/ax/customers");
  const name = `응답유실 시험 ${Date.now()}`;
  let dropped = 0;
  await page.route("**/api/commands", async (route) => {
    if (dropped === 0) {
      dropped++;
      await route.fetch(); // 서버는 처리
      await route.abort("connectionreset"); // 응답은 브라우저에 도착하지 않음
      return;
    }
    await route.continue();
  });
  await page.getByTestId("customer-create").click();
  await page.getByTestId("customer-create-name").fill(name);
  await page.getByTestId("customer-create-ok").click();
  await expect(page.getByText("거래처를 등록했습니다.")).toBeVisible({ timeout: 15_000 });
  expect(dropped).toBe(1);
  const list = await api<{ name: string }[]>(page, "customer.list");
  expect(list.body.data.filter((c) => c.name === name).length).toBe(1);
});

test("네트워크가 끊기면 안내가 뜨고 입력은 남는다 → 연결 후 다시 저장하면 1건", async ({ page, context }) => {
  await loginAs(page, "office");
  await page.goto("/ax/customers");
  const name = `오프라인 시험 ${Date.now()}`;
  await page.getByTestId("customer-create").click();
  await page.getByTestId("customer-create-name").fill(name);
  await context.setOffline(true);
  await expect(page.getByTestId("offline-banner")).toBeVisible();
  await page.getByTestId("customer-create-ok").click();
  await expect(page.getByText(/네트워크에 연결할 수 없습니다/)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("customer-create-name")).toHaveValue(name);
  await context.setOffline(false);
  await expect(page.getByTestId("offline-banner")).toBeHidden();
  await page.getByTestId("customer-create-ok").click();
  await expect(page.getByText("거래처를 등록했습니다.")).toBeVisible({ timeout: 15_000 });
  const list = await api<{ name: string }[]>(page, "customer.list");
  expect(list.body.data.filter((c) => c.name === name).length).toBe(1);
});
