/**
 * 권한·격리 E2E — 화면 숨김이 아니라 서버 응답 단계 차단을 확인한다
 */
import { expect, test } from "@playwright/test";
import { BASE, api, cmd, loginAs, prefs } from "./helpers";

test.beforeEach(async ({ context }) => prefs(context));

test("로그인 없이 조회·명령 불가 (서버) · 데모 화면은 데모 계정으로만 자동 입장 · 직접 로그아웃하면 다시 들어가지 않음", async ({ page }) => {
  const r = await page.request.post("/api/query", { data: { name: "rfq.list", args: {} }, headers: { origin: BASE } });
  expect(r.status()).toBe(401);
  const c = await page.request.post("/api/commands", { data: { name: "customer.create", args: { name: "x" } }, headers: { origin: BASE } });
  expect(c.status()).toBe(401);
  // 데모 배포: 로그인 화면 없이 /ax → 데모 대표 계정 세션이 실제로 만들어진다 (서버 권한은 그대로)
  await page.goto("/ax");
  await expect(page.getByTestId("sidebar")).toBeVisible({ timeout: 30_000 });
  const me = (await (await page.request.get("/api/auth/me")).json()) as { me: { role: string } | null; mode: string };
  expect(me.mode).toBe("demo");
  expect(me.me?.role).toBe("ceo");
  await page.getByTestId("logout").click();
  await page.waitForURL(/\/login/);
  await page.waitForTimeout(800);
  await expect(page).toHaveURL(/\/login/);
});

test("다른 사이트에서 보낸 쓰기 요청 차단", async ({ page }) => {
  await loginAs(page, "ceo");
  const r = await page.request.post("/api/commands", { data: { name: "settings.update", args: { followUpDays: 5 } }, headers: { origin: "https://evil.example" } });
  expect(r.status()).toBe(403);
});

test("거래처: 내부 화면·내부 조회 차단 · 응답에 원가·마진·내부 필드 없음", async ({ page }) => {
  await loginAs(page, "customer:0");
  await page.goto("/ax");
  await page.waitForURL(/\/portal/);
  for (const n of ["rfq.list", "prod.board", "profit.overview", "customer.list", "evidence.overview", "ax.dashboard"]) {
    const r = await api(page, n);
    expect(r.status, n).toBe(403);
  }
  const home = await api<{ orders: { id: string }[]; quotes: { id: string; rfq_id: string }[] }>(page, "portal.home");
  expect(home.status).toBe(200);
  const raw = JSON.stringify(home.body);
  for (const k of ["est_cost", "est_margin_rate", "floor_price", "unit_cost", "priority", "recommended_price", "verdict", "actual_cost"]) expect(raw, k).not.toContain(`"${k}"`);
  if (home.body.data.orders[0]) {
    const o = await api(page, "portal.order", { orderId: home.body.data.orders[0].id });
    const s = JSON.stringify(o.body);
    for (const k of ["est_cost", "margin", "unit_cost", "priority", "planned_start", "work_sec"]) expect(s, k).not.toContain(k);
  }
  if (home.body.data.quotes[0]) {
    const q = await api(page, "portal.rfq", { rfqId: home.body.data.quotes[0].rfq_id });
    const s = JSON.stringify(q.body);
    for (const k of ["est_cost", "margin", "floor", "costing", "verdict", "calcSteps"]) expect(s, k).not.toContain(k);
  }
});

test("거래처 A는 거래처 B의 주문을 열 수 없다 (DB 행 보안)", async ({ page }) => {
  await loginAs(page, "ceo");
  const accs = await (await page.request.get("/api/demo/accounts")).json();
  const custB = accs.accounts.filter((x: { role: string }) => x.role === "customer")[1];
  const list = await api<{ id: string; customer_id: string; order_id: string | null }[]>(page, "rfq.list");
  const bCustomerId = (await api<{ customers: { id: string; name: string }[] }>(page, "form.options")).body.data.customers.find((c) => c.name === custB.customerName)!.id;
  const bOrder = list.body.data.find((r) => r.customer_id === bCustomerId && r.order_id);
  expect(bOrder).toBeTruthy();
  await loginAs(page, "customer:0");
  const r = await api(page, "portal.order", { orderId: bOrder!.order_id });
  expect(r.status).toBe(404);
  // 미리보기 우회 시도 (거래처 권한으로 previewCustomerId) → 거부
  const p = await page.request.post("/api/query", { data: { name: "portal.home", args: {}, previewCustomerId: bCustomerId }, headers: { origin: BASE } });
  expect(p.status()).toBe(403);
});

test("생산 담당: 판매가·마진 없음 · 원가 화면 차단", async ({ page }) => {
  await loginAs(page, "production");
  const list = await api<{ supply_amount: unknown; margin_grade: unknown }[]>(page, "rfq.list");
  expect(list.status).toBe(200);
  // 판매가·마진 등급 null · 마진율 키는 아예 없음
  expect(list.body.data.every((r) => r.supply_amount === null && r.margin_grade === null && !("est_margin_rate" in (r as object)))).toBe(true);
  expect((await api(page, "profit.overview")).status).toBe(403);
  await page.goto("/ax/profit");
  await expect(page.getByTestId("role-denied")).toBeVisible();
});

test("영업(사무실): 견적 판단은 그대로 · 원가·마진율·원판 단가는 화면에도 응답에도 없음", async ({ page }) => {
  await loginAs(page, "office");
  const list = await api<{ id: string; verdict: string | null; margin_grade: string | null; supply_amount: number | null }[]>(page, "rfq.list");
  expect(list.status).toBe(200);
  const target = list.body.data.find((r) => r.verdict && r.verdict !== "BLOCKED" && r.supply_amount);
  expect(target).toBeTruthy();
  expect(JSON.stringify(list.body)).not.toMatch(/est_margin_rate|est_cost|unit_cost/);
  const d = await api<Record<string, unknown>>(page, "rfq.detail", { rfqId: target!.id });
  expect(JSON.stringify(d.body)).not.toMatch(/"estCost"|"est_cost"|"estMarginRate"|"unitCost"|"newSheetCost"|"savingAll"|"raw_price"/);
  await page.goto(`/ax/quotes/${target!.id}`);
  await expect(page.getByTestId("quote-decision")).toBeVisible();
  await expect(page.getByTestId("sales-price-card")).toBeVisible();
  await expect(page.getByText("하한가 (이 아래는 대표 승인)")).toBeVisible();
  await expect(page.getByText("예상 원가")).toHaveCount(0);
  await expect(page.getByText("원가 구성")).toHaveCount(0);
  // 원가·수익성 화면·원판 단가는 대표 전용
  expect((await api(page, "profit.overview")).status).toBe(403);
  const inv = await api<{ skus: { unitCost: number | null }[]; lots: Record<string, unknown>[] }>(page, "inventory.overview");
  expect(inv.body.data.skus.every((s) => s.unitCost === null)).toBe(true);
  expect(inv.body.data.lots.every((l) => !("unit_cost" in l))).toBe(true);
});

test("제조 불가(BLOCK) 견적은 화면에서도 서버에서도 승인되지 않는다", async ({ page }) => {
  await loginAs(page, "ceo");
  const list = await api<{ id: string; verdict: string; quote_id: string; status: string }[]>(page, "rfq.list");
  const blocked = list.body.data.find((r) => r.verdict === "BLOCKED" && r.status === "IN_REVIEW")!;
  expect(blocked).toBeTruthy();
  await page.goto(`/ax/quotes/${blocked.id}`);
  await expect(page.getByTestId("quote-approve-blocked")).toBeDisabled();
  await expect(page.getByTestId("quote-approve")).toHaveCount(0);
  const d = await api<{ quotes: { id: string; version: number }[] }>(page, "rfq.detail", { rfqId: blocked.id });
  const r = await cmd(page, "quote.approve", { quoteId: d.body.data.quotes[0].id, expectedVersion: d.body.data.quotes[0].version, send: true });
  expect(r.status).toBeGreaterThanOrEqual(400);
  expect(r.body.code).toBe("BLOCKED_RULE");
});

test("같은 버전으로 두 번 저장하면 두 번째는 충돌(409)", async ({ page }) => {
  await loginAs(page, "office");
  const list = await api<{ id: string; verdict: string; status: string }[]>(page, "rfq.list");
  const rq = list.body.data.find((r) => r.status === "IN_REVIEW" && r.verdict !== "BLOCKED")!;
  const d = await api<{ quotes: { id: string; version: number; ship_date: string }[] }>(page, "rfq.detail", { rfqId: rq.id });
  const qt = d.body.data.quotes[0];
  const a = await cmd(page, "quote.adjust", { quoteId: qt.id, expectedVersion: qt.version, reason: "첫 번째 수정" });
  expect(a.status).toBe(200);
  const b = await cmd(page, "quote.adjust", { quoteId: qt.id, expectedVersion: qt.version, reason: "오래된 화면에서 저장" });
  expect(b.status).toBe(409);
  expect(b.body.code).toBe("VERSION_CONFLICT");
});

test("첨부: 형식 위장 차단 · 다른 거래처·내부 전용 파일 접근 차단", async ({ page, browser }) => {
  const up = (name: string, body: Buffer, ownerType = "RFQ", ownerId = `e2eupload${Date.now()}`) =>
    page.request.post("/api/files", { headers: { origin: BASE }, multipart: { file: { name, mimeType: "application/octet-stream", buffer: body }, ownerType, ownerId } });
  await loginAs(page, "customer:0");
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
  const ok = await up("도면.pdf", pdf);
  expect(ok.status(), await ok.text()).toBe(200);
  const fileId = (await ok.json()).file.id as string;
  expect((await page.request.get(`/api/files/${fileId}`)).status()).toBe(200);
  // 실행 파일을 pdf로 이름만 바꾼 경우
  const fake = await up("도면.pdf", Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)]));
  expect(fake.status()).toBe(400);
  // 거래처는 내부 전용 대상(검사 사진)에 첨부 불가
  expect((await up("검사.pdf", pdf, "INSPECTION", "ord_xxxxxxxx")).status()).toBe(403);
  // 다른 거래처는 내려받을 수 없다
  const ctxB = await browser.newContext({ baseURL: BASE });
  const pB = await ctxB.newPage();
  await loginAs(pB, "customer:1");
  expect((await pB.request.get(`/api/files/${fileId}`)).status()).toBe(404);
  await ctxB.close();
});

test("첨부 공개 범위: 생산이 올린 검사 사진은 거래처에 안 보임 → 공유하면 보임 · 공유 링크는 로그인 없이 10분 · 내부 전용은 링크 불가", async ({ page, browser }) => {
  // 거래처 0의 주문 하나
  await loginAs(page, "customer:0");
  const home = await api<{ orders: { id: string }[] }>(page, "portal.home");
  const orderId = home.body.data.orders[0].id;
  const pdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
  // 생산 담당: 주문 화면에서 파일 올리기 (기본 공개 범위 = 내부 전용)
  const ctxP = await browser.newContext({ baseURL: BASE });
  const pp = await ctxP.newPage();
  await loginAs(pp, "production");
  await pp.goto(`/ax/orders/${orderId}`);
  await expect(pp.getByTestId("attachments")).toBeVisible();
  await pp.getByTestId("att-input").setInputFiles({ name: "검사사진.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(pp.getByTestId("att-row").filter({ hasText: "검사사진.pdf" })).toBeVisible();
  await expect(pp.getByTestId("att-row").filter({ hasText: "검사사진.pdf" }).getByText("내부 전용")).toBeVisible();
  const internalFiles = await api<{ files: { id: string; name: string; visibility: string }[] }>(pp, "file.forOrder", { orderId });
  const f = internalFiles.body.data.files.find((x) => x.name === "검사사진.pdf")!;
  expect(f.visibility).toBe("INTERNAL");
  // 거래처: 목록·내려받기 모두 안 됨 · 내부 전용은 링크 발급 불가
  expect((await api<{ files: { id: string }[] }>(page, "portal.orderFiles", { orderId })).body.data.files.some((x) => x.id === f.id)).toBe(false);
  expect((await page.request.get(`/api/files/${f.id}`)).status()).toBe(404);
  expect((await api(pp, "file.link", { fileId: f.id })).status).toBe(403);
  // 공유로 바꾸면 거래처 화면에 나타남
  await pp.getByTestId("att-row").filter({ hasText: "검사사진.pdf" }).getByTestId("att-toggle").click();
  await expect(pp.getByTestId("att-row").filter({ hasText: "검사사진.pdf" }).getByText("거래처 공유")).toBeVisible();
  await page.goto(`/portal/orders/${orderId}`);
  await expect(page.getByTestId("att-row").filter({ hasText: "검사사진.pdf" })).toBeVisible();
  // 공유 링크: 로그인 없는 브라우저에서도 열림 · 서명을 바꾸면 안 열림
  const link = await api<{ url: string; expiresAt: string }>(page, "file.link", { fileId: f.id });
  expect(link.status).toBe(200);
  const anon = await browser.newContext({ baseURL: BASE });
  const r = await anon.request.get(link.body.data.url);
  expect(r.status()).toBe(200);
  expect((await r.body()).subarray(0, 4).toString()).toBe("%PDF");
  expect((await anon.request.get(link.body.data.url.replace(/s=([^&]{4})/, "s=AAAA"))).status()).toBe(404);
  expect((await anon.request.get(`/api/files/${f.id}`)).status()).toBe(401);
  await anon.close();
  await ctxP.close();
});

test("데모 역할 전환 횟수 제한: 한 주소에서 10분에 200번을 넘으면 429 · 다른 방문자는 영향 없음", async ({ request }) => {
  const from = (ip: string) => request.post("/api/demo/login", { data: {}, headers: { origin: BASE, "x-forwarded-for": ip } });
  const ip = `198.51.100.${1 + (Date.now() % 250)}`; // 같은 서버에서 다시 돌려도 앞 실행과 겹치지 않게
  for (let i = 0; i < 200; i++) expect((await from(ip)).status(), `${i + 1}번째`).toBe(400); // 계정을 고르지 않은 요청도 횟수에 들어간다
  const over = await from(ip);
  expect(over.status()).toBe(429);
  expect(((await over.json()) as { error: string }).error).toContain("요청이 너무 많습니다");
  expect((await from("203.0.113.7")).status()).toBe(400);
});
