/**
 * 백업·복원 (회사 전체 데이터 JSON + gzip)
 * - 백업: 회사 행이 있는 모든 업무 표 (세션·명령 중복기록·오류기록 제외) + 표별 행 수·SHA-256
 * - 복원: 빈 DB에서만 (최초 설정 대신). 같은 배포 종류(LIVE/DEMO)만, 체크섬 확인 후 한 트랜잭션으로 넣고 일련번호 재설정
 */
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { AppError } from "@/lib/shared/errors";
import { asSystem } from "./context";
import { COST_BASE_BACKFILL, MIGRATIONS, SECURITY_VERSION } from "./migrations";
import { appMode } from "./mode";
import type { Tx } from "./sql";
import { companyCount, resetModeCache } from "./system";

export const BACKUP_TABLES = [
  "companies",
  "customers",
  "customer_contacts",
  "members",
  "counters",
  "materials",
  "sheet_skus",
  "factory_configs",
  "cost_params",
  "equipment",
  "equipment_events",
  "sheet_orders",
  "sheet_lots",
  "inventory_moves",
  "remnants",
  "rfqs",
  "rfq_lines",
  "quotes",
  "quote_lines",
  "quote_costings",
  "orders",
  "order_lines",
  "cut_plans",
  "cut_plan_items",
  "furnace_loads",
  "furnace_load_items",
  "production_jobs",
  "production_results",
  "inspections",
  "rework_orders",
  "shipments",
  "invoices",
  "payments",
  "order_closeouts",
  "calibration_proposals",
  "inquiries",
  "inquiry_messages",
  "crm_activities",
  "files",
  "domain_events",
  "proof_events",
  "coach_missions",
  "kpi_baselines",
  "import_batches",
  "file_access_log",
  // 업무 이벤트를 실증에 반영했는지 기록 — 빠지면 복원 뒤 모든 이벤트를 다시 처리해 증거가 중복된다
  "evidence_processed",
  "ai_action_log",
  "improvement_actions",
  "notifications",
  "notification_reads",
  "audit_log",
] as const;

const GENERATED: Record<string, string[]> = { companies: ["company_id"], customers: ["customer_id"] };
const IDENTITY = new Set(["domain_events", "audit_log", "file_access_log", "ai_action_log"]);
const ORDER_BY: Record<string, string> = { production_results: "recorded_at", inspections: "inspected_at", domain_events: "seq", audit_log: "seq", inventory_moves: "created_at", evidence_processed: "seq", ai_action_log: "seq" };

function encode(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString();
  if (v instanceof Uint8Array) return { $b64: Buffer.from(v).toString("base64") };
  if (typeof v === "bigint") return Number(v);
  return v;
}

export interface BackupFile {
  format: "hanbyeol-glass-ax-backup";
  version: 1;
  createdAt: string;
  mode: string;
  company: { id: string; name: string; dataClass: string };
  migrations: string[];
  tables: Record<string, Record<string, unknown>[]>;
  counts: Record<string, number>;
  sha256: Record<string, string>;
}

export async function dumpCompany(companyId: string): Promise<BackupFile> {
  return asSystem(async (tx) => {
    const co = (await tx.query<{ id: string; name: string; data_class: string }>(`select id, name, data_class from companies where id = $1`, [companyId]))[0];
    if (!co) throw new AppError("NOT_FOUND", "회사를 찾을 수 없습니다.");
    const tables: BackupFile["tables"] = {};
    const counts: Record<string, number> = {};
    const sums: Record<string, string> = {};
    for (const t of BACKUP_TABLES) {
      const rows = await tx.query<Record<string, unknown>>(`select * from ${t} where ${t === "companies" ? "id" : "company_id"} = $1 ${ORDER_BY[t] ? `order by ${ORDER_BY[t]}` : ""}`, [companyId]);
      const skip = GENERATED[t] ?? [];
      tables[t] = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !skip.includes(k)).map(([k, v]) => [k, encode(v)])));
      counts[t] = rows.length;
      sums[t] = createHash("sha256").update(JSON.stringify(tables[t])).digest("hex");
    }
    return { format: "hanbyeol-glass-ax-backup", version: 1, createdAt: new Date().toISOString(), mode: appMode(), company: { id: co.id, name: co.name, dataClass: co.data_class }, migrations: [...MIGRATIONS.map((m) => m.name), SECURITY_VERSION], tables, counts, sha256: sums };
  });
}

export function packBackup(b: BackupFile): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(b)), { level: 6 });
}

/** 백업 형식 v1 이후에 생긴 표 — 예전 백업에는 없어도 된다 */
const LATER_TABLES = new Set(["evidence_processed", "ai_action_log", "improvement_actions", "notifications", "notification_reads", "sheet_orders"]);
/** 이 표들은 처음부터 있었다 — 시험이 '백업 대상 표 = 처음 표 + 나중 표'를 대조한다 (표를 늘리고 여기에 적지 않으면 예전 백업을 못 읽는다) */
export const isLaterTable = (t: string) => LATER_TABLES.has(t);

export function unpackBackup(buf: Uint8Array): BackupFile {
  let b: BackupFile;
  try {
    b = JSON.parse(gunzipSync(buf).toString("utf8"));
  } catch {
    throw new AppError("VALIDATION", "백업 파일을 읽을 수 없습니다 (손상되었거나 다른 형식).");
  }
  if (b.format !== "hanbyeol-glass-ax-backup" || b.version !== 1) throw new AppError("VALIDATION", "HANBYEOL GLASS AX 백업 파일이 아닙니다.");
  for (const t of BACKUP_TABLES) {
    // 이전 버전 백업에는 나중에 생긴 표(LATER_TABLES)만 없을 수 있다 — 그 밖의 표가 빠진 백업은 손상·편집으로 보고 거부
    if (!(t in b.tables) && b.counts[t] === undefined && b.sha256[t] === undefined) {
      if (LATER_TABLES.has(t)) continue;
      throw new AppError("VALIDATION", `백업에 표가 없습니다: ${t} (파일이 잘렸거나 편집됨)`);
    }
    const rows = b.tables[t] ?? [];
    if (rows.length !== b.counts[t]) throw new AppError("VALIDATION", `백업 행 수 불일치: ${t}`);
    if (createHash("sha256").update(JSON.stringify(rows)).digest("hex") !== b.sha256[t]) throw new AppError("VALIDATION", `백업 무결성 확인 실패: ${t} (파일이 수정되었거나 손상됨)`);
  }
  return b;
}

function decode(v: unknown): unknown {
  if (v && typeof v === "object" && !Array.isArray(v) && "$b64" in (v as Record<string, unknown>)) return Buffer.from(String((v as { $b64: string }).$b64), "base64");
  if (v !== null && typeof v === "object") return JSON.stringify(v);
  return v;
}

async function insertAll(tx: Tx, table: string, rows: Record<string, unknown>[]) {
  // 백업 파일의 열 이름은 이 DB에 실제로 있는 열만 허용 (파일로 SQL을 만들 수 없게)
  const known = new Set((await tx.query<{ c: string }>(`select column_name as c from information_schema.columns where table_schema = 'public' and table_name = $1`, [table])).map((x) => x.c));
  for (const r of rows) {
    const cols = Object.keys(r);
    for (const c of cols) if (!known.has(c) || !/^[a-z_][a-z0-9_]*$/.test(c)) throw new AppError("VALIDATION", `백업 파일에 알 수 없는 열이 있습니다: ${table}.${c.slice(0, 40)}`);
    await tx.query(`insert into ${table} (${cols.join(", ")}) ${IDENTITY.has(table) ? "overriding system value" : ""} values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, cols.map((c) => decode(r[c])));
  }
}

/** 빈 DB에 백업 복원 — 실패하면 전부 되돌림 */
export async function restoreBackup(b: BackupFile): Promise<{ companyId: string; counts: Record<string, number> }> {
  const mode = appMode();
  if ((b.company.dataClass === "DEMO") !== (mode === "demo")) throw new AppError("MODE_MISMATCH", b.company.dataClass === "DEMO" ? "데모 백업은 운영 배포에 복원할 수 없습니다." : "운영 백업은 데모 배포에 복원할 수 없습니다.");
  await asSystem(async (tx) => {
    await tx.query(`select pg_advisory_xact_lock(7240513)`);
    if ((await companyCount(tx)) > 0) throw new AppError("STATE", "이미 데이터가 있는 DB에는 복원할 수 없습니다 (빈 DB에서만).");
    await tx.query(`insert into system_meta (key, value) values ('deployment_kind', $1) on conflict (key) do update set value = excluded.value`, [mode]);
    for (const t of BACKUP_TABLES) await insertAll(tx, t, b.tables[t] ?? []);
    for (const t of IDENTITY) await tx.query(`select setval(pg_get_serial_sequence('${t}', 'seq'), greatest((select coalesce(max(seq), 0) from ${t}), 1))`);
    // 실증 반영 기록이 없는 이전 백업: 복원한 업무 이벤트는 이미 증거에 반영된 것으로 표시 (다시 처리해 증거가 중복되지 않게)
    if (!("evidence_processed" in b.tables)) await tx.query(`insert into evidence_processed (company_id, seq, processed_at) select company_id, seq, now() - interval '1 day' from domain_events on conflict do nothing`);
    // 원가 설정의 '바탕' 열이 없던 이전 백업: 확인된 원가표가 '확인 전'으로 바뀌지 않게 이전(014)과 같은 규칙으로 채운다
    for (const q of COST_BASE_BACKFILL) await tx.query(q);
  });
  resetModeCache();
  return { companyId: b.company.id, counts: b.counts };
}
