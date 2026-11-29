#!/usr/bin/env node
/**
 * 배포 후 연기 시험 (읽기 위주 · 데이터 변경 없음)
 *   node scripts/smoke.mjs [기본 http://localhost:3000]
 * 운영(live) 배포: 상태 확인·공개 화면·로그인 없이 차단만 확인
 * 데모 배포: + 역할별 로그인 → 주요 조회 → 거래처 응답에 내부 필드가 없는지
 */
const base = (process.argv[2] ?? "http://localhost:3000").replace(/\/$/, "");
let fail = 0;
const ok = (name, cond, extra = "") => {
  console.log(`${cond ? "✓" : "✗"} ${name}${extra ? ` — ${extra}` : ""}`);
  if (!cond) fail++;
};
const get = (p, init = {}) => fetch(base + p, { redirect: "manual", ...init });

const h = await get("/api/health");
const hj = await h.json().catch(() => ({}));
ok("상태 확인 /api/health", h.status === 200 && hj.ok, `mode=${hj.mode} db=${hj.dbKind} missing=${JSON.stringify(hj.migrations?.missing ?? [])}`);
for (const p of ["/", "/login", "/products/tempered", "/quote"]) ok(`공개 화면 ${p}`, (await get(p)).status === 200);
const hdr = (await get("/login")).headers;
ok("보안 헤더 (X-Frame-Options · nosniff)", hdr.get("x-frame-options") === "SAMEORIGIN" && hdr.get("x-content-type-options") === "nosniff");
const anon = await get("/api/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "rfq.list", args: {} }) });
ok("로그인 없이 조회 차단 (401)", anon.status === 401);

if (hj.mode === "demo") {
  const acc = (await (await get("/api/demo/accounts")).json()).accounts ?? [];
  ok("데모 계정 목록", acc.length >= 4, `${acc.length}개`);
  const login = async (role, i = 0) => {
    const a = role === "customer" ? acc.filter((x) => x.role === "customer")[i] : acc.find((x) => x.role === role);
    const r = await get("/api/demo/login", { method: "POST", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ memberId: a.id }) });
    const c = (r.headers.get("set-cookie") ?? "").split(";")[0];
    return c;
  };
  const q = (cookie, name, args = {}) => get("/api/query", { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify({ name, args }) });
  const ceo = await login("ceo");
  for (const n of ["ax.dashboard", "rfq.list", "prod.board", "evidence.overview", "profit.overview"]) ok(`대표 조회 ${n}`, (await q(ceo, n)).status === 200);
  const prod = await login("production");
  const pl = await (await q(prod, "rfq.list")).json();
  ok("생산 담당 판매가 제외", Array.isArray(pl.data) && pl.data.every((r) => r.supply_amount === null));
  ok("생산 담당 원가 화면 차단 (403)", (await q(prod, "profit.overview")).status === 403);
  const cust = await login("customer");
  ok("거래처 내부 조회 차단 (403)", (await q(cust, "rfq.list")).status === 403);
  const home = await q(cust, "portal.home");
  const raw = await home.text();
  ok("거래처 포털 조회", home.status === 200);
  ok("거래처 응답에 원가·마진 필드 없음", !/est_cost|margin|floor_price|unit_cost|verdict/.test(raw));
} else {
  ok("운영 배포: 데모 로그인 API 없음 (404)", (await get("/api/demo/accounts")).status === 404);
}
console.log(fail ? `\n실패 ${fail}건` : "\n모두 통과");
process.exit(fail ? 1 : 0);
