#!/usr/bin/env node
/**
 * 전체 회귀 (기록 포함): 타입 검사 → lint → 단위·통합(PGlite) → [실제 Postgres] → E2E 데모 → E2E 운영
 * 사용: npm run qa:all            (실제 Postgres 제외)
 *       npm run qa:all -- --db    (실제 Postgres 통합 시험 포함 · scripts/test-db.mjs 준비 필요)
 * 결과: test-results/qa-runs/summary-<시각>.md (+ 검사별 .json·.log)
 * 하나가 실패해도 나머지는 계속 실행하고, 마지막에 실패가 있으면 종료 코드 1.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { RUN_DIR, runRecorded, summaryLine } from "./qa-lib.mjs";

const withDb = process.argv.includes("--db");
const steps = [
  ["typecheck", "npx tsc --noEmit", false],
  ["lint", "node scripts/lint.mjs", true],
  ["unit-integration", "npx vitest run", true],
  ...(withDb ? [["test-db", "node scripts/test-db.mjs", true]] : []),
  ["e2e-demo", "npx playwright test --trace off", true],
  ["e2e-live", "npx playwright test --config playwright.live.config.ts --trace off", true],
];

const started = new Date();
const rows = [];
for (const [label, cmd, expectTests] of steps) {
  console.log(`\n━━━ ${label}: ${cmd}`);
  rows.push(await runRecorded(label, cmd, { expectTests, recordEnv: { db: label === "test-db" ? "postgres" : label === "typecheck" || label === "lint" ? "-" : "pglite" } }));
}
const ok = rows.every((r) => r.status === "PASS" || r.status === "PASS_WITH_SKIPS");
const md = [
  `# QA 실행 요약 — ${started.toISOString()}`,
  "",
  "| 검사 | 결과 | 통과/전체 | 시간 | commit | DB |",
  "|---|---|---|---|---|---|",
  ...rows.map(summaryLine),
  "",
  `전체: **${ok ? "통과" : "실패 있음"}** · NO_TESTS(0건 실행)·ERROR(환경 문제)는 통과가 아닙니다.`,
].join("\n");
mkdirSync(RUN_DIR, { recursive: true });
const out = path.join(RUN_DIR, `summary-${started.toISOString().replace(/[:.]/g, "-")}.md`);
writeFileSync(out, md);
console.log(`\n${md}\n\n기록: ${out}`);
process.exit(ok ? 0 : 1);
