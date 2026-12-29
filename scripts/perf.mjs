#!/usr/bin/env node
/**
 * 대량 데이터 속도 측정 (실제 Postgres · 시험용 DB를 새로 만들고 끝나면 지운다)
 *   npm run perf                        # 3년 치 규모 (사건 약 7,200건)
 *   PERF_COPIES=60 npm run perf         # 작은 규모
 * 결과: 콘솔 표 + test-results/perf/latest.json — 이 컴퓨터 기준 값 (운영 응답 시간 아님)
 */
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import postgres from "postgres";

const ADMIN = process.env.TEST_PG_URL ?? "postgres://hb_test_owner:hbtest@localhost:5432/postgres";
const sql = postgres(ADMIN, { max: 1, onnotice: () => {} });
const db = `hb_t_perf_${Date.now().toString(36)}`;
await sql.unsafe(`create database ${db}`);
const url = new URL(ADMIN);
url.pathname = `/${db}`;
// 지난 결과를 비운다 — 실패했을 때 옛 숫자가 이번 결과처럼 보이지 않게
rmSync("test-results/perf/latest.json", { force: true });
const r = spawnSync("npx", ["vitest", "run", "--config", "vitest.perf.config.ts"], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", env: { ...process.env, TEST_DATABASE_URL: url.toString() } });
// PERF_KEEP=1 이면 실행 계획을 볼 수 있게 남겨 둔다 (끝나면 직접 지운다)
if (process.env.PERF_KEEP) console.log(`남긴 DB: ${url.toString()}`);
else for (let i = 0; i < 10; i++) {
  try {
    await sql.unsafe(`drop database if exists ${db}`);
    break;
  } catch {
    await new Promise((x) => setTimeout(x, 1000));
  }
}
await sql.end({ timeout: 5 });
try {
  const j = JSON.parse(readFileSync("test-results/perf/latest.json", "utf8"));
  console.log("규모", JSON.stringify(j.scale));
  console.log("느린 조회 15개 (중앙값)");
  for (const q of (j.queries ?? []).slice(0, 15)) console.log(`  ${String(q.ms).padStart(6)}ms ${String(q.kb).padStart(6)}KB  ${q.q} · ${q.role}${q.err ? ` · 오류 ${q.err}` : ""}`);
  console.log("큰 응답", [...(j.queries ?? [])].sort((a, b) => b.kb - a.kb).slice(0, 6).map((q) => `${q.q} ${q.kb}KB`).join(" · "));
  console.log("통째로 읽은 표", (j.seqScans ?? []).map((x) => `${x.t} ${x.scans}회/${Math.round(x.rows_read / 1000)}천줄(보유 ${x.live})`).join(" · "));
  console.log("명령", (j.commands ?? []).map((c) => `${c.cmd} ${c.ms}ms`).join(" · "));
  console.log("동시", JSON.stringify(j.parallel ?? null));
} catch (e) {
  console.log("결과 파일을 읽지 못했습니다:", e.message);
}
if (r.status) console.log(`\n${(r.stdout + r.stderr).split("\n").slice(-60).join("\n")}`);
process.exit(r.status ?? 1);
