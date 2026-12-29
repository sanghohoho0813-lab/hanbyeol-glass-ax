/**
 * 클릭 전수 공통 도구 (06-walk PC · 14-walk-mobile 휴대폰·간편 보기)
 * 화면의 버튼·탭을 모두 눌러 보고, 대화상자는 열리는 것까지 확인하고 닫는다.
 * 대화상자의 첫 입력칸에는 자판으로 두 글자를 실제로 쳐 본다 (값을 한 번에 채워 넣는 시험은 '첫 글자 뒤 커서가 빠지는' 결함을 놓쳤다)
 * 실패 기준: 화면 오류 · 내부 코드가 그대로 보이는 글자 · 콘솔 오류 · 서버 5xx · 빈 화면 · 다른 요소에 가려 누를 수 없는 버튼 · 닫히지 않는 대화상자
 *            (fit) 가로 넘침 · 화면 밖으로 나간 대화상자 · 좁은 칸에서 쪼개진 글자 · 끝이 잘린 입력값 (화면과 대화상자 모두)
 */
import { devices, expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { api, loginAs, prefs, type Who } from "./helpers";

const SKIP = /logout|portal-logout|demo-reset|course-|present-start|tour-start|menu-open|device-|prefs|att-input/;
const DIALOG = '[role="dialog"]:visible';
const TARGETS = "main button:visible:not([disabled]), main [role=tab]:visible";

const overflowOf = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/**
 * 눌린 글자: 한 줄에 몇 글자씩 3줄 이상으로 쪼개지거나, 좁은 칸에서 말줄임으로 거의 안 보이는 글자
 * (가로 넘침은 없지만 읽을 수 없는 상태 — '오늘의 업무' 접수함이 한 단어씩 세로로 쪼개지던 결함의 재발 방지)
 */
const squeezed = (page: Page, root = "main") =>
  page.evaluate((sel) => {
    const out = new Set<string>();
    const w = document.createTreeWalker([...document.querySelectorAll(sel)].pop() ?? document.body, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const t = (w.currentNode.textContent ?? "").trim();
      const el = w.currentNode.parentElement;
      if (t.length < 6 || !el || !el.offsetParent || getComputedStyle(el).visibility === "hidden") continue;
      const range = document.createRange();
      range.selectNodeContents(w.currentNode);
      const lines = new Set(Array.from(range.getClientRects()).filter((r) => r.width > 1).map((r) => Math.round(r.top))).size;
      let cut = false;
      for (let e: HTMLElement | null = el, i = 0; e && i < 3; e = e.parentElement, i++) if (getComputedStyle(e).textOverflow === "ellipsis" && e.scrollWidth > e.clientWidth + 1 && e.clientWidth < 70) cut = true;
      if ((lines >= 3 && t.length / lines < 5.5) || cut) out.add(`"${t.slice(0, 28)}" ${cut ? "말줄임으로 거의 안 보임" : `${lines}줄로 쪼개짐`}`);
    }
    return [...out].slice(0, 5);
  }, root);

/** 칸이 좁아 끝이 잘린 입력값 — '166530'이 '16653'으로 보이면 금액을 잘못 읽는다 (견적 조정 창 결함의 재발 방지) */
const cutInputs = (page: Page, root = "main") =>
  page.evaluate(
    (sel) =>
      [...([...document.querySelectorAll(sel)].pop()?.querySelectorAll("input") ?? [])]
        .filter((i) => i.offsetParent && i.value && !["checkbox", "radio", "range", "file", "hidden"].includes(i.type) && i.scrollWidth > i.clientWidth + 1)
        .map((i) => `${i.getAttribute("aria-label") ?? i.id ?? i.name}="${i.value.slice(0, 40)}"`)
        .slice(0, 5),
    root,
  );

/** 화면에 그대로 나온 내부 코드·계산 오류 글자 (예: REQUEST_ROUTED · undefined · NaN · -0원). 환경변수 이름은 운영 안내에 필요하므로 제외 */
const rawCodes = async (page: Page) => {
  const t = await page.locator("main").innerText().catch(() => "");
  return [...new Set([...t.matchAll(/\b[A-Z]{2,}_[A-Z][A-Z_]*\b|\bundefined\b|\bNaN\b|\[object Object\]|(?<![\d.,])-0(?:원|%|\.0%)/g)].map((m) => m[0]))].filter((x) => !/^(CRON_SECRET|DATABASE_URL|APP_MODE|HB_[A-Z_]+|DB_[A-Z_]+|SETUP_CODE)$/.test(x)).slice(0, 5);
};

const FIELDS = ["", "[type=text]", "[type=number]", "[type=search]", "[type=email]", "[type=tel]"].map((t) => `input${t || ":not([type])"}:visible:not([disabled]):not([readonly])`).concat("textarea:visible:not([disabled]):not([readonly])").join(", ");

/** 자판으로 '12'를 사람처럼 한 글자씩 — 첫 글자 뒤 화면이 다시 그려지면서 커서가 빠지면 '1'만 남는다 */
async function typeTwo(page: Page, field: Locator): Promise<string> {
  if (!(await field.count())) return "";
  const name = await field.evaluate((e) => e.getAttribute("aria-label") ?? e.id ?? "").catch(() => "");
  await field.click({ timeout: 3000 });
  await field.press("ControlOrMeta+A");
  for (const ch of "12") {
    await page.keyboard.type(ch);
    await page.waitForTimeout(60);
  }
  // 상한이 있는 수량 칸은 12가 상한으로 줄어드는 것이 맞다 → 값이 아니라 커서가 남아 있는지로 본다
  const [value, focused] = await field.evaluate((e) => [(e as HTMLInputElement).value, document.activeElement === e] as const).catch(() => ["", true] as const);
  return focused ? "" : `입력칸(${name})에 '12'를 쳤는데 커서가 빠져 '${value}'만 들어감`;
}

/** 대화상자가 화면 안에 있고 닫을 수 있는가 */
async function checkDialog(page: Page, where: string, problems: string[], fit: boolean) {
  const dlg = page.locator(DIALOG);
  if (!(await dlg.count())) return;
  if (fit) {
    const vp = page.viewportSize()!;
    const b = await dlg.last().boundingBox();
    if (b && (b.x < -1 || b.x + b.width > vp.width + 1)) problems.push(`${where}: 대화상자가 화면 밖 (${Math.round(b.x)}~${Math.round(b.x + b.width)} / ${vp.width})`);
    const inner = await dlg.last().evaluate((el) => {
      // 대화상자 안 내용이 옆으로 잘리는가 (표처럼 스스로 가로 스크롤하는 상자는 제외)
      const box = el.getBoundingClientRect();
      for (const c of Array.from(el.querySelectorAll<HTMLElement>("*"))) {
        const r = c.getBoundingClientRect();
        if (!r.width || r.right <= box.right + 1) continue;
        let p = c.parentElement;
        let ok = false;
        while (p && p !== el) {
          if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth && p.getBoundingClientRect().right <= box.right + 1 && getComputedStyle(p).overflowY !== "auto") {
            ok = true;
            break;
          }
          p = p.parentElement;
        }
        if (!ok) return `${c.tagName.toLowerCase()} "${(c.textContent ?? "").trim().slice(0, 24)}"`;
      }
      return "";
    });
    if (inner) problems.push(`${where}: 대화상자 안 내용이 옆으로 넘침 — ${inner}`);
    for (const x of await squeezed(page, '[role="dialog"]')) problems.push(`${where}: 대화상자 안 글자가 눌림 — ${x}`);
    for (const x of await cutInputs(page, '[role="dialog"]')) problems.push(`${where}: 대화상자 입력값이 잘림 — ${x}`);
  }
  const field = dlg.last().locator(FIELDS).first();
  const has = (await field.count()) > 0;
  const read = () => field.evaluate((e) => [(e as HTMLInputElement).value, (e as HTMLInputElement).type] as const).catch(() => ["", "gone"] as const);
  const [v0] = has ? await read() : [""];
  const lost = await typeTwo(page, field);
  if (lost) problems.push(`${where}: 대화상자 ${lost}`);
  const [v1, kind] = has ? await read() : ["", "gone"];
  await page.keyboard.press("Escape");
  await page.waitForTimeout(80);
  // 적던 내용이 있으면 먼저 묻고, 없으면 바로 닫힌다
  const ask = page.getByTestId("overlay-ask-close");
  if (await ask.count()) await ask.click({ timeout: 2000 });
  else if (has && v1 !== v0 && kind !== "search" && kind !== "gone") problems.push(`${where}: 적던 내용('${v1}')이 있는데 묻지 않고 닫힘`);
  await page.waitForTimeout(40);
  if (await dlg.count()) {
    const close = dlg.last().getByRole("button", { name: /닫기|취소|아니오/ }).first();
    if (await close.count()) await close.click({ timeout: 2000 }).catch(() => undefined);
    await page.waitForTimeout(80);
    if (await dlg.count()) problems.push(`${where}: 대화상자가 닫히지 않음`);
  }
}

async function walk(page: Page, path: string, problems: string[], stats: { clicks: number; pages: number }, fit: boolean) {
  const open = async () => {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
  };
  await open();
  stats.pages++;
  const main = page.locator("main");
  if ((await main.count()) && !((await main.innerText()).trim().length > 20)) problems.push(`${path}: 빈 화면`);
  for (const x of await rawCodes(page)) problems.push(`${path}: 내부 코드가 그대로 보임 — ${x}`);
  if (fit) {
    const o = await overflowOf(page);
    if (o > 1) problems.push(`${path}: 가로 넘침 ${o}px`);
    for (const x of await squeezed(page)) problems.push(`${path}: 글자가 눌림 — ${x}`);
    for (const x of await cutInputs(page)) problems.push(`${path}: 입력값이 잘림 — ${x}`);
    const fields = Math.min(await main.locator(FIELDS).count(), 4);
    for (let i = 0; i < fields; i++) {
      const lost = await typeTwo(page, main.locator(FIELDS).nth(i));
      if (lost) problems.push(`${path}: ${lost}`);
    }
    if (fields) await open();
  }
  const n = Math.min(await page.locator(TARGETS).count(), 45);
  for (let i = 0; i < n; i++) {
    const loc = page.locator(TARGETS).nth(i);
    if (!(await loc.count())) break;
    const [tid, name] = await loc.evaluate((el) => [el.getAttribute("data-testid") ?? "", (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)]).catch(() => ["", ""]);
    if (SKIP.test(tid)) continue;
    const where = `${path} [${name}]`;
    try {
      await loc.click({ timeout: 3000 });
    } catch (e) {
      // 클릭 직전에 화면이 바뀌어 사라진 버튼은 다음으로 · 다른 요소에 가려 누를 수 없으면 결함
      if (/intercepts pointer events/.test((e as Error).message) && (await loc.isVisible().catch(() => false))) problems.push(`${where}: 가려져서 누를 수 없음 — ${(e as Error).message.match(/<[^>]{0,90}/)?.[0] ?? ""}`);
      continue;
    }
    stats.clicks++;
    await page.waitForTimeout(150);
    await checkDialog(page, where, problems, fit);
    if (new URL(page.url()).pathname !== path.split("?")[0]) {
      await page.waitForLoadState("networkidle").catch(() => undefined);
      await open();
    } else {
      for (const x of await rawCodes(page)) problems.push(`${where} 누른 뒤: 내부 코드가 그대로 보임 — ${x}`);
      if (!fit) continue;
      const o = await overflowOf(page);
      if (o > 1) problems.push(`${where} 누른 뒤: 가로 넘침 ${o}px`);
      for (const x of await squeezed(page)) problems.push(`${where} 누른 뒤: 글자가 눌림 — ${x}`);
    }
  }
}

export async function runWalk(page: Page, who: Who, paths: string[], opts: { fit?: boolean; login?: boolean } = {}) {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(`pageerror ${page.url()}: ${e.message.slice(0, 160)}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource: the server responded with a status of 4\d\d/.test(m.text())) problems.push(`console ${page.url()}: ${m.text().slice(0, 160)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 500) problems.push(`HTTP ${r.status()} ${r.url()}`);
  });
  if (opts.login !== false) await loginAs(page, who);
  const stats = { clicks: 0, pages: 0 };
  for (const p of paths) await walk(page, p, problems, stats, !!opts.fit);
  console.log(`${who}: 화면 ${stats.pages} · 클릭 ${stats.clicks}`);
  expect(problems, [...new Set(problems)].slice(0, 14).join("\n")).toEqual([]);
  expect(stats.clicks).toBeGreaterThan(paths.length);
}

// ─────────────── 휴대폰 (iPhone 13 에뮬레이션: 390px·터치·모바일 UA — 실기기 아님) ───────────────

const { defaultBrowserType: _b, ...iphone } = devices["iPhone 13"];
void _b;

async function phone(browser: Browser, who: Who, view: "standard" | "simple") {
  const ctx = await browser.newContext(iphone);
  await prefs(ctx, { view });
  const page = await ctx.newPage();
  await loginAs(page, who);
  return { ctx, page };
}

/** 상태마다 화면과 버튼이 다르므로 상태별로 하나씩 (목록 맨 위 하나만 보면 다른 상태에서만 나오는 창을 놓친다) */
const eachStatus = <T extends { status: string }>(rows: T[], max: number) => rows.filter((r, i) => rows.findIndex((x) => x.status === r.status) === i).slice(0, max);

/** 상세 화면 주소는 그 계정이 볼 수 있는 실제 기록에서 고른다 */
async function detail(page: Page, who: Who) {
  if (who.startsWith("customer")) {
    const h = (await api<{ orders: { id: string; status: string }[]; rfqs: { id: string; status: string }[] }>(page, "portal.history")).body.data;
    return [...eachStatus(h.rfqs, 4).map((r) => `/portal/rfq/${r.id}`), ...eachStatus(h.orders, 3).map((o) => `/portal/orders/${o.id}`)];
  }
  const board = (await api<{ orders: { id: string; status: string }[]; plans: { id: string; status: string }[] }>(page, "prod.board")).body.data;
  const plan = eachStatus(board.plans, 3).map((p) => `/ax/production/plans/${p.id}`);
  if (who === "production") return plan;
  const rfqs = eachStatus((await api<{ id: string; status: string }[]>(page, "rfq.list")).body.data, 5);
  const cust = (await api<{ id: string }[]>(page, "customer.list")).body.data[0];
  return [...rfqs.map((r) => `/ax/quotes/${r.id}`), ...eachStatus(board.orders, 3).map((o) => `/ax/orders/${o.id}`), `/ax/customers/${cust.id}`, ...plan];
}

const AX_DAILY = ["/ax", "/ax/quotes", "/ax/production", "/ax/quality", "/ax/finance", "/ax/customers"];
const AX_MANAGE = ["/ax/optimize", "/ax/profit", "/ax/coach", "/ax/evidence", "/ax/evidence?tab=basis", "/ax/settings", "/ax/admin", "/ax/why"];

/** 휴대폰 클릭 전수 시험 묶음 — 두 보기를 파일로 나눠 묶음 실행에서 동시에 돈다 (시험 선언은 각 spec 파일에서: 실행 기록이 파일별로 남게) */
export function phoneCases(view: "standard" | "simple") {
  const label = view === "standard" ? "기본 보기" : "간편하게 보기";
  const go = (name: string, who: Who, paths: string[], withDetail = false) => ({
    name: `휴대폰 클릭 전수 · ${label} — ${name}`,
    run: async ({ browser }: { browser: Browser }) => {
      test.setTimeout(300_000);
      const { ctx, page } = await phone(browser, who, view);
      await runWalk(page, who, [...paths, ...(withDetail ? await detail(page, who) : [])], { fit: true, login: false });
      await ctx.close();
    },
  });
  return [
    go("대표 매일 업무", "ceo", AX_DAILY),
    go("대표 관리 화면", "ceo", AX_MANAGE),
    go("대표 상세 화면", "ceo", [], true),
    go("영업", "office", ["/ax", "/ax/quotes", "/ax/quotes/new", "/ax/customers", "/ax/finance", "/ax/coach"]),
    go("생산", "production", ["/ax", "/ax/production", "/ax/quality", "/ax/optimize", "/ax/finance"], true),
    go("거래처 포털", "customer:0", ["/portal", "/portal/request", "/portal/history", "/portal/inquiries", "/portal/account"], true),
  ];
}
