/** 제조 불가 → 대안 사양과 함께 회신(PC 사무실) → 거래처가 휴대폰에서 바꾼 사양으로 다시 요청 → 만들 수 있는 견적 */
import { devices, expect, test } from "@playwright/test";
import { api, cmd, loginAs, noHorizontalOverflow, okModal, prefs } from "./helpers";

const DOOR = { label: "샤워 도어", kind: "TEMPERED", plies: [{ materialId: "CL10", process: "TEMPER" }], widthMm: 900, heightMm: 2000, qty: 2, edge: "FLAT_POLISH", holes: [{ diameterMm: 8, xMm: 15, yMm: 1000 }] };
const key = () => `e2e-fix-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

test("제조 불가 견적: 이유는 한 번만, 대안은 값과 금액까지 — 회신하면 거래처가 휴대폰에서 그대로 다시 요청한다", async ({ page, context, browser }) => {
  await prefs(context);
  const { defaultBrowserType: _b, ...iphone } = devices["iPhone 13"];
  const pctx = await browser.newContext({ ...iphone, viewport: { width: 390, height: 664 } });
  await prefs(pctx);
  const phone = await pctx.newPage();
  await loginAs(phone, "customer:0");
  const { rfqId } = (await cmd<{ rfqId: string }>(phone, "rfq.submit", { clientKey: key(), siteName: "대안 사양 시험", lines: [DOOR] })).body.result;

  // 사무실(PC)
  await loginAs(page, "office");
  await page.goto(`/ax/quotes/${rfqId}`);
  const why = page.getByTestId("decision-reasons");
  await expect(why.locator("li")).toHaveCount(2);
  await expect(why).toContainText("구멍 1 지름 8mm — 10mm 이상이어야 합니다");
  await expect(page.getByTestId("decision-fix-changes")).toContainText("구멍 1 지름 8mm → 10mm");
  await expect(page.getByTestId("decision-fix")).toContainText("바꾼 사양의 추천 공급가");
  // 만들 수 없는 사양의 배치·일정 숫자는 보여주지 않는다
  await expect(page.getByTestId("quote-more-toggle")).toHaveCount(0);
  await page.getByTestId("rfq-decline").click();
  await expect(page.getByTestId("rfq-decline-text")).toHaveValue(/구멍 1 지름 8mm/);
  await expect(page.getByLabel("만들 수 있는 사양을 함께 보내기")).toBeChecked();
  await okModal(page, "rfq-decline-ok");
  await expect(page.getByTestId("sent-offer")).toContainText("구멍 1 지름 8mm → 10mm");
  await expect(page.getByTestId("fix-by-phone")).toBeVisible();

  // 거래처(휴대폰): 홈에서 대안이 왔다고 보이고, 한 번 눌러 채워진 요청서로
  await phone.goto("/portal");
  const row = phone.locator(`a[href*="/portal/rfq/${rfqId}"]`).first();
  await expect(row).toContainText("대안 사양 도착");
  await row.click();
  await expect(phone.getByTestId("portal-offer-changes")).toContainText("모서리에서 20mm 떨어짐");
  await expect(phone.getByTestId("portal-offer")).not.toContainText("원 ");
  await noHorizontalOverflow(phone);
  const box = (await phone.getByTestId("portal-offer-accept").boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await phone.getByTestId("portal-offer-accept").click();
  await expect(phone.getByTestId("fix-summary")).toBeVisible();
  await expect(phone.getByTestId("rfq-w-0")).toHaveValue("900");
  await noHorizontalOverflow(phone);
  // 새로고침해도 채워진 내용이 남아 있다
  await phone.reload();
  await expect(phone.getByTestId("rfq-w-0")).toHaveValue("900");
  await phone.getByTestId("rfq-submit").click();
  await expect(phone).toHaveURL(/\/portal\/rfq\/rfq_/);
  await expect(phone.getByTestId("portal-fix-source")).toBeVisible();
  const next = phone.url().match(/rfq_[\w-]+/)![0];
  expect(next).not.toBe(rfqId);

  // 사무실: 두 요청이 이어져 보이고 새 견적은 승인할 수 있다
  await page.goto(`/ax/quotes/${next}`);
  await expect(page.getByTestId("fix-source")).toBeVisible();
  await expect(page.getByTestId("quote-approve")).toBeVisible();
  await page.goto(`/ax/quotes/${rfqId}`);
  await expect(page.getByTestId("fix-followup")).toBeVisible();
  await phone.goto(`/portal/rfq/${rfqId}`);
  await expect(phone.getByTestId("portal-offer-followup")).toBeVisible();
  await pctx.close();
});

test("전화로 동의받으면 사무실이 채워진 요청서로 대신 넣는다 · 대안을 끄면 이유만 간다", async ({ page, context }) => {
  await prefs(context);
  await loginAs(page, "customer:0");
  const mk = async () => (await cmd<{ rfqId: string }>(page, "rfq.submit", { clientKey: key(), siteName: "전화 동의 시험", lines: [DOOR] })).body.result.rfqId;
  const [a, b] = [await mk(), await mk()];
  await loginAs(page, "office");
  for (const [id, offer] of [[a, true], [b, false]] as const) {
    await page.goto(`/ax/quotes/${id}`);
    await page.getByTestId("rfq-decline").click();
    if (!offer) await page.getByText("만들 수 있는 사양을 함께 보내기").click();
    await okModal(page, "rfq-decline-ok");
    await expect(page.getByTestId("sent-offer")).toHaveCount(offer ? 1 : 0);
  }
  // 목록: 아직 답이 없는 요청이 보이고, 그 줄에서 바로 열린다 (휴대폰 폭에서도 같은 정보)
  await page.goto("/ax/quotes?status=closed");
  await expect(page.getByTestId("offer-flow")).toContainText("아직 답이 없는 요청이");
  await page.setViewportSize({ width: 360, height: 780 });
  await expect(page.getByText("대안 보냄 · 답 없음", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await noHorizontalOverflow(page);
  // 고른 탭이 건수가 도착한 뒤에도 오른쪽에서 잘리지 않는다
  await page.reload();
  await expect(page.getByTestId("offer-flow")).toBeVisible();
  const tab = (await page.getByRole("tab", { name: /종료/ }).boundingBox())!;
  const bar = (await page.getByRole("tablist").first().boundingBox())!;
  expect(tab.x + tab.width).toBeLessThanOrEqual(bar.x + bar.width + 1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`/ax/quotes/${a}`);
  await page.getByTestId("fix-by-phone").click();
  await expect(page.getByTestId("fix-summary")).toBeVisible();
  await expect(page.getByTestId("rfq-customer")).not.toHaveValue("");
  await page.getByTestId("rfq-submit").click();
  await expect(page.getByTestId("fix-source")).toBeVisible({ timeout: 30_000 });

  await loginAs(page, "customer:0");
  const p = (await api<{ offer: unknown }>(page, "portal.rfq", { rfqId: b })).body.data;
  expect(p.offer).toBeNull();
  await page.goto(`/portal/request?fix=${b}`);
  await expect(page.getByText("함께 받은 대안 사양이 없습니다")).toBeVisible();
});
