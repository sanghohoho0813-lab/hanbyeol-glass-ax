/**
 * 배포 모드·DB 결정 규칙 (데모를 Vercel에 설정 없이 올려도 열리게 하되, 운영·실제 DB에서는 절대 데모로 바뀌지 않게)
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { appMode, ephemeralDemoDb, zeroConfigDemo } from "@/server/mode";
import { ConfigError, databaseUrl } from "@/server/sql";

const KEYS = ["VERCEL", "APP_MODE", "DATABASE_URL", "NODE_ENV", "POSTGRES_URL", "SUPABASE_URL"] as const;
function env(v: Partial<Record<(typeof KEYS)[number], string>>) {
  for (const k of KEYS) vi.stubEnv(k, v[k] ?? "");
}

afterEach(() => vi.unstubAllEnvs());

describe("배포 모드", () => {
  it("Vercel + 아무 설정 없음 → 데모 · 서버 메모리 임시 DB", () => {
    env({ VERCEL: "1", NODE_ENV: "production" });
    expect(zeroConfigDemo()).toBe(true);
    expect(appMode()).toBe("demo");
    expect(databaseUrl()).toBe("pglite:memory");
    expect(ephemeralDemoDb()).toBe(true);
  });

  it("Vercel + APP_MODE=demo + DB 없음 → 임시 DB 데모", () => {
    env({ VERCEL: "1", NODE_ENV: "production", APP_MODE: "demo" });
    expect(appMode()).toBe("demo");
    expect(databaseUrl()).toBe("pglite:memory");
    expect(ephemeralDemoDb()).toBe(true);
  });

  it("Vercel + APP_MODE=live + DB 없음 → 시작 거부 (데모·임시 DB로 바뀌지 않음)", () => {
    env({ VERCEL: "1", NODE_ENV: "production", APP_MODE: "live" });
    expect(appMode()).toBe("live");
    expect(() => databaseUrl()).toThrow(ConfigError);
    expect(ephemeralDemoDb()).toBe(false);
  });

  it("실제 DB가 있는데 APP_MODE가 없으면 거부 (실제 DB에 데모가 붙지 않게)", () => {
    env({ VERCEL: "1", NODE_ENV: "production", DATABASE_URL: "postgres://u:p@db.example:6543/postgres" });
    expect(zeroConfigDemo()).toBe(false);
    expect(() => appMode()).toThrow(ConfigError);
  });

  it("Vercel 밖 운영 서버(Docker·VM)에서 APP_MODE가 없으면 거부", () => {
    env({ NODE_ENV: "production" });
    expect(zeroConfigDemo()).toBe(false);
    expect(() => appMode()).toThrow(ConfigError);
  });

  it("Vercel DB 연동 변수(POSTGRES_URL·SUPABASE_URL)만 있고 DATABASE_URL·APP_MODE가 없으면 임시 데모로 뜨지 않고 거부", () => {
    for (const k of ["POSTGRES_URL", "SUPABASE_URL"] as const) {
      env({ VERCEL: "1", NODE_ENV: "production", [k]: "x" });
      expect(zeroConfigDemo()).toBe(false);
      expect(() => appMode()).toThrow(ConfigError);
      expect(() => databaseUrl()).toThrow(ConfigError);
    }
  });

  it("공유 DB를 쓰는 데모는 임시 DB 안내를 하지 않는다", () => {
    env({ VERCEL: "1", NODE_ENV: "production", APP_MODE: "demo", DATABASE_URL: "postgres://u:p@db.example:6543/postgres" });
    expect(databaseUrl()).toContain("postgres://");
    expect(ephemeralDemoDb()).toBe(false);
  });
});
