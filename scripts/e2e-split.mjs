#!/usr/bin/env node
/**
 * E2E를 묶음으로 나눠 동시에 실행 — 시험 내용·기준은 `npm run e2e`와 같고 시간만 줄인다.
 *
 * 한 번 빌드하고, 묶음마다 서버 1대 + 빈 임시 DB 1개를 따로 띄운다 (묶음끼리 데이터를 공유하지 않는다).
 * 파일 하나는 한 묶음 안에서 순서대로 돈다. 빠진 파일이 없는지 확인하고, 묶음 합계를 QA_TOTALS로 남긴다.
 *
 *   npm run e2e:split                 # 전체 (묶음 3개)
 *   npm run e2e:split -- 10-ux 11     # 이름에 10-ux·11이 들어간 파일만
 *   E2E_SHARDS=2 npm run e2e:split    # 묶음 수
 *   E2E_SKIP_BUILD=1                  # 방금 만든 .next-e2e를 그대로 쓸 때만
 */
import { execSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseTotals } from "./qa-lib.mjs";

const SHARDS = Math.max(1, Number(process.env.E2E_SHARDS ?? 3));
const BASE_PORT = Number(process.env.E2E_BASE_PORT ?? 3111);
const DIST = ".next-e2e";
const filters = process.argv.slice(2);
const all = readdirSync("tests/e2e").filter((f) => f.endsWith(".spec.ts")).sort();
const files = all.filter((f) => !filters.length || filters.some((x) => f.includes(x)));
if (!files.length) {
  console.error("실행할 E2E 파일이 없습니다.");
  process.exit(2);
}

// 지난 실행 시간(초)이 있으면 그것으로, 없으면 시험 수로 묶음을 고르게 나눈다
const TIMES = path.join("test-results", "e2e-times.json");
let times = {};
try {
  times = JSON.parse(readFileSync(TIMES, "utf8"));
} catch {
  // 처음 실행
}
const weight = (f) => times[f] ?? (readFileSync(path.join("tests/e2e", f), "utf8").match(/^\s*test\(/gm) ?? []).length * 8 + 5;
const groups = Array.from({ length: Math.min(SHARDS, files.length) }, () => ({ files: [], w: 0 }));
for (const f of [...files].sort((a, b) => weight(b) - weight(a))) {
  const g = groups.reduce((m, x) => (x.w < m.w ? x : m));
  g.files.push(f);
  g.w += weight(f);
}

const kids = new Set();
const stopAll = () => {
  for (const k of kids) {
    try {
      process.kill(-k.pid, "SIGTERM");
    } catch {
      // 이미 끝남
    }
  }
};
process.on("SIGINT", () => (stopAll(), process.exit(130)));
process.on("SIGTERM", () => (stopAll(), process.exit(143)));

const run = (cmd, args, env) =>
  new Promise((resolve) => {
    let out = "";
    const p = spawn(cmd, args, { env: { ...process.env, ...env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    kids.add(p);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => (kids.delete(p), resolve({ code: code ?? 1, out })));
  });

if (!process.env.E2E_SKIP_BUILD) {
  const tsconfig = readFileSync("tsconfig.json", "utf8");
  try {
    execSync("npx next build", { env: { ...process.env, NEXT_DIST_DIR: DIST }, stdio: ["ignore", "ignore", "inherit"] });
  } finally {
    writeFileSync("tsconfig.json", tsconfig); // 빌드 폴더 이름이 tsconfig에 남지 않게
  }
}

const started = Date.now();
const results = await Promise.all(
  groups.map(async (g, i) => {
    const port = BASE_PORT + i;
    const url = `http://localhost:${port}/api/health`;
    const busy = await fetch(url).then(() => true, () => false);
    if (busy) return { i, g, code: 1, out: `포트 ${port}에 이미 서버가 있습니다 — 오래된 서버로 시험하지 않도록 멈춥니다.` };
    const dir = mkdtempSync(path.join(os.tmpdir(), `hb-e2e-split-${i}-`));
    const srv = spawn("npx", ["next", "start", "-p", String(port)], {
      env: { ...process.env, NEXT_DIST_DIR: DIST, APP_MODE: "demo", DATABASE_URL: `pglite:${path.join(dir, "db")}`, NODE_ENV: "production" },
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    kids.add(srv);
    let slog = "";
    srv.stdout.on("data", (d) => (slog += d));
    srv.stderr.on("data", (d) => (slog += d));
    let ready = false;
    for (let t = 0; t < 240 && !ready; t++) {
      ready = await fetch(url).then((r) => r.ok, () => false);
      if (!ready) await new Promise((r) => setTimeout(r, 500));
    }
    const res = ready
      ? await run("npx", ["playwright", "test", ...g.files.map((f) => `tests/e2e/${f}`), "--trace", "off", "--reporter", "list", "--output", `test-results/e2e-split-${i}`], { E2E_PORT: String(port), CI: "" })
      : { code: 1, out: `서버가 준비되지 않았습니다 (${port})\n${slog.slice(-2000)}` };
    try {
      process.kill(-srv.pid, "SIGTERM");
    } catch {
      // 이미 끝남
    }
    kids.delete(srv);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    return { i, g, ...res };
  }),
);

const totals = { total: 0, passed: 0, failed: 0, skipped: 0 };
const ANSI = /\x1b\[[0-9;]*m/g;
let bad = false;
const newTimes = { ...times };
for (const r of results) {
  const clean = r.out.replace(ANSI, "");
  const t = parseTotals(clean);
  for (const k of Object.keys(totals)) totals[k] += t[k] ?? 0;
  // 0건 실행은 통과가 아니다
  if (r.code !== 0 || !t.total) bad = true;
  const seen = new Map();
  for (const [, f, n, u] of clean.matchAll(/› (?:tests\/e2e\/)?([\w-]+\.spec\.ts):.*\((\d+(?:\.\d+)?)(ms|s|m)\)\s*$/gm)) seen.set(f, (seen.get(f) ?? 0) + Number(n) * (u === "ms" ? 0.001 : u === "m" ? 60 : 1));
  for (const [f, s] of seen) newTimes[f] = Math.round(s);
  const missing = r.g.files.filter((f) => !seen.has(f));
  if (missing.length) {
    bad = true;
    console.log(`⚠ 실행 기록이 없는 파일: ${missing.join(", ")}`);
  }
  console.log(`\n── 묶음 ${r.i + 1} (${r.g.files.join(", ")}) → ${r.code === 0 ? "통과" : "실패"}`);
  console.log(r.code === 0 ? (clean.trim().split("\n").pop() ?? "") : clean.slice(-6000));
}
if (!bad) writeFileSync(TIMES, JSON.stringify(newTimes, null, 1));
console.log(`\n합계 ${totals.passed}/${totals.total} 통과 · 실패 ${totals.failed} · 건너뜀 ${totals.skipped} · ${Math.round((Date.now() - started) / 1000)}초 (파일 ${files.length}/${all.length}개 · 묶음 ${groups.length})`);
console.log(`QA_TOTALS ${JSON.stringify(totals)}`);
process.exit(bad ? 1 : 0);
