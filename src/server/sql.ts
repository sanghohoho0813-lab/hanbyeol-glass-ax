/**
 * 서버 DB 연결 — 같은 SQL을 두 드라이버로 실행한다. (서버 코드에서만 import)
 *   DATABASE_URL=postgres://...    → 운영 (Supabase Postgres, `postgres` 드라이버, Transaction pooler 6543 권장)
 *   DATABASE_URL=pglite:/경로/pg   → 로컬 개발·시연 (PGlite: 폴더에 저장되는 Postgres)
 *   DATABASE_URL=pglite:memory     → 테스트용 메모리 DB
 * DATABASE_URL이 없으면: 개발 환경은 ~/.hanbyeol-glass-ax/pg-<APP_MODE>
 *   Vercel 데모(APP_MODE=demo 또는 아무 설정 없음): 서버 메모리 임시 DB — 데모 데이터만, 서버가 다시 시작되면 처음 상태
 *   운영(APP_MODE=live): 시작 거부 (가상 데이터로 자동 전환하지 않음).
 * 기본 폴더를 프로젝트 밖에 두는 이유: 프로젝트 안에 두면 DB 파일 쓰기를 개발 서버가 코드 변경으로 보고 화면을 계속 새로 고친다.
 */
import os from "node:os";
import path from "node:path";
import { runMigrations } from "./migrations";

export interface Tx {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Tx {
  kind: "pglite" | "postgres";
  transaction<R>(fn: (tx: Tx) => Promise<R>): Promise<R>;
  close(): Promise<void>;
}

const g = globalThis as unknown as { __hbDb?: Promise<Db>; __hbDbUrl?: string; __hbInstance?: string };

/** 이 서버 프로세스의 식별값 (임시 메모리 DB 데모에서 요청들이 같은 서버·같은 DB로 가는지 확인용 — 민감정보 아님) */
export function instanceId(): string {
  g.__hbInstance ??= Math.random().toString(36).slice(2, 10);
  return g.__hbInstance;
}

export class ConfigError extends Error {}

/** Vercel의 DB 연동이 넣는 변수가 있으면 실제 DB를 쓰려던 것 (DATABASE_URL만 빠진 경우) — 임시 데모 DB로 조용히 바꾸지 않는다 */
export function dbIntegrationAttached(): boolean {
  return ["POSTGRES_URL", "POSTGRES_PRISMA_URL", "POSTGRES_URL_NON_POOLING", "SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"].some((k) => !!process.env[k]?.trim());
}

export function databaseUrl(): string {
  const url = process.env.DATABASE_URL?.trim();
  if (url) return url;
  const mode = process.env.APP_MODE?.trim().toLowerCase();
  // Vercel 데모: 공유 DB 없이 올리면 서버 메모리 임시 DB (Vercel 함수는 홈 폴더에 쓸 수 없다). 운영(live)은 절대 이 길로 오지 않는다
  if (process.env.VERCEL && (mode === "demo" || (!mode && !dbIntegrationAttached()))) return "pglite:memory";
  // 운영 서버(Vercel 또는 APP_MODE=live)에서 DB 주소가 빠지면 로컬 파일 DB로 조용히 바꾸지 않는다
  if ((process.env.NODE_ENV === "production" && process.env.VERCEL) || (process.env.NODE_ENV === "production" && process.env.APP_MODE?.trim().toLowerCase() === "live")) {
    throw new ConfigError("DATABASE_URL이 설정되지 않았습니다. 운영 배포에는 Supabase Postgres 연결 문자열이 필요합니다.");
  }
  return `pglite:${path.join(os.homedir(), ".hanbyeol-glass-ax", `pg-${process.env.APP_MODE === "live" ? "live" : "demo"}`)}`;
}

/** 프로세스당 1개 연결(풀)을 재사용하고, 처음 열 때 스키마를 최신으로 맞춘다 */
export function getDb(): Promise<Db> {
  const url = databaseUrl();
  if (!g.__hbDb || g.__hbDbUrl !== url) {
    g.__hbDbUrl = url;
    g.__hbDb = open(url).then(async (db) => {
      await runMigrations(db);
      return db;
    });
    g.__hbDb.catch(() => {
      g.__hbDb = undefined;
    });
  }
  return g.__hbDb;
}

/** 테스트: 다른 DB로 바꿔 끼우기 */
export function setDbForTest(db: Db | null) {
  if (db) {
    g.__hbDb = Promise.resolve(db);
    g.__hbDbUrl = databaseUrl();
  } else {
    g.__hbDb = undefined;
  }
}

export async function open(url: string): Promise<Db> {
  if (url.startsWith("pglite:")) return openPglite(url.slice("pglite:".length));
  return openPostgres(url);
}

/** 테스트 진단용(HB_SQL_DEBUG=1): 실패한 SQL 문장을 오류에 붙인다 — 운영에서는 끔 (SQL이 로그에 남지 않게) */
function debugSql(e: unknown, text: string): never {
  if (process.env.HB_SQL_DEBUG === "1" && e instanceof Error) e.message = `${e.message}\n  SQL: ${text.slice(0, 300)}`;
  throw e;
}

async function openPglite(location: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const inMemory = location === "memory" || location === "";
  if (!inMemory) {
    const { mkdirSync } = await import("node:fs");
    const { dirname, resolve } = await import("node:path");
    mkdirSync(dirname(resolve(location)), { recursive: true });
  }
  const pg = inMemory ? new PGlite() : new PGlite(location);
  await pg.waitReady;
  const run: Tx["query"] = async (text, params) => (await pg.query(text, params as unknown[] | undefined)).rows as never;
  // PGlite는 연결이 1개 — 트랜잭션을 줄 세운다
  let chain: Promise<unknown> = Promise.resolve();
  return {
    kind: "pglite",
    query: (text, params) => {
      const p = chain.then(() => run(text, params));
      chain = p.catch(() => undefined);
      return p as never;
    },
    transaction: (fn) => {
      const p = chain.then(() => pg.transaction(async (tx) => fn({ query: async (t, ps) => (await tx.query(t, ps as unknown[] | undefined).catch((e) => debugSql(e, t))).rows as never })));
      chain = p.catch(() => undefined);
      return p;
    },
    close: () => pg.close(),
  };
}

async function openPostgres(url: string): Promise<Db> {
  const postgres = (await import("postgres")).default;
  // Supabase 트랜잭션 풀러(6543)는 prepared statement 미지원 → prepare: false
  // jsonb: 앱이 JSON.stringify 한 문자열을 넘기므로 문자열은 그대로 보낸다
  const jsonb = { to: 3802, from: [114, 3802], serialize: (x: unknown) => (typeof x === "string" ? x : JSON.stringify(x)), parse: (x: string) => JSON.parse(x) };
  const sql = postgres(url, { prepare: false, max: Number(process.env.DB_POOL_MAX ?? 5), idle_timeout: 20, connect_timeout: 15, types: { jsonb } as never });
  type Runner = { unsafe: (text: string, params?: never[]) => Promise<unknown> };
  const q = (s: Runner): Tx["query"] => (async (text: string, params?: unknown[]) => (await s.unsafe(text, (params ?? []) as never[])) as never) as Tx["query"];
  return {
    kind: "postgres",
    query: q(sql as unknown as Runner),
    transaction: (fn) => sql.begin((tx) => fn({ query: q(tx as unknown as Runner) })) as never,
    close: () => sql.end({ timeout: 5 }),
  };
}
