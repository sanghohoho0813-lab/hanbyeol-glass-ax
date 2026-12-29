/** 치수 목록 붙여넣기 — 거래처 포털·사무실 대리 입력, PC·휴대폰 같은 기능. 못 읽은 줄·합계 차이를 숨기지 않는지, 넣은 값 그대로 서버에 저장되는지 */
import { devices, expect, test } from "@playwright/test";
import { api, loginAs, noHorizontalOverflow, prefs } from "./helpers";

const SHEET = [
  "번호\t위치\t유리\t가로(mm)\t세로(mm)\t수량(장)",
  "1\t거실 창\t투명 8T 강화\t1,200\t1800\t4",
  "2\t안방\t로이 6mm 강화\t900\t1500\t2",
  "3\t욕실\t\t600\t700\t1",
  "4\t현관\t5+5 접합\t0.9\t2.1\t1",
  "5\t드레스룸\t8+8 접합 SGP\t800\t2000\t3",
  "합계\t\t\t\t\t11",
].join("\n");

test.beforeEach(async ({ context }) => prefs(context));

test("포털(PC): 엑셀 표 붙여넣기 → 합계 차이·못 읽은 줄 안내 → 품목 접힘 → 제출하면 넣은 값 그대로 저장", async ({ page }) => {
  await loginAs(page, "customer:0");
  await page.goto("/portal/request");
  await page.getByTestId("size-paste-open").click();
  await expect(page.getByTestId("size-paste-add")).toBeDisabled();
  await page.getByTestId("size-paste-text").fill(SHEET);
  await expect(page.getByTestId("size-paste-summary")).toContainText("품목 4개 · 10장");
  // 목록 합계 11장 ≠ 읽은 10장: 이유가 된 줄까지 보여 준다
  await expect(page.getByTestId("size-paste")).toContainText("목록에 적힌 합계는 11장, 읽은 수량은 10장입니다");
  await expect(page.getByTestId("size-paste-skipped")).toContainText("5번째 줄");
  await expect(page.getByTestId("size-paste-skipped")).toContainText("mm로 바꿔 주세요");
  await expect(page.getByTestId("size-paste-rows")).toContainText("접합유리 · 투명 8mm 2장");
  // 고치면 안내가 사라지고 합계가 맞는다
  await page.getByTestId("size-paste-text").fill(SHEET.replace("0.9\t2.1", "900\t2100").replace("5+5", "8+8"));
  await expect(page.getByTestId("size-paste-skipped")).toHaveCount(0);
  await expect(page.getByTestId("size-paste-summary")).toContainText("목록 합계 11장과 같음");
  // 표에서 합쳐진(빈) 사양 칸은 윗줄 사양을 이어받고, 이어받았다고 적는다 — 기본 사양을 바꿔도 바뀌지 않는다
  await page.getByTestId("size-paste-material").selectOption("CL10");
  const pasted = page.getByTestId("size-paste-rows").getByRole("listitem");
  await expect(pasted.nth(2)).toContainText("로이 6mm");
  await expect(pasted.nth(2)).toContainText("윗줄 사양을 이어받았습니다");
  await expect(pasted.nth(0)).toContainText("투명 8mm");
  // 이어받을 윗줄이 없는 첫 줄에만 기본 사양이 쓰인다
  const good = SHEET.replace("0.9\t2.1", "900\t2100").replace("5+5", "8+8");
  await page.getByTestId("size-paste-text").fill(good.replace("거실 창\t투명 8T 강화", "거실 창\t"));
  await expect(pasted.nth(0)).toContainText("투명 10mm");
  await expect(pasted.nth(1)).toContainText("로이 6mm");
  await page.getByTestId("size-paste-text").fill(good);
  await expect(pasted.nth(0)).toContainText("투명 8mm");
  await page.getByTestId("size-paste-add").click();

  // 빈 첫 품목은 사라지고 5개가 한 줄 요약으로 접혀 있다
  await expect(page.getByTestId("rfq-line-4")).toBeVisible();
  await expect(page.getByTestId("rfq-line-5")).toHaveCount(0);
  await expect(page.getByTestId("rfq-line-summary-0")).toContainText("1,200 × 1,800");
  await expect(page.getByTestId("rfq-line-summary-0")).toContainText("4장");
  await expect(page.getByTestId("rfq-w-0")).toHaveCount(0);
  // 펼쳐서 고치기 → 다시 접으면 요약에 반영
  await page.getByTestId("rfq-line-toggle-1").click();
  await page.getByTestId("rfq-q-1").fill("5");
  await page.getByTestId("rfq-line-toggle-1").click();
  await expect(page.getByTestId("rfq-line-summary-1")).toContainText("5장");

  await page.getByTestId("rfq-submit").click();
  await page.waitForURL(/\/portal\/rfq\/rfq_/);
  const rfqId = page.url().split("/").pop()!.split("?")[0];
  const d = (await api<{ lines: { label: string; width_mm: number; height_mm: number; qty: number; kind: string; plies: { materialId: string; process: string }[]; interlayer: string | null }[] }>(page, "portal.rfq", { rfqId })).body.data;
  expect(d.lines.map((l) => [l.label, l.width_mm, l.height_mm, l.qty, l.kind, l.plies.map((p) => p.materialId).join("+"), l.interlayer])).toEqual([
    ["거실 창", 1200, 1800, 4, "TEMPERED", "CL8", null],
    ["안방", 900, 1500, 5, "TEMPERED", "LE6", null],
    ["욕실", 600, 700, 1, "TEMPERED", "LE6", null],
    ["현관", 900, 2100, 1, "LAMINATED", "CL8+CL8", "PVB_076"],
    ["드레스룸", 800, 2000, 3, "LAMINATED", "CL8+CL8", "SGP_152"],
  ]);
});

test("사무실(휴대폰): 카톡 문자 붙여넣기 → 수량 없는 줄은 펼쳐서 막고 → 같은 규격 합치기 → 가로 넘침 없음", async ({ browser }) => {
  const { defaultBrowserType: _b, ...iphone } = devices["iPhone 13"];
  void _b;
  const ctx = await browser.newContext({ ...iphone, viewport: { width: 360, height: 664 } });
  await prefs(ctx);
  const page = await ctx.newPage();
  await loginAs(page, "office");
  await page.goto("/ax/quotes/new");
  await page.getByTestId("rfq-customer").selectOption({ index: 1 });
  // 이미 적던 품목은 그대로 두고 뒤에 붙는다
  await page.getByTestId("rfq-w-0").fill("1000");
  await page.getByTestId("rfq-h-0").fill("1000");
  await page.getByTestId("rfq-q-0").fill("1");
  await page.getByTestId("size-paste-open").tap();
  await page.getByTestId("size-paste-text").fill("투명 8T 강화\n거실 1200x900 2장\n안방 1200*900 3EA\n주방 700×1100 = 1\n현관 800x2100");
  await expect(page.getByTestId("size-paste-summary")).toContainText("품목 4개 · 6장");
  await noHorizontalOverflow(page);
  await page.getByText("같은 규격은 한 줄로 합치기").tap();
  await expect(page.getByTestId("size-paste-add")).toHaveText("품목 3개 넣기");
  await expect(page.getByTestId("size-paste-summary")).toContainText("6장");
  const box = await page.getByTestId("size-paste-add").boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await page.getByTestId("size-paste-add").tap();
  await expect(page.getByTestId("rfq-line-summary-1")).toContainText("5장");
  await expect(page.getByTestId("rfq-line-toggle-1")).toContainText("거실, 안방");
  // 수량이 없던 현관은 펼쳐져 있고, 비운 채로는 보낼 수 없다
  await expect(page.getByTestId("rfq-q-3")).toBeVisible();
  await page.getByTestId("rfq-submit").tap();
  await expect(page.getByText("4번 품목: 수량을 입력해주세요.")).toBeVisible();
  expect(page.url()).toContain("/ax/quotes/new");
  await page.getByTestId("rfq-q-3").fill("2");
  await noHorizontalOverflow(page);
  await page.getByTestId("rfq-submit").tap();
  await page.waitForURL(/\/ax\/quotes\/rfq_/);
  await ctx.close();
});
