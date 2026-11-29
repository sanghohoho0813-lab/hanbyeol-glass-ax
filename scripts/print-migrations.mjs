#!/usr/bin/env node
/**
 * Supabase SQL Editor에 붙여넣을 전체 스키마 SQL (멱등) 출력·저장
 *   npm run db:sql              → supabase/migrations/001_hanbyeol_glass_ax.sql 갱신
 *   npm run db:sql -- --stdout  → 화면 출력
 * 서버는 처음 연결할 때 같은 SQL을 자동 적용하므로, 이 파일은 수동 적용·검토용이다.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const mod = await import(pathToFileURL(path.join(root, "src/server/migrations.ts")).href);
const sql = `-- HANBYEOL GLASS AX — 전체 스키마 · 행 보안(RLS) · 역할(hb_app)\n-- 생성: npm run db:sql (src/server/migrations.ts 기준, 직접 수정 금지)\n-- 멱등: 여러 번 실행해도 안전 (create if not exists · drop policy if exists)\n\n${mod.migrationSqlFile()}`;
if (process.argv.includes("--stdout")) process.stdout.write(sql);
else {
  const out = path.join(root, "supabase/migrations/001_hanbyeol_glass_ax.sql");
  writeFileSync(out, sql);
  console.log(`저장: ${path.relative(root, out)} (${sql.length.toLocaleString()} bytes)`);
}
