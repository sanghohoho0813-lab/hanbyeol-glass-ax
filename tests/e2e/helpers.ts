import { expect, test, type BrowserContext, type Page } from "@playwright/test";

export type Who = "ceo" | "office" | "production" | `customer:${number}`;
export const BASE = `http://localhost:${process.env.E2E_PORT ?? 3100}`;

/** 화면 설정: PC 보기 · 투어 안내 끔 (테스트에서 덮개가 클릭을 가리지 않게) — 처음 한 번만 넣고 이후 앱이 바꾼 값은 유지 */
export async function prefs(ctx: BrowserContext, p: Record<string, unknown> = {}) {
  await ctx.addInitScript((x) => {
    try {
      // 기기 보기(PC·Mobile·PC+Mobile)는 탭별 저장 — 시험이 정한 값을 탭마다 첫 화면에 한 번만 넣는다
      if ((x as { deviceView?: string }).deviceView && !sessionStorage.getItem("hb.device.v1")) sessionStorage.setItem("hb.device.v1", String((x as { deviceView?: string }).deviceView));
      const cur = JSON.parse(localStorage.getItem("hb.prefs.v1") || "{}");
      if (cur.__e2e) return;
      localStorage.setItem("hb.prefs.v1", JSON.stringify({ tourDone: true, ...cur, ...x, __e2e: 1 }));
    } catch {
      // 무시
    }
  }, p);
}

export async function accounts(page: Page) {
  const r = await page.request.get("/api/demo/accounts");
  expect(r.ok()).toBeTruthy();
  return (await r.json()).accounts as { id: string; name: string; role: string; customerName: string | null }[];
}

/**
 * 시험마다 다른 방문자 주소 (시험용으로 예약된 198.18.0.0/15 대역).
 * 역할 전환은 한 주소에서 10분에 200번까지다 — 서버 한 대에서 전체 시험을 줄지어 돌리면 모두 한 사람으로 세어 한도를 넘는다.
 * 제한 값은 그대로 두고, 제한이 실제로 걸리는지는 02-security에서 따로 확인한다.
 */
export function visitorIp() {
  let h = 0;
  for (const c of test.info().testId) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return `198.${18 + ((h >>> 16) & 1)}.${(h >>> 8) & 255}.${h & 255}`;
}

/** 데모 계정으로 실제 로그인 세션 만들기 (서버 권한 그대로) */
export async function loginAs(page: Page, who: Who) {
  const acc = await accounts(page);
  const a = who.startsWith("customer:") ? acc.filter((x) => x.role === "customer")[Number(who.split(":")[1])] : acc.find((x) => x.role === who);
  expect(a, `demo account ${who}`).toBeTruthy();
  const r = await page.request.post("/api/demo/login", { data: { memberId: a!.id }, headers: { origin: BASE, "x-forwarded-for": visitorIp() } });
  expect(r.ok(), await r.text()).toBeTruthy();
  return a!;
}

export async function api<T = unknown>(page: Page, name: string, args: unknown = {}) {
  const r = await page.request.post("/api/query", { data: { name, args }, headers: { origin: BASE } });
  return { status: r.status(), body: (await r.json()) as { data: T; error?: string; code?: string } };
}

export async function noHorizontalOverflow(page: Page) {
  const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(o, "가로 넘침(px)").toBeLessThanOrEqual(1);
}

/** 모달 안 확인 버튼 누르고 모달이 닫힐 때까지 */
export async function okModal(page: Page, testid: string) {
  await page.getByTestId(testid).click();
  await expect(page.getByTestId(testid)).toBeHidden({ timeout: 30_000 });
}

export async function cmd<T = unknown>(page: Page, name: string, args: unknown) {
  const r = await page.request.post("/api/commands", { data: { name, args }, headers: { origin: BASE, "Idempotency-Key": `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}` } });
  return { status: r.status(), body: (await r.json()) as { result: T; error?: string; code?: string } };
}
