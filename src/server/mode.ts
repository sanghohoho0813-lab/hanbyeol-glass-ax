/**
 * 배포 모드 — 서버 환경변수 APP_MODE (demo | live)
 * - demo: 영업·시연용. 데모 계정 원클릭 로그인·데모 초기화·시연 바 허용. DB에 DEMO 표시가 있어야 한다.
 * - live: 실제 운영. 최초 설정(빈 DB)부터 시작. 데모 기능은 서버에서 거부.
 * DB의 system_meta.deployment_kind 와 다르면 모든 요청을 거부한다 (운영 DB에 데모 서버가 붙거나 그 반대 방지 · 자동 전환 없음).
 */
import { ConfigError } from "./sql";

export type AppMode = "demo" | "live";

export function appMode(): AppMode {
  const m = process.env.APP_MODE?.trim().toLowerCase();
  if (m === "live" || m === "demo") return m;
  if (process.env.NODE_ENV === "production" && process.env.VERCEL) throw new ConfigError("APP_MODE(demo 또는 live)가 설정되지 않았습니다.");
  return "demo";
}

export const isDemo = () => appMode() === "demo";
