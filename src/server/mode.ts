/**
 * 배포 모드 — 서버 환경변수 APP_MODE (demo | live)
 * - demo: 영업·시연용. 데모 계정 원클릭 로그인·데모 초기화·시연 바 허용. DB에 DEMO 표시가 있어야 한다.
 * - live: 실제 운영. 최초 설정(빈 DB)부터 시작. 데모 기능은 서버에서 거부.
 * DB의 system_meta.deployment_kind 와 다르면 모든 요청을 거부한다 (운영 DB에 데모 서버가 붙거나 그 반대 방지 · 자동 전환 없음).
 */
import { ConfigError, dbIntegrationAttached } from "./sql";

export type AppMode = "demo" | "live";

export function appMode(): AppMode {
  const m = process.env.APP_MODE?.trim().toLowerCase();
  if (m === "live" || m === "demo") return m;
  if (zeroConfigDemo()) return "demo";
  // 운영 빌드(next start)에서는 어느 서버든 배포 종류를 반드시 정해야 한다 — 빠뜨려서 데모로 뜨지 않게 (Vercel 밖 Docker·VM 포함)
  if (process.env.NODE_ENV === "production") throw new ConfigError("APP_MODE(demo 또는 live)가 설정되지 않았습니다.");
  return "demo";
}

export const isDemo = () => appMode() === "demo";

/**
 * Vercel에 환경변수 없이 올린 경우 (APP_MODE·DATABASE_URL 둘 다 없음) → 데모만 허용
 * - 연결된 실제 DB가 없으므로 운영 데이터가 있을 수 없다 → 데모 기능을 열어도 운영 데이터 노출이 없다
 * - DB는 서버 메모리의 임시 DB (sql.ts) — 서버가 다시 시작되면 처음 데모 상태로 돌아간다
 * - DATABASE_URL이 있으면 이 규칙을 쓰지 않는다 (실제 DB에 데모가 붙는 것을 막기 위해 APP_MODE를 반드시 요구)
 */
export function zeroConfigDemo(): boolean {
  // DB 연동(예: Vercel의 Supabase·Postgres 연동이 넣는 POSTGRES_URL·SUPABASE_URL)이 붙어 있으면 실제 DB를 쓰려던 것 → 조용히 데모로 뜨지 않는다
  return !!process.env.VERCEL && !process.env.APP_MODE?.trim() && !process.env.DATABASE_URL?.trim() && !dbIntegrationAttached();
}

/** 데모가 서버 메모리 임시 DB에서 도는 중인지 (화면에 정직하게 알린다) */
export function ephemeralDemoDb(): boolean {
  return !!process.env.VERCEL && !process.env.DATABASE_URL?.trim() && isDemo();
}

