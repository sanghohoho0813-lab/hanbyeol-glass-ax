/**
 * 문서 = 코드 (v5.0 인수인계 문서 drift 방지)
 * PERMISSION_MATRIX · ROUTE_INVENTORY · DATA_DICTIONARY · STATE_MACHINE 의 생성 구역(<!-- GEN:… -->)은
 * 코드·DB에서 만든 내용과 같아야 한다. 다르면 실패 → `npm run docs:gen` 으로 갱신 후 사람이 확인해 커밋.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

const WRITE = process.env.DOCS_WRITE === "1";
const ROOT = process.cwd();
const ROLES = ["ceo", "office", "production", "customer"] as const;
const ROLE_KO: Record<string, string> = { ceo: "대표", office: "사무실(영업)", production: "생산", customer: "거래처" };

function syncBlock(file: string, key: string, content: string) {
  const p = path.join(ROOT, file);
  const s = readFileSync(p, "utf8");
  const re = new RegExp(`(<!-- GEN:${key} -->)[\\s\\S]*?(<!-- /GEN:${key} -->)`);
  expect(re.test(s), `${file}에 GEN:${key} 구역이 없습니다`).toBe(true);
  const next = s.replace(re, (_m, a: string, b: string) => `${a}\n${content}\n${b}`);
  if (WRITE) writeFileSync(p, next);
  else expect(s === next, `${file} GEN:${key} 구역이 코드와 다릅니다 → npm run docs:gen`).toBe(true);
}

const ok = (b: boolean) => (b ? "✓" : "·");

let R: typeof import("@/server/registry");
let Q: typeof import("@/server/queries");
let M: typeof import("@/server/migrations");
let C: typeof import("@/server/context");
let NAV: typeof import("@/components/shell/nav");

beforeAll(async () => {
  R = await import("@/server/registry");
  Q = await import("@/server/queries");
  M = await import("@/server/migrations");
  C = await import("@/server/context");
  NAV = await import("@/components/shell/nav");
}, 120_000);

describe("권한 표 (PERMISSION_MATRIX.md)", () => {
  it("명령·조회의 역할이 코드와 같다", () => {
    const rows = (defs: { name: string; roles: readonly string[]; demoOnly?: boolean }[]) =>
      [
        `| 이름 | ${ROLES.map((r) => ROLE_KO[r]).join(" | ")} | 비고 |`,
        `|---|${ROLES.map(() => ":-:").join("|")}|---|`,
        ...defs
          .slice()
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((d) => `| \`${d.name}\` | ${ROLES.map((r) => ok(d.roles.includes(r))).join(" | ")} | ${d.demoOnly ? "데모 배포 전용" : ""} |`),
      ].join("\n");
    syncBlock("PERMISSION_MATRIX.md", "commands", `명령 ${Object.keys(R.COMMANDS).length}개\n\n${rows(Object.values(R.COMMANDS) as never)}`);
    syncBlock("PERMISSION_MATRIX.md", "queries", `조회 ${Object.keys(Q.QUERIES).length}개\n\n${rows(Object.values(Q.QUERIES) as never)}`);
  });
  it("DB 역할별 표·열 권한이 마이그레이션 상수와 같다", () => {
    const lines = [
      "| 표 | 대표 (hb_app) | 사무실·생산 (hb_staff) | 거래처 (hb_customer) |",
      "|---|---|---|---|",
      ...M.APP_TABLES.filter((t) => t !== "error_log").map((t) => {
        const staff = M.STAFF_DENY_TABLES.includes(t)
          ? "**접근 불가**"
          : t === "audit_log"
            ? "추가만"
            : M.STAFF_HIDDEN_COLUMNS[t]
              ? `읽기(열 제외: ${M.STAFF_HIDDEN_COLUMNS[t].join(", ")})`
              : "읽기·쓰기";
        const prod = M.NO_PRODUCTION.includes(t) ? " · 생산 행 차단" : "";
        const cust = M.INTERNAL_ONLY.includes(t)
          ? M.CUSTOMER_APPEND.includes(t)
            ? "추가만 (읽기 불가)"
            : "**접근 불가**"
          : `${M.CUSTOMER_SCOPED.includes(t) ? "자기 거래처 행만" : "회사 행"}${M.CUSTOMER_HIDDEN_COLUMNS[t] ? ` · 열 제외: ${M.CUSTOMER_HIDDEN_COLUMNS[t].join(", ")}` : ""}`;
        return `| \`${t}\` | 회사 행 전체 | ${staff}${prod} | ${cust} |`;
      }),
    ];
    syncBlock("PERMISSION_MATRIX.md", "db", lines.join("\n"));
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) {
    const p = path.join(dir, f);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

describe("경로 목록 (ROUTE_INVENTORY.md)", () => {
  it("화면·API 경로가 실제 파일과 같다", () => {
    const app = path.join(ROOT, "src/app");
    const files = walk(app).map((f) => path.relative(app, f).split(path.sep).join("/"));
    const toRoute = (f: string) => "/" + f.split("/").slice(0, -1).filter((s) => !/^\(.*\)$/.test(s)).join("/");
    const navItems = [...NAV.NAV.flatMap((g) => g.items), NAV.WHY_ITEM];
    const pages = files
      .filter((f) => f.endsWith("page.tsx"))
      .map(toRoute)
      .map((r) => (r === "/" ? "/" : r.replace(/\/$/, "")))
      .sort();
    const pageRows = pages.map((r) => {
      const nav = navItems.find((n) => n.href === r);
      const who = r.startsWith("/portal") ? "거래처 (내부 대표·사무실은 읽기 전용 미리보기)" : r.startsWith("/ax") ? (nav ? nav.roles.map((x) => ROLE_KO[x]).join(", ") : "내부 (상위 메뉴 권한)") : "누구나 (로그인 전)";
      return `| \`${r}\` | ${nav?.label ?? ""} | ${who} |`;
    });
    const apis = files
      .filter((f) => f.endsWith("route.ts"))
      .map((f) => {
        const src = readFileSync(path.join(app, f), "utf8");
        const methods = [...src.matchAll(/export (?:async )?function (GET|POST|PUT|PATCH|DELETE)/g)].map((m) => m[1]);
        const demo = /demoOnly|appMode\(\) !== "demo"|isDemo\(\)|notFoundUnlessDemo|APP_MODE/.test(src) && f.startsWith("api/demo") ? " · 데모 배포 전용(운영 404)" : "";
        return `| \`${toRoute(f)}\` | ${methods.join(", ")}${demo} |`;
      })
      .sort();
    syncBlock("ROUTE_INVENTORY.md", "pages", [`화면 ${pages.length}개`, "", "| 경로 | 메뉴 | 볼 수 있는 역할 |", "|---|---|---|", ...pageRows].join("\n"));
    syncBlock("ROUTE_INVENTORY.md", "api", [`API ${apis.length}개`, "", "| 경로 | 메서드 |", "|---|---|", ...apis].join("\n"));
  });
});

describe("데이터 사전 · 상태 값 (DATA_DICTIONARY.md · STATE_MACHINE.md)", () => {
  // 기준 DB는 PGlite (실제 Postgres 시험에서는 기본값 표기가 조금 달라 비교하지 않음 — 건너뜀으로 기록)
  it.skipIf(!!process.env.TEST_DATABASE_URL)("표·열·제약이 실제 마이그레이션 결과와 같다", async () => {
    const cols = await C.asSystem((tx) =>
      tx.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
        `select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position`,
      ),
    );
    const checks = await C.asSystem((tx) =>
      tx.query<{ tbl: string; name: string; def: string }>(`select c.conrelid::regclass::text as tbl, c.conname as name, pg_get_constraintdef(c.oid) as def from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'public' and c.contype = 'c' order by 1, 2`),
    );
    const tables = [...M.APP_TABLES];
    const out: string[] = [`표 ${tables.length}개 · 열 ${cols.filter((c) => tables.includes(c.table_name)).length}개 (마이그레이션 ${M.MIGRATIONS.length}개 적용 결과)`, ""];
    for (const t of tables) {
      out.push(`### \`${t}\``, "", "| 열 | 형식 | 비어도 됨 | 기본값 |", "|---|---|:-:|---|");
      for (const c of cols.filter((x) => x.table_name === t)) out.push(`| \`${c.column_name}\` | ${c.data_type} | ${c.is_nullable === "YES" ? "✓" : ""} | ${(c.column_default ?? "").replace(/\|/g, "\\|").slice(0, 60)} |`);
      out.push("");
    }
    syncBlock("DATA_DICTIONARY.md", "tables", out.join("\n").trimEnd());
    // 상태 값: check 제약 중 'in (...)' 목록
    const enums = checks
      .filter((c) => / IN \(|= ANY \(/i.test(c.def) && /status|stage|kind|class|visibility|outcome|via|verdict|decision|channel|role|source/i.test(c.def))
      .map((c) => {
        const col = c.def.match(/\(+([a-z_]+)\s*(?:=|IN)/i)?.[1] ?? "";
        const vals = [...c.def.matchAll(/'([^']+)'/g)].map((m) => m[1]);
        return `| \`${c.tbl}.${col}\` | ${vals.map((v) => `\`${v}\``).join(" · ")} |`;
      });
    syncBlock("STATE_MACHINE.md", "enums", ["| 표.열 | 허용 값 (DB 제약) |", "|---|---|", ...enums].join("\n"));
  });
});

it("Supabase에 붙여넣는 스키마 SQL 파일이 현재 마이그레이션과 같다 (npm run db:sql)", () => {
  const file = readFileSync(path.join(ROOT, "supabase/migrations/001_hanbyeol_glass_ax.sql"), "utf8");
  expect(file.includes(M.migrationSqlFile()), "supabase/migrations/001_hanbyeol_glass_ax.sql 이 오래되었습니다 → npm run db:sql").toBe(true);
  for (const m of M.MIGRATIONS) expect(file).toContain(`-- ${m.name}`);
});

it("생성 구역을 가진 문서 4종이 있다", () => {
  for (const f of ["PERMISSION_MATRIX.md", "ROUTE_INVENTORY.md", "DATA_DICTIONARY.md", "STATE_MACHINE.md"]) expect(existsSync(path.join(ROOT, f)), f).toBe(true);
});
