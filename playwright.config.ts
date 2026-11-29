import { defineConfig, devices } from "@playwright/test";

/**
 * E2E — 운영 빌드(next start)를 임시 데모 DB로 띄워 실제 화면으로 업무 사이클을 검증한다.
 * 개발 서버(.next)와 분리: NEXT_DIST_DIR=.next-e2e · DB는 테스트마다 새로 만드는 임시 폴더
 */
const PORT = Number(process.env.E2E_PORT ?? 3100);
const DB = process.env.E2E_DB ?? `/tmp/hb-e2e-${Date.now()}`;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "off",
    screenshot: "only-on-failure",
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `NEXT_DIST_DIR=.next-e2e npx next build && NEXT_DIST_DIR=.next-e2e npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    timeout: 300_000,
    reuseExistingServer: !process.env.CI,
    // 실제 Postgres로: E2E_DATABASE_URL=postgres://... (빈 DB)
    env: { APP_MODE: "demo", DATABASE_URL: process.env.E2E_DATABASE_URL ?? `pglite:${DB}`, NODE_ENV: "production" },
  },
});
