#!/usr/bin/env node
/**
 * 실제 Postgres 통합 시험 (v5.0 Q01·Q05) — 시험 파일마다 빈 DB를 새로 만들고, 끝나면 지운다.
 *
 * 운영(Supabase)과 같은 조건: 슈퍼유저가 아닌 소유자 역할로 접속 → 요청마다 SET ROLE(hb_app·hb_staff·hb_customer)과
 * 행 단위 보안(RLS)·열 권한이 실제로 적용된다. 운영 드라이버(postgres.js)를 쓴다.
 *
 * 준비 (로컬 시험용 Postgres에서 한 번):
 *   sudo -u postgres psql -c "create role hb_test_owner login createdb createrole password 'hbtest'"
 * 사용:
 *   npm run test:db                    # 모든 통합 시험
 *   npm run test:db -- files close     # 이름에 files·close가 들어간 시험만
 * 접속: TEST_PG_URL (기본 postgres://hb_test_owner:hbtest@localhost:5432/postgres)
 * ⚠ 시험 전용 Postgres에만 쓰세요. 이 스크립트는 hb_t_ 로 시작하는 DB를 만들고 지웁니다.
 */
import { readdirSync } from "node:fs";
import { cpus } from "node:os";
import postgres from "postgres";
import { recordRun, runRecorded, summaryLine } from "./qa-lib.mjs";

const ADMIN = process.env.TEST_PG_URL ?? "postgres://hb_test_owner:hbtest@localhost:5432/postgres";
const filters = process.argv.slice(2);
const files = readdirSync("tests/integration")
  .filter((f) => f.endsWith(".test.ts"))
  .filter((f) => !filters.length || filters.some((x) => f.includes(x)))
  .sort();
if (!files.length) {
  console.error("실행할 시험 파일이 없습니다.");
  process.exit(2);
}

const sql = postgres(ADMIN, { max: 1, onnotice: () => {} });
try {
  const me = (await sql`select current_user as u, (select rolsuper from pg_roles where rolname = current_user) as su, version() as v`)[0];
  if (me.su) console.warn(`⚠ ${me.u}는 슈퍼유저입니다 — RLS가 우회되어 운영과 조건이 다릅니다. 비 슈퍼유저 소유자를 쓰세요.`);
  console.log(`실제 Postgres: ${String(me.v).split(" ").slice(0, 2).join(" ")} · 소유자 ${me.u}${me.su ? " (슈퍼유저!)" : " (비 슈퍼유저)"} · 파일 ${files.length}개`);
} catch (e) {
  console.error(`Postgres에 접속할 수 없습니다 (${ADMIN.replace(/:[^:@/]*@/, ":***@")}): ${e.message}`);
  await sql.end({ timeout: 1 }).catch(() => {});
  process.exit(2);
}

/** 시험 DB 지우기 — FORCE는 쓰지 않는다 (자동 정리(autovacuum) 프로세스는 비 슈퍼유저가 종료할 수 없음). 잠시 기다렸다 다시 시도 */
async function dropDb(name) {
  for (let i = 0; i < 10; i++) {
    try {
      await sql.unsafe(`drop database if exists ${name}`);
      return true;
    } catch (e) {
      if (i === 9) {
        console.warn(`⚠ 시험 DB ${name} 삭제 실패 (다음 실행 때 다시 정리): ${e.message}`);
        return false;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
// 이전 실행에서 남은 시험 DB 정리 (이 역할이 만든 hb_t_ DB만)
for (const r of await sql`select datname from pg_database d join pg_roles o on o.oid = d.datdba where datname like 'hb\_t\_%' and o.rolname = current_user`) await dropDb(r.datname);

const startedAt = new Date();
const results = [];
let log = "";
const stampId = Date.now().toString(36);
async function runFile(i, f) {
  const db = `hb_t_${stampId}_${i}`;
  // 시험용 빈 DB + 백업 복원 시험용 빈 DB (복원은 다른 DB로 해야 의미가 있다)
  await sql.unsafe(`create database ${db}`);
  await sql.unsafe(`create database ${db}_r`);
  const url = new URL(ADMIN);
  url.pathname = `/${db}`;
  const restore = new URL(ADMIN);
  restore.pathname = `/${db}_r`;
  const r = await runRecorded(`db-${f.replace(".test.ts", "")}`, `npx vitest run tests/integration/${f}`, { env: { TEST_DATABASE_URL: url.toString(), TEST_RESTORE_DATABASE_URL: restore.toString() }, recordEnv: { db: "postgres" }, quiet: true });
  results[i] = r;
  console.log(summaryLine(r));
  await dropDb(db);
  await dropDb(`${db}_r`);
}
/**
 * 파일마다 DB가 따로라서 동시에 돌려도 서로 영향이 없다. 단 DB 역할(hb_app 등)은 서버 전체가 함께 쓰므로 첫 파일이 혼자 먼저 만들고,
 * 나머지를 TEST_DB_JOBS(기본: CPU-1, 최대 4)개씩 실행한다. 실패한 파일의 전체 출력은 끝에 보여준다.
 */
const jobs = Math.max(1, Math.min(4, Number(process.env.TEST_DB_JOBS) || cpus().length - 1));
await runFile(0, files[0]);
let next = 1;
await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, async () => {
  while (next < files.length) {
    const i = next++;
    await runFile(i, files[i]);
  }
}));
for (const r of results) {
  log += `${summaryLine(r)}\n`;
  if (!["PASS", "PASS_WITH_SKIPS"].includes(r.status)) console.log(`\n──── ${r.label} 실패 출력 ────\n${r.output}`);
}
await sql.end({ timeout: 5 });

const totals = results.reduce((t, r) => ({ total: t.total + (r.totals.total ?? 0), passed: t.passed + r.totals.passed, failed: t.failed + r.totals.failed, skipped: t.skipped + r.totals.skipped }), { total: 0, passed: 0, failed: 0, skipped: 0 });
const bad = results.filter((r) => !["PASS", "PASS_WITH_SKIPS"].includes(r.status));
const all = recordRun({ label: "test-db", command: `node scripts/test-db.mjs ${filters.join(" ")}`.trim(), env: { db: "postgres" }, startedAt, finishedAt: new Date(), code: bad.length ? 1 : 0, totals, log });
console.log(`\n| 검사 | 결과 | 통과/전체 | 시간 | commit | DB |\n|---|---|---|---|---|---|\n${log}${summaryLine(all)}`);
console.log(`QA_TOTALS ${JSON.stringify(totals)}`);
process.exit(bad.length ? 1 : 0);
