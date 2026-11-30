#!/usr/bin/env node
/**
 * v5.2 Q24 — 실제 배포 환경이 로컬에서 검증한 코드와 같은지 대조 (읽기만 · 배포 설정을 바꾸지 않음)
 * 사용: npm run verify:deploy -- [배포 주소] [--wait 300]
 *  1) /api/health 의 commit 이 로컬 HEAD 와 같은지 (Vercel이 새 커밋을 배포할 때까지 --wait 초 동안 다시 확인)
 *  2) 주요 화면·정적 파일이 200 인지 (/ax · /portal · 제품 사진)
 */
import { execSync } from "node:child_process";

const args = process.argv.slice(2);
const base = (args.find((a) => a.startsWith("http")) ?? process.env.DEPLOY_URL ?? "https://hanbyeol-glass-ax.vercel.app").replace(/\/$/, "");
const wi = args.indexOf("--wait");
const waitSec = wi >= 0 ? Number(args[wi + 1] ?? 300) : 0;
const head = execSync("git rev-parse HEAD").toString().trim();

async function health() {
  const r = await fetch(`${base}/api/health`, { headers: { "cache-control": "no-cache" } });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

const t0 = Date.now();
let h = await health();
while (h.body.commit !== head && Date.now() - t0 < waitSec * 1000) {
  process.stdout.write(`배포 대기: 배포 ${String(h.body.commit ?? "없음").slice(0, 7)} ≠ 로컬 ${head.slice(0, 7)} …\n`);
  await new Promise((r) => setTimeout(r, 15000));
  h = await health();
}
const rows = [];
rows.push(["health 200", h.status === 200, `status ${h.status} · mode ${h.body.mode}`]);
rows.push(["배포 커밋 = 로컬 HEAD", h.body.commit === head, `배포 ${String(h.body.commit ?? "없음").slice(0, 12)} · 로컬 ${head.slice(0, 12)}`]);
for (const p of ["/ax", "/portal", "/products/tempered-480.webp", "/products/laminated-960.webp"]) {
  const r = await fetch(base + p, { redirect: "manual" });
  rows.push([`GET ${p}`, r.status === 200, `status ${r.status}`]);
}
for (const [name, ok, note] of rows) console.log(`${ok ? "PASS" : "FAIL"}  ${name}  (${note})`);
const fail = rows.filter((r) => !r[1]).length;
console.log(fail ? `\n${fail}건 실패 — 배포 환경이 로컬 검증 코드와 다릅니다` : "\n배포 환경 = 로컬 검증 코드");
process.exit(fail ? 1 : 0);
