/**
 * 시스템 경로 (소유자 권한): 배포 모드 확인 · 최초 설정 · 자동 접수 · 오류 기록
 */
import { createHash } from "node:crypto";
import { DEMO_COST_PARAMS, DEMO_FACTORY_CONFIG, DEMO_MATERIALS, DEMO_SHEET_SKUS } from "@/lib/engine/config";
import { AppError } from "@/lib/shared/errors";
import type { DataClass } from "@/lib/shared/roles";
import { hashPassword, normalizeEmail, passwordProblem } from "./auth";
import { asSystem, type Actor } from "./context";
import { executeCommand, insertRow, newId } from "./kernel";
import { appMode, type AppMode } from "./mode";
import type { Tx } from "./sql";

let modeChecked: { at: number; ok: boolean } | null = null;

/** DB에 기록된 배포 종류와 서버 APP_MODE가 같은지 (다르면 모든 요청 거부, 자동 전환 없음) */
export async function assertDeployment(): Promise<AppMode> {
  const mode = appMode();
  if (modeChecked && modeChecked.ok && Date.now() - modeChecked.at < 60_000) return mode;
  const kind = await asSystem(async (tx) => (await tx.query<{ value: string }>(`select value from system_meta where key = 'deployment_kind'`))[0]?.value);
  if (kind && kind !== mode) {
    modeChecked = { at: Date.now(), ok: false };
    throw new AppError("MODE_MISMATCH", kind === "live" ? "이 DB는 운영(LIVE) DB입니다. 데모 서버로는 열 수 없습니다." : "이 DB는 데모(DEMO) DB입니다. 운영 서버에 연결할 수 없습니다. DATABASE_URL을 확인해주세요.");
  }
  modeChecked = { at: Date.now(), ok: true };
  return mode;
}

export function resetModeCache() {
  modeChecked = null;
}

export async function companyCount(tx: Tx): Promise<number> {
  return Number((await tx.query<{ n: number }>(`select count(*)::int as n from companies`))[0].n);
}

export async function isSetupDone(): Promise<boolean> {
  return asSystem(async (tx) => (await companyCount(tx)) > 0);
}

export interface SetupInput {
  companyName: string;
  bizNo?: string;
  ceoName: string;
  email: string;
  password: string;
}

/** 회사 기본 자료: 재질·원판 규격(데모 설정값 — 운영 전 수정)·제조조건 v1(가설)·원가설정 v1·설비 */
export async function seedCompanyMasters(tx: Tx, companyId: string, createdBy: string | null) {
  for (const m of DEMO_MATERIALS) await insertRow(tx, "materials", { id: m.id, company_id: companyId, code: m.code, name: m.name, base: m.base, thickness_mm: m.thicknessMm, coated: m.coated, active: true });
  for (const s of DEMO_SHEET_SKUS) await insertRow(tx, "sheet_skus", { id: s.id, company_id: companyId, material_id: s.materialId, width_mm: s.widthMm, height_mm: s.heightMm, unit_cost: s.unitCost, active: true });
  await insertRow(tx, "factory_configs", { id: newId("fcf"), company_id: companyId, version_no: 1, status: "HYPOTHESIS", config: DEMO_FACTORY_CONFIG, active: true, note: "초기 데모 설정값 — 실제 설비 규격·승인 제조조건으로 교체 필요", created_by: createdBy });
  await insertRow(tx, "cost_params", { id: newId("cpr"), company_id: companyId, version_no: 1, source: "DEMO_DEFAULT", base_source: "DEMO_DEFAULT", params: DEMO_COST_PARAMS, active: true, note: "초기 데모 원가 설정 — 실제 원가표로 교체 필요", created_by: createdBy });
  const eq: [string, string, string, Record<string, unknown>][] = [
    ["CUT-01", "자동 재단기", "CUT", { maxSheet: "3660×2440" }],
    ["EDGE-01", "직선 연마기", "EDGE", {}],
    ["DRILL-01", "드릴·따내기", "DRILL", {}],
    ["TEMP-01", "강화로", "TEMPER", { bed: `${DEMO_FACTORY_CONFIG.furnace.bedWidthMm}×${DEMO_FACTORY_CONFIG.furnace.bedLengthMm}` }],
    ["LAM-01", "접합 라인·오토클레이브", "LAMINATE", { areaM2: DEMO_FACTORY_CONFIG.laminating.autoclaveAreaM2 }],
  ];
  for (const [code, name, stage, spec] of eq) await insertRow(tx, "equipment", { id: newId("eqp"), company_id: companyId, code, name, stage, spec, config_status: "HYPOTHESIS" });
}

/** 빈 운영 DB 최초 설정 (회사가 하나도 없을 때 1번만) */
export async function setupCompany(input: SetupInput, dataClass: DataClass = "LIVE"): Promise<{ companyId: string; memberId: string }> {
  const email = normalizeEmail(input.email);
  if (!email) throw new AppError("VALIDATION", "이메일 형식이 올바르지 않습니다.", { fieldErrors: { email: "이메일 형식이 올바르지 않습니다." } });
  const pw = passwordProblem(input.password);
  if (pw) throw new AppError("VALIDATION", pw, { fieldErrors: { password: pw } });
  if (!input.companyName?.trim() || !input.ceoName?.trim()) throw new AppError("VALIDATION", "회사명과 대표 이름을 입력해주세요.");
  const hash = await hashPassword(input.password);
  return asSystem(async (tx) => {
    await tx.query(`select pg_advisory_xact_lock(7240513)`);
    if ((await companyCount(tx)) > 0) throw new AppError("STATE", "이미 설정이 끝난 시스템입니다.");
    const mode = appMode();
    await tx.query(`insert into system_meta (key, value) values ('deployment_kind', $1) on conflict (key) do nothing`, [mode]);
    const kind = (await tx.query<{ value: string }>(`select value from system_meta where key = 'deployment_kind'`))[0].value;
    if (kind !== mode) throw new AppError("MODE_MISMATCH", "DB 배포 종류와 서버 모드가 다릅니다.");
    const companyId = newId("co");
    await insertRow(tx, "companies", { id: companyId, name: input.companyName.trim(), biz_no: input.bizNo?.trim() ?? "", settings: { quoteValidityDays: 14, followUpDays: 3, mergeWindowDays: 5 }, data_class: dataClass });
    const memberId = newId("mem");
    await insertRow(tx, "members", { id: memberId, company_id: companyId, email, name: input.ceoName.trim(), title: "대표", role: "ceo", password_hash: hash, data_class: dataClass });
    await seedCompanyMasters(tx, companyId, memberId);
    resetModeCache();
    return { companyId, memberId };
  });
}

/** 고객 요청 자동 접수: 시스템 사용자(사무실 권한)로 견적 엔진 실행 → 초안 견적. 실패해도 요청은 남는다 */
/** intakeKey: 원 요청의 멱등키 — 같은 요청을 다시 보내도(재시도) 자동 계산은 한 번만 */
export async function autoIntake(companyId: string, rfqId: string, intakeKey: string, isDemo: boolean, now?: Date) {
  const { computeQuote, SYSTEM_MEMBER } = await import("./domain/sales");
  const cls = await asSystem(async (tx) => (await tx.query<{ data_class: DataClass; settings: { practiceMode?: boolean } }>(`select data_class, settings from companies where id = $1`, [companyId]))[0]);
  const { dataClassOf } = await import("./auth");
  const actor: Actor = { memberId: SYSTEM_MEMBER, companyId, role: "office", customerId: null, name: "자동 접수", email: "", title: "시스템", dataClass: dataClassOf(cls.data_class, cls.settings), mustChangePassword: false };
  try {
    return await executeCommand(computeQuote, actor, { rfqId }, { idemKey: `auto-intake:${rfqId}:${createHash("sha256").update(intakeKey).digest("hex").slice(0, 32)}`, requestId: `auto:${rfqId}`, isDemo, now });
  } catch (e) {
    await logError(companyId, "auto-intake", e, { rfqId });
    return null;
  }
}

export async function logError(companyId: string | null, source: string, e: unknown, detail: Record<string, unknown> = {}) {
  try {
    await asSystem((tx) => tx.query(`insert into error_log (company_id, source, message, detail) values ($1, $2, $3, $4)`, [companyId, source, String((e as Error)?.message ?? e).slice(0, 500), JSON.stringify({ ...detail, stack: String((e as Error)?.stack ?? "").slice(0, 1500) })]));
  } catch {
    // 오류 기록 실패는 무시 (본 요청을 막지 않음)
  }
}
