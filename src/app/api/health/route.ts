import { asSystem } from "@/server/context";
import { json } from "@/server/http";
import { appMode, ephemeralDemoDb } from "@/server/mode";
import { instanceId } from "@/server/sql";
import { SECURITY_VERSION, MIGRATIONS } from "@/server/migrations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 공개 상태 확인 (민감정보 없음): DB 연결·마이그레이션·모드 일치 */
export async function GET() {
  const t0 = Date.now();
  try {
    const r = await asSystem(async (tx) => {
      const mig = (await tx.query<{ name: string }>(`select name from schema_migrations`)).map((x) => x.name);
      const kind = (await tx.query<{ value: string }>(`select value from system_meta where key = 'deployment_kind'`))[0]?.value ?? null;
      return { mig, kind };
    });
    const expected = [...MIGRATIONS.map((m) => m.name), SECURITY_VERSION];
    const missing = expected.filter((m) => !r.mig.includes(m));
    const modeOk = !r.kind || r.kind === appMode();
    return json({ ok: missing.length === 0 && modeOk, mode: appMode(), dbKind: r.kind, migrations: { applied: r.mig.length, missing }, modeOk, dbMs: Date.now() - t0, region: process.env.VERCEL_REGION ?? "local", temporaryDemoDb: ephemeralDemoDb(), instance: ephemeralDemoDb() ? instanceId() : undefined }, missing.length || !modeOk ? 503 : 200);
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message ?? e).slice(0, 200) }, 503);
  }
}
