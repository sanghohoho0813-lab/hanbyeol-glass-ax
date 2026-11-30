#!/usr/bin/env node
/**
 * 아무 검사 명령이나 실행하고 결과를 기록한다.
 * 사용: node scripts/qa-run.mjs [--no-count] <이름> <명령...>
 *   예) node scripts/qa-run.mjs unit-int npx vitest run
 *       node scripts/qa-run.mjs --no-count typecheck npx tsc --noEmit   (시험 개수가 없는 검사: 종료 코드로만 판정)
 * 기록: test-results/qa-runs/<시각>-<이름>.json · .log
 */
import { runRecorded, summaryLine } from "./qa-lib.mjs";

const argv = process.argv.slice(2);
const noCount = argv[0] === "--no-count";
const [label, ...cmd] = noCount ? argv.slice(1) : argv;
if (!label || !cmd.length) {
  console.error("사용: node scripts/qa-run.mjs <이름> <명령...>");
  process.exit(2);
}
const r = await runRecorded(label, cmd.join(" "), { expectTests: !noCount, recordEnv: { db: noCount ? "-" : process.env.TEST_DATABASE_URL || process.env.E2E_DATABASE_URL ? "postgres" : "pglite" } });
console.log(`\n| 검사 | 결과 | 통과/전체 | 시간 | commit | DB |\n|---|---|---|---|---|---|\n${summaryLine(r)}`);
process.exit(r.status === "PASS" || r.status === "PASS_WITH_SKIPS" ? 0 : 1);
