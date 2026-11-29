#!/usr/bin/env node
/**
 * 프로젝트 규칙 검사 (ESLint 대신 이 프로젝트에서 실제로 사고가 나는 규칙만)
 *  1. 거래처 조회(portal.ts)는 select * 금지 — 열을 명시해야 내부 열이 새지 않는다
 *  2. 쓰기 API(POST/PUT/DELETE)는 assertSameOrigin 필수 (조회 API·공개 상태 확인 제외)
 *  3. 계산 엔진은 Math.random·Date.now 금지 — 같은 입력 같은 결과(견적 스냅샷 재현성)
 *  4. 화면·서버 코드에 외부 이미지 주소 금지 (권리 미확인 이미지 · 실제 시설 오인 방지)
 *  5. console.log 남김 금지 (서버 오류는 logError로)
 *  6. 데모 데이터 자동 대체 금지: 오류 처리에서 seedDemo 호출 금지 (ready.ts 제외)
 *  7. 화면 문구에서 근거 없는 효과 단정 금지 (예: "절감 보장", "N% 절감 효과")
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const files = [];
(function walk(d) {
  for (const f of readdirSync(d)) {
    const p = path.join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(f)) files.push(p);
  }
})(path.join(root, "src"));

const problems = [];
const rel = (p) => path.relative(root, p);
for (const f of files) {
  const s = readFileSync(f, "utf8");
  const r = rel(f);
  const lines = s.split("\n");
  // 주석 줄은 검사하지 않는다 (규칙을 설명하는 주석에 걸리지 않게)
  const hit = (re, msg) => lines.forEach((l, i) => !/^\s*(\*|\/\/|\/\*)/.test(l) && re.test(l) && problems.push(`${r}:${i + 1} ${msg}`));
  if (r.endsWith("server/queries/portal.ts")) hit(/select\s+\*/i, "거래처 조회에서 select * 금지");
  if (/src\/app\/api\/.+\/route\.ts$/.test(r) && /export async function (POST|PUT|PATCH|DELETE)/.test(s)) {
    const readOnly = /api\/query\/route\.ts$/.test(r);
    if (!readOnly && !s.includes("assertSameOrigin")) problems.push(`${r} 쓰기 API에 assertSameOrigin 없음`);
  }
  if (r.includes("src/lib/engine/")) hit(/Math\.random\(|Date\.now\(/, "계산 엔진에서 Math.random/Date.now 금지 (시드·입력 날짜 사용)");
  hit(/src=["'{`]https?:\/\/|url\(["']?https?:\/\//, "외부 이미지 주소 금지");
  hit(/console\.log\(/, "console.log 금지");
  if (!r.endsWith("server/ready.ts") && !r.includes("server/seed/")) hit(/seedDemo\(/, "seedDemo는 ready.ts(데모 배포 빈 DB)에서만");
  hit(/절감\s*보장|효과\s*보장|\d+\s*%\s*절감\s*효과|혁신\s*기술입니다/, "근거 없는 효과 단정 문구");
}

if (problems.length) {
  console.error(`규칙 위반 ${problems.length}건\n` + problems.map((p) => `  - ${p}`).join("\n"));
  process.exit(1);
}
console.log(`lint: ${files.length}개 파일 · 규칙 7종 통과`);
