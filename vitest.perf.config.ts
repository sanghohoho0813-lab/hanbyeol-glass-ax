import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

/** 대량 데이터 측정 전용 (npm run perf) — 일반 시험(npm test)에는 들어가지 않는다 */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["tests/perf/**/*.perf.ts"], environment: "node", testTimeout: 600_000, hookTimeout: 600_000, pool: "forks" },
});
