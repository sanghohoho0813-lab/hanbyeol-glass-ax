/**
 * 설정 없는 Vercel 데모(서버 메모리 임시 DB): 서버가 여러 대로 나뉘어도
 * - 데모 데이터 id가 같고 (한 서버에서 받은 계정 id로 다른 서버에 로그인 가능)
 * - 한 서버에서 만든 데모 세션을 다른 서버가 인정한다 (같은 계정 · 같은 권한)
 * - 서명이 틀리거나 만료된 토큰, 공유 DB 데모·운영에서는 인정하지 않는다
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

process.env.DATABASE_URL = "";
process.env.APP_MODE = "";
process.env.VERCEL = "1";

let S: typeof import("@/server/sql");
let A: typeof import("@/server/auth");
let C: typeof import("@/server/context");
let R: typeof import("@/server/ready");
let Sys: typeof import("@/server/system");
let M: typeof import("@/server/migrations");

async function freshServer() {
  const db = await S.open("pglite:memory");
  await M.runMigrations(db);
  S.setDbForTest(db);
  Sys.resetModeCache();
  await R.ensureReady();
  return db;
}
const ids = () => C.asSystem((tx) => tx.query<{ id: string; role: string }>(`select id, role from members order by id`));
const keyIds = () =>
  C.asSystem(async (tx) => ({
    customers: (await tx.query<{ id: string }>(`select id from customers order by id`)).map((r) => r.id),
    orders: (await tx.query<{ id: string; case_no: string }>(`select id, case_no from orders order by id`)).map((r) => `${r.id}:${r.case_no}`),
    rfqs: (await tx.query<{ id: string }>(`select id from rfqs order by id`)).map((r) => r.id),
  }));

beforeAll(async () => {
  S = await import("@/server/sql");
  A = await import("@/server/auth");
  C = await import("@/server/context");
  R = await import("@/server/ready");
  Sys = await import("@/server/system");
  M = await import("@/server/migrations");
}, 60_000);

afterAll(() => {
  delete process.env.VERCEL;
});

describe("임시 DB 데모 — 서버가 나뉘어도 같은 데모", () => {
  it("두 서버가 같은 데모 id를 만들고, 한 서버의 데모 세션을 다른 서버가 인정한다", async () => {
    const { ephemeralDemoDb, appMode } = await import("@/server/mode");
    expect(appMode()).toBe("demo");
    expect(ephemeralDemoDb()).toBe(true);

    await freshServer();
    const m1 = await ids();
    const k1 = await keyIds();
    const ceo = m1.find((m) => m.role === "ceo")!;
    const cust = m1.find((m) => m.role === "customer")!;
    const s1 = await A.demoLogin(ceo.id, "test");
    expect(s1.token.startsWith("dm.")).toBe(true);
    const c1 = await A.demoLogin(cust.id, "test");
    expect((await A.actorFromToken(s1.token))?.memberId).toBe(ceo.id);

    // 두 번째 서버 (다른 임시 DB)
    await freshServer();
    expect(await ids()).toEqual(m1);
    expect(await keyIds()).toEqual(k1);
    const a = await A.actorFromToken(s1.token);
    expect(a?.memberId).toBe(ceo.id);
    expect(a?.role).toBe("ceo");
    const b = await A.actorFromToken(c1.token);
    expect(b?.role).toBe("customer");
    expect(b?.customerId).toBeTruthy();

    // 서명 위조·만료는 거부
    const forged = s1.token.replace(ceo.id, cust.id);
    expect(await A.actorFromToken(forged)).toBeNull();
    const parts = s1.token.split(".");
    expect(await A.actorFromToken(`dm.${parts[1]}.${Date.now() - 1000}.${parts[3]}`)).toBeNull();
  }, 600_000);

  it("만료를 멀리 적은 서명 토큰은 거부 (발급 기간 14일 + 하루)", async () => {
    await freshServer();
    const ceo = (await ids()).find((m) => m.role === "ceo")!;
    const s = await A.demoLogin(ceo.id, "test");
    const [, mid] = s.token.split(".");
    // 같은 키로 만든 것처럼 보이게 만들 수 없으므로, 서명은 맞고 만료만 먼 토큰을 직접 만든다 (테스트 환경의 키 = "local")
    const { createHash, createHmac } = await import("node:crypto");
    const key = createHash("sha256").update("hb-demo-session|local").digest("base64url");
    const far = Date.now() + 365 * 86_400_000;
    const body = `dm.${mid}.${far}`;
    const tok = `${body}.${createHmac("sha256", key).update(body).digest("base64url").slice(0, 32)}`;
    expect(await A.actorFromToken(tok)).toBeNull();
    const near = Date.now() + 86_400_000;
    const body2 = `dm.${mid}.${near}`;
    const tok2 = `${body2}.${createHmac("sha256", key).update(body2).digest("base64url").slice(0, 32)}`;
    expect((await A.actorFromToken(tok2))?.memberId).toBe(ceo.id);
  }, 600_000);

  it("백업 복원: 예전 버전에 없던 표 외의 표가 빠진 백업은 거부 (잘린·편집된 백업)", async () => {
    await freshServer();
    const B = await import("@/server/backup");
    const companyId = (await C.asSystem((tx) => tx.query<{ id: string }>(`select id from companies limit 1`)))[0].id;
    const full = await B.dumpCompany(companyId);
    expect(() => B.unpackBackup(B.packBackup(full))).not.toThrow();
    const strip = (t: string) => {
      const b = JSON.parse(JSON.stringify(full));
      delete b.tables[t];
      delete b.counts[t];
      delete b.sha256[t];
      return B.packBackup(b);
    };
    expect(() => B.unpackBackup(strip("payments"))).toThrow(/표가 없습니다: payments/);
    expect(() => B.unpackBackup(strip("audit_log"))).toThrow(/표가 없습니다/);
    expect(() => B.unpackBackup(strip("ai_action_log"))).not.toThrow();
  }, 600_000);

  it("공유 DB 데모·운영에서는 서명 토큰을 인정하지 않는다 (DB 세션만)", async () => {
    await freshServer();
    const ceo = (await ids()).find((m) => m.role === "ceo")!;
    const s = await A.demoLogin(ceo.id, "test");
    // 공유 DB를 쓰는 데모로 바꾼다 (같은 메모리 DB 주소를 명시 — Vercel 표시 없음 → 임시 DB 데모가 아님)
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("DATABASE_URL", "pglite:memory");
    vi.stubEnv("APP_MODE", "demo");
    const { ephemeralDemoDb } = await import("@/server/mode");
    expect(ephemeralDemoDb()).toBe(false);
    try {
      // 이 DB에는 세션 행이 있으므로 그대로 인정되지만, 새 서버(세션 행 없음)에서는 서명만으로 들어갈 수 없어야 한다
      await C.asSystem((tx) => tx.query(`delete from sessions`));
      expect(await A.actorFromToken(s.token)).toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  }, 600_000);
});
