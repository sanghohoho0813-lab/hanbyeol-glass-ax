import { defineConfig, devices } from "@playwright/test";

/** 운영(live) 모드 E2E — 빈 DB 최초 설정 · 설정 코드 · 데모 API 차단 · 운영 첫 견적 (데모 데이터 없음) */
const PORT = Number(process.env.E2E_LIVE_PORT ?? 3200);
const DB = process.env.E2E_LIVE_DB ?? `/tmp/hb-e2e-live-${Date.now()}`;

export default defineConfig({
  testDir: "tests/e2e-live",
  timeout: 120_000,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "off", locale: "ko-KR", timezoneId: "Asia/Seoul", ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
  webServer: {
    command: `NEXT_DIST_DIR=.next-e2e-live npx next build && NEXT_DIST_DIR=.next-e2e-live npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: { APP_MODE: "live", DATABASE_URL: process.env.E2E_LIVE_DATABASE_URL ?? `pglite:${DB}`, NODE_ENV: "production", SETUP_CODE: "e2e-setup-code-123" },
  },
});
