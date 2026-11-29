/** 운영 상태 (시스템 경로 — 조회 트랜잭션 밖에서 실행: PGlite 단일 연결 교착 방지) */
import { asSystem, type Actor } from "./context";
import { MIGRATIONS, SECURITY_VERSION } from "./migrations";
import { appMode } from "./mode";

export async function opsStatus(actor: Actor) {
  return asSystem(async (sys) => {
    const mig = await sys.query<{ name: string; applied_at: Date | string }>(`select name, applied_at from schema_migrations order by applied_at`);
    const kind = (await sys.query<{ value: string }>(`select value from system_meta where key = 'deployment_kind'`))[0]?.value ?? null;
    const errors = actor.role === "ceo" ? await sys.query(`select seq, at, source, message from error_log where company_id = $1 or company_id is null order by seq desc limit 30`, [actor.companyId]) : [];
    const lastBackup = (await sys.query<{ at: Date | string }>(`select at from audit_log where company_id = $1 and command = 'backup.download' order by seq desc limit 1`, [actor.companyId]))[0]?.at ?? null;
    const sessions = await sys.query<{ n: number }>(`select count(*)::int as n from sessions where company_id = $1 and expires_at > now()`, [actor.companyId]);
    const expected = [...MIGRATIONS.map((m) => m.name), SECURITY_VERSION];
    return {
      mode: appMode(),
      dbKind: kind,
      modeOk: !kind || kind === appMode(),
      dbDriver: (process.env.DATABASE_URL ?? "").startsWith("postgres") ? "postgres (Supabase 등)" : "PGlite (로컬 파일·메모리)",
      migrations: mig,
      missing: expected.filter((e) => !mig.some((m) => m.name === e)),
      errors,
      lastBackup,
      activeSessions: Number(sessions[0]?.n ?? 0),
      cronConfigured: !!process.env.CRON_SECRET,
      setupCodeConfigured: !!process.env.SETUP_CODE,
      region: process.env.VERCEL_REGION ?? "local",
    };
  });
}
