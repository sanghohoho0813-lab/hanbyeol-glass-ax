/**
 * QA 실행 기록 (v5.0 §9): 실행 시각 · commit · 환경 · 명령 · 총수 · 성공 · 실패 · skip · 로그 · 알려진 문제
 * 0건 실행·환경 누락은 PASS가 아니다 → status "NO_TESTS" / "ERROR"로 따로 남긴다.
 * 기록 위치: test-results/qa-runs/ (저장소에는 넣지 않음 — 요약은 QA_REPORT.md에 사람이 옮긴다)
 */
import { execSync, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const RUN_DIR = path.join(process.cwd(), "test-results", "qa-runs");

function git(cmd) {
  try {
    return execSync(`git ${cmd}`, { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return null;
  }
}

/** vitest · playwright · 자체 lint 출력에서 총수 읽기 (모르면 null) */
export function parseTotals(out) {
  const clean = out.replace(/\x1b\[[0-9;]*m/g, "");
  // 여러 시험을 묶어 돌리는 스크립트(test-db)는 마지막에 합계를 'QA_TOTALS {…}'로 알려준다 → 그것을 우선
  const agg = [...clean.matchAll(/^QA_TOTALS (\{.*\})\s*$/gm)].pop();
  if (agg) {
    try {
      return JSON.parse(agg[1]);
    } catch {
      // 형식이 깨졌으면 아래 일반 규칙으로
    }
  }
  const t = { total: null, passed: 0, failed: 0, skipped: 0 };
  // vitest: "Tests  2 failed | 217 passed | 3 skipped (222)"
  const v = clean.match(/^\s*Tests\s+(.+?)\((\d+)\)\s*$/m);
  if (v) {
    t.total = Number(v[2]);
    for (const [, n, k] of v[1].matchAll(/(\d+)\s+(passed|failed|skipped|todo)/g)) t[k === "todo" ? "skipped" : k] += Number(n);
    return t;
  }
  // playwright: "  24 passed (1.2m)" / "  1 failed" / "  2 skipped" / "  3 did not run"
  let seen = false;
  for (const [, n, k] of clean.matchAll(/^\s+(\d+)\s+(passed|failed|skipped|flaky|did not run|interrupted)\b/gm)) {
    seen = true;
    if (k === "passed") t.passed += Number(n);
    else if (k === "skipped" || k === "did not run") t.skipped += Number(n);
    else t.failed += Number(n);
  }
  if (seen) {
    t.total = t.passed + t.failed + t.skipped;
    return t;
  }
  // lint: "lint: 141개 파일 · 규칙 7종 통과"
  const l = clean.match(/lint: (\d+)개 파일/);
  if (l) return { total: Number(l[1]), passed: Number(l[1]), failed: 0, skipped: 0 };
  return t;
}

export function statusOf(code, totals, expectTests) {
  if (code !== 0) return totals.failed > 0 ? "FAIL" : "ERROR";
  if (expectTests && !totals.total) return "NO_TESTS";
  if (totals.skipped > 0) return "PASS_WITH_SKIPS";
  return "PASS";
}

export function recordRun({ label, command, env = {}, startedAt, finishedAt, code, totals, log, expectTests = true, knownIssues = [] }) {
  mkdirSync(RUN_DIR, { recursive: true });
  const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
  const base = path.join(RUN_DIR, `${stamp}-${label.replace(/[^a-z0-9_-]/gi, "_")}`);
  const rec = {
    label,
    command,
    startedAt: startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    seconds: Math.round((finishedAt - startedAt) / 100) / 10,
    commit: git("rev-parse --short HEAD"),
    dirty: (git("status --porcelain") ?? "") !== "",
    environment: { node: process.version, os: `${os.platform()} ${os.release()}`, ...env },
    exitCode: code,
    totals,
    status: statusOf(code, totals, expectTests),
    knownIssues,
    log: `${path.basename(base)}.log`,
  };
  writeFileSync(`${base}.log`, log);
  writeFileSync(`${base}.json`, JSON.stringify(rec, null, 2));
  return rec;
}

/** 명령을 실행하며 출력은 화면에도 그대로 · 끝나면 기록 */
export function runRecorded(label, command, { env = {}, recordEnv = {}, expectTests = true, quiet = false } = {}) {
  return new Promise((resolve) => {
    const startedAt = new Date();
    let log = "";
    const p = spawn(command, { shell: true, env: { ...process.env, ...env } });
    p.stdout.on("data", (d) => {
      log += d;
      if (!quiet) process.stdout.write(d);
    });
    p.stderr.on("data", (d) => {
      log += d;
      if (!quiet) process.stderr.write(d);
    });
    p.on("close", (code) => {
      const totals = parseTotals(log);
      resolve({ ...recordRun({ label, command, env: recordEnv, startedAt, finishedAt: new Date(), code: code ?? 1, totals, log, expectTests }), output: log });
    });
  });
}

export function summaryLine(r) {
  const t = r.totals;
  const n = t.total === null ? "-" : `${t.passed}/${t.total}${t.failed ? ` · 실패 ${t.failed}` : ""}${t.skipped ? ` · skip ${t.skipped}` : ""}`;
  return `| ${r.label} | ${r.status} | ${n} | ${r.seconds}s | ${r.commit ?? "-"}${r.dirty ? " (+변경)" : ""} | ${r.environment.db ?? "-"} |`;
}
