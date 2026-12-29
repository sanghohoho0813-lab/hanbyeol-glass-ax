/**
 * 대량 데이터 측정 — 데모 사건을 복제해 3년 치 규모로 만들고, 모든 조회와 주요 명령의 시간을 잰다 (실제 Postgres)
 * 결과: test-results/perf/latest.json · 콘솔 표. 목표를 넘는 항목은 실패로 표시한다.
 * ⚠ 이 컴퓨터·로컬 DB 기준 값이다. 운영(Supabase·Vercel) 응답 시간이 아니다.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { beforeAll, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import { cloneCases } from "./clone";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";
const COPIES = Number(process.env.PERF_COPIES ?? 300);
const YEARS = 3;
const TARGET_MS = Number(process.env.PERF_TARGET_MS ?? 400);
const TARGET_KB = Number(process.env.PERF_TARGET_KB ?? 400);

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let Q: typeof import("@/server/queries");
let C: typeof import("@/server/context");
let seq = 0;
const NOW = new Date();
const actor = (key: string): Actor => {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
};
const rows = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;
const median = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const report: Record<string, unknown> = {};

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  Q = await import("@/server/queries");
  C = await import("@/server/context");
  ids = await seedDemo(NOW);
  const t = Date.now();
  await C.asSystem((tx) => cloneCases(tx, ids.companyId, COPIES, YEARS));
  await C.asSystem(async (tx) => tx.query(`analyze`)).catch(() => {});
  const count = async (x: string) => Number((await rows<{ n: number }>(`select count(*)::int as n from ${x}`))[0].n);
  report.scale = { copies: COPIES, years: YEARS, makeSeconds: Math.round((Date.now() - t) / 100) / 10, customers: await count("customers"), rfqs: await count("rfqs"), orders: await count("orders"), active: await count("orders where status not in ('CLOSED','CANCELLED')"), plans: await count("cut_plans"), loads: await count("furnace_loads"), events: await count("domain_events"), audit: await count("audit_log") };
});

it("모든 조회: 시간·응답 크기", async () => {
  const one = async (sql: string) => (await rows<{ id: string }>(sql))[0]?.id;
  const month = NOW.toISOString().slice(0, 7);
  const cust = actor("custA").customerId!;
  const args: Record<string, unknown> = {
    "plan.detail": { planId: await one(`select id from cut_plans order by created_at desc limit 1`) },
    "doc.worksheet": { planId: await one(`select id from cut_plans order by created_at desc limit 1`) },
    "order.detail": { orderId: await one(`select id from orders where status = 'IN_PRODUCTION' limit 1`) },
    "schedule.rushPreview": { orderId: await one(`select id from orders where status = 'CONFIRMED' limit 1`) },
    "rfq.detail": { rfqId: await one(`select id from rfqs where status = 'IN_REVIEW' limit 1`) },
    "customer.detail": { customerId: cust },
    "ai.run": { actionId: "AX_TODAY_BRIEFING" },
    "ax.search": { q: "한빛 0005" },
    "portal.search": { q: "강화" },
    "file.forOrder": { orderId: await one(`select id from orders limit 1`) },
    "portal.orderFiles": { orderId: await one(`select id from orders where customer_id = '${cust}' limit 1`) },
    "portal.rfq": { rfqId: await one(`select id from rfqs where customer_id = '${cust}' and status = 'CONVERTED' limit 1`) },
    "portal.order": { orderId: await one(`select id from orders where customer_id = '${cust}' limit 1`) },
    "close.check": { month },
    "rfq.page": { tab: "all", limit: 50 },
    "export.rows": { kind: "invoices" },
    "inquiry.thread": { inquiryId: await one(`select id from inquiries limit 1`) },
    "doc.quote": { quoteId: await one(`select id from quotes where status = 'ORDERED' limit 1`) },
    "portal.docQuote": { quoteId: await one(`select id from quotes where customer_id = '${cust}' and status = 'ORDERED' limit 1`) },
    "doc.statement": { shipmentId: await one(`select id from shipments where status = 'DELIVERED' limit 1`) },
    "portal.docStatement": { shipmentId: await one(`select id from shipments where customer_id = '${cust}' and status = 'DELIVERED' limit 1`) },
  };
  const skip = new Set(["file.link", "import.preview", "demo.course"]);
  const out: { q: string; role: string; ms: number; kb: number; err?: string }[] = [];
  for (const def of Object.values(Q.QUERIES) as unknown as { name: string; roles: string[] }[]) {
    if (skip.has(def.name)) continue;
    for (const role of def.roles.includes("ceo") ? ["ceo", ...(def.roles.includes("production") && ["rfq.list", "prod.board", "ax.dashboard"].includes(def.name) ? ["production"] : [])] : ["custA"]) {
      const t: number[] = [];
      let kb = 0;
      let err: string | undefined;
      for (let i = 0; i < 4; i++) {
        const s = performance.now();
        try {
          const d = await K.executeQuery(R.queryByName(def.name)!, actor(role), args[def.name] ?? {}, NOW);
          kb = Math.round(JSON.stringify(d ?? null).length / 1024);
        } catch (e) {
          err = (e as Error).message;
        }
        if (i) t.push(performance.now() - s);
      }
      out.push({ q: def.name, role, ms: Math.round(median(t)), kb, ...(err ? { err } : {}) });
    }
  }
  out.sort((a, b) => b.ms - a.ms);
  report.queries = out;
  // 색인이 없어 통째로 읽은 표 (색인을 어디에 둘지 추측하지 않고 이것으로 정한다)
  await new Promise((r) => setTimeout(r, 1200));
  report.seqScans = await rows(`select relname as t, seq_scan::int as scans, seq_tup_read::float as rows_read, n_live_tup::int as live from pg_stat_user_tables where seq_scan > 0 order by seq_tup_read desc limit 14`).catch(() => []);
  save();
  expect(out.filter((x) => x.err), "오류가 난 조회").toEqual([]);
  // 내보내기는 화면이 아니라 1,000건씩 받는 파일용 → 크기 기준이 다르다 (배포 서버 응답 한도 4.5MB 안)
  const maxKb = (q: string) => (q.endsWith(".export") || q === "export.rows" ? 4000 : TARGET_KB);
  expect(out.filter((x) => x.ms > TARGET_MS || x.kb > maxKb(x.q)), `목표 초과 (${TARGET_MS}ms · ${TARGET_KB}KB)`).toEqual([]);
});

const run = async <T = Record<string, unknown>>(who: Actor, name: string, args: unknown) => (await K.executeCommand(R.commandByName(name)!, who, args, { idemKey: `perf-${++seq}-aaaaaaaaaa`, requestId: "perf", isDemo: true, now: new Date() })).result as T;
const LINE = { kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 900, heightMm: 1500, qty: 6, edge: "SEAMED" };

it("주요 명령: 한 사건의 처음~생산계획 (실증·알림 후처리 포함)", async () => {
  const out: { cmd: string; ms: number }[] = [];
  const timed = async <T>(label: string, f: () => Promise<T>) => {
    const s = performance.now();
    const r = await f();
    out.push({ cmd: label, ms: Math.round(performance.now() - s) });
    return r;
  };
  const ceo = actor("ceo");
  await run(ceo, "evidence.sync", {});
  const r = await timed("rfq.submit (거래처)", () => run<{ rfqId: string }>(actor("custA"), "rfq.submit", { clientKey: "perf-submit-01", siteName: "속도 측정 현장", lines: [LINE] }));
  const q = (await rows<{ id: string; version: number; status: string }>(`select id, version, status from quotes where rfq_id = $1 order by revision desc limit 1`, [r.rfqId]))[0];
  if (q) {
    await timed("quote.approve", () => run(ceo, "quote.approve", { quoteId: q.id, expectedVersion: q.version }));
    await timed("quote.send", async () => run(ceo, "quote.send", { quoteId: q.id, expectedVersion: (await rows<{ version: number }>(`select version from quotes where id = $1`, [q.id]))[0].version }));
  }
  await timed("inquiry.create (거래처)", () => run(actor("custA"), "inquiry.create", { subject: "속도 측정", body: "측정" }));
  await timed("crm.log", () => run(ceo, "crm.log", { customerId: actor("custA").customerId, kind: "CALL", summary: "측정", done: true }));
  await timed("notify.read 모두", () => run(ceo, "notify.read", { all: true }));
  const o = (await rows<{ id: string }>(`select id from orders where status = 'CONFIRMED' order by confirmed_at desc limit 3`)).map((x) => x.id);
  const p = await timed("plan.build (주문 3건)", () => run<{ plans: { planId: string }[] }>(ceo, "plan.build", { orderIds: o }));
  expect(p.plans.length).toBeGreaterThan(0);
  report.commands = out;
  save();
  expect(out.filter((x) => x.ms > (x.cmd.startsWith("plan.build") ? 4000 : 1500)), "느린 명령").toEqual([]);
});

it("동시 사용: 24명이 함께 조회·접수해도 오류·번호 중복이 없다", async () => {
  const lat: number[] = [];
  const names: [string, string, unknown][] = [
    ["ceo", "ax.dashboard", {}],
    ["office", "rfq.list", {}],
    ["production", "prod.board", {}],
    ["custA", "portal.home", {}],
    ["custB", "portal.history", {}],
    ["office", "ax.search", { q: "한빛" }],
  ];
  const s0 = performance.now();
  const results = await Promise.allSettled([
    ...Array.from({ length: 24 }, async (_, i) => {
      for (let j = 0; j < 4; j++) {
        const [who, name, args] = names[(i + j) % names.length];
        const s = performance.now();
        await K.executeQuery(R.queryByName(name)!, actor(who), args, new Date());
        lat.push(performance.now() - s);
      }
    }),
    ...Array.from({ length: 12 }, (_, i) => run(actor(i % 2 ? "custA" : "custB"), "rfq.submit", { clientKey: `perf-par-${String(i).padStart(3, "0")}`, siteName: `동시 ${i}`, lines: [LINE] })),
  ]);
  const failed = results.filter((r) => r.status === "rejected").map((r) => String((r as PromiseRejectedResult).reason));
  lat.sort((a, b) => a - b);
  report.parallel = { users: 24, writes: 12, seconds: Math.round((performance.now() - s0) / 100) / 10, p50: Math.round(lat[Math.floor(lat.length * 0.5)]), p95: Math.round(lat[Math.floor(lat.length * 0.95)]), failed };
  save();
  expect(failed).toEqual([]);
  expect(await rows(`select case_no from rfqs group by company_id, case_no having count(*) > 1`)).toEqual([]);
});

function save() {
  mkdirSync("test-results/perf", { recursive: true });
  writeFileSync("test-results/perf/latest.json", JSON.stringify({ at: new Date().toISOString(), note: "로컬 Postgres 측정 — 운영 응답 시간이 아님", ...report }, null, 1));
}
