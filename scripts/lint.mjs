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
 *  8. 편측 강조 테두리 금지 (v5.1 §3 · Q15): 한쪽 면만 두껍거나 색이 다른 테두리, 한쪽 세로·가로 색 띠(절대 위치 요소),
 *     편측 inset 그림자. 표 행 구분선·구조 분리선(1px line 색)·타임라인 선은 허용 — 허용 위치는 `allow-side-border: 이유` 주석으로 기록.
 *     정규식 검사는 1차 방어선일 뿐이다 → 실제 화면의 네 면 테두리 비교는 tests/e2e/08-v51.spec.ts.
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
    else if (/\.(ts|tsx|css)$/.test(f)) files.push(p);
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
  // 8. 편측 강조 테두리
  lines.forEach((l, i) => {
    if (/^\s*(\*|\/\/|\/\*)/.test(l) || /allow-side-border:/.test(l) || /allow-side-border:/.test(lines[i - 1] ?? "")) return;
    const bad =
      // 한쪽 면 두께 (border-l-2, border-t-4, border-s-[3px] …)
      /\bborder-[lrtbse]-(\d|\[)/.test(l) ||
      // 한쪽 면 색 (구조선 색 line·line-strong·투명 외)
      /\bborder-[lrtbse]-(?!line\b|line-strong\b|line\/|transparent\b|\[var\(--t-shell-line\)\])[a-z\[#]/.test(l) ||
      // 편측 inset 그림자
      /shadow-\[inset_-?\d+px_0|box-shadow:\s*inset\s+-?\d+px\s+0\s/.test(l) ||
      // CSS 한쪽 면 3px 이상 또는 색 변수
      /border-(left|right|top|bottom)\s*:\s*([3-9]|\d{2,})px|border-(left|right)\s*:\s*\d+px\s+solid\s+var\(--(t-active|color-active|color-ai|t-primary)/.test(l) ||
      // 절대 위치 얇은 막대 (한쪽 세로·가로 띠)
      (/\babsolute\b/.test(l) && /\b(inset-y-0|inset-x-0|left-0|right-0|top-0|bottom-0)\b/.test(l) && /\b(w|h)-(\[[1-6]px\]|0\.5|1|1\.5)\b/.test(l) && /\bbg-/.test(l));
    if (bad) problems.push(`${r}:${i + 1} 편측 강조 테두리·색 띠 금지 (네 면 같은 테두리나 배경·상태 칩으로) — 구조선이면 allow-side-border 주석으로 사유 기록`);
  });
}

if (problems.length) {
  console.error(`규칙 위반 ${problems.length}건\n` + problems.map((p) => `  - ${p}`).join("\n"));
  process.exit(1);
}
console.log(`lint: ${files.length}개 파일 · 규칙 8종 통과`);
