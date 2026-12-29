/** 관리: 사용자·거래처 포털 계정 · 회사 설정 · 제조조건/원가 설정 버전 · 원판 규격 · KPI 기준값 */
import { randomBytes } from "node:crypto";
import { COST_POLICY_KEYS, DEMO_COST_PARAMS, DEMO_FACTORY_CONFIG } from "@/lib/engine/config";
import { missingCompanyInfo, pickCompanyInfo } from "@/lib/shared/companyInfo";
import { AppError, stateError } from "@/lib/shared/errors";
import { v } from "@/lib/shared/v";
import { hashPassword, normalizeEmail } from "../auth";
import { command, insertRow, newId, one, updateVersioned } from "../kernel";
import { rescheduleAll } from "./reschedule";

export function tempPassword(): string {
  const a = randomBytes(12).toString("base64url").replace(/[-_]/g, "");
  return `${a.slice(0, 4)}${a.slice(4, 8).toUpperCase()}${Math.floor(10 + Math.random() * 89)}`;
}

export const createMember = command({
  name: "member.create",
  roles: ["ceo", "office"],
  args: v.obj({ email: v.str({ min: 3, max: 160, label: "이메일" }), name: v.str({ min: 1, max: 40, label: "이름" }), title: v.dflt(v.str({ max: 40 }), ""), role: v.oneOf(["ceo", "office", "production", "customer"] as const, "역할"), customerId: v.opt(v.id("cus_")) }),
}).run(async (cx, a) => {
  if (cx.actor.role === "office" && a.role !== "customer") throw new AppError("FORBIDDEN", "사무실 직원은 거래처 포털 계정만 만들 수 있습니다.");
  const email = normalizeEmail(a.email);
  if (!email) throw new AppError("VALIDATION", "이메일 형식이 올바르지 않습니다.", { fieldErrors: { email: "이메일 형식이 올바르지 않습니다." } });
  if ((a.role === "customer") !== !!a.customerId) throw new AppError("VALIDATION", "거래처 계정은 거래처를 선택해야 하고, 내부 계정은 거래처를 비워야 합니다.");
  if (a.customerId) await one(cx.tx, `select id from customers where id = $1`, [a.customerId], "거래처");
  const temp = tempPassword();
  const id = newId("mem");
  try {
    await insertRow(cx.tx, "members", { id, company_id: cx.actor.companyId, email, name: a.name, title: a.title, role: a.role, customer_id: a.customerId ?? null, password_hash: await hashPassword(temp), must_change_password: true, data_class: cx.dataClass, created_at: cx.now, updated_at: cx.now });
  } catch (e) {
    if (String(e).includes("members_email_key") || String(e).includes("duplicate")) throw new AppError("DUPLICATE", "이미 사용 중인 이메일입니다.");
    throw e;
  }
  await cx.audit("member", id, null, { email, role: a.role, customerId: a.customerId });
  await cx.emit({ type: "MEMBER_CREATED", entityType: "member", entityId: id, customerId: a.customerId ?? null, payload: { role: a.role } });
  return { memberId: id, tempPassword: temp };
});

export const updateMember = command({
  name: "member.update",
  roles: ["ceo", "office"],
  args: v.obj({ memberId: v.id("mem_"), expectedVersion: v.int({ min: 1 }), name: v.opt(v.str({ min: 1, max: 40 })), title: v.opt(v.str({ max: 40 })), active: v.opt(v.bool()), role: v.opt(v.oneOf(["ceo", "office", "production"] as const, "역할")) }),
}).run(async (cx, a) => {
  const m = await one<{ role: string; active: boolean; email: string }>(cx.tx, `select role, active, email from members where id = $1 for update`, [a.memberId], "사용자");
  if (cx.actor.role === "office" && m.role !== "customer") throw new AppError("FORBIDDEN", "사무실 직원은 거래처 계정만 관리할 수 있습니다.");
  if (a.role && m.role === "customer") throw new AppError("VALIDATION", "거래처 계정의 역할은 바꿀 수 없습니다.");
  if (a.memberId === cx.actor.memberId && (a.active === false || (a.role && a.role !== "ceo"))) throw stateError("자기 계정의 대표 권한·사용을 직접 끌 수 없습니다.");
  if (m.role === "ceo" && (a.active === false || (a.role && a.role !== "ceo"))) {
    const ceos = Number((await cx.tx.query<{ n: number }>(`select count(*)::int as n from members where role = 'ceo' and active and id <> $1`, [a.memberId]))[0].n);
    if (ceos < 1) throw stateError("대표 계정은 최소 1개가 사용 중이어야 합니다.");
  }
  await updateVersioned(cx.tx, "members", a.memberId, a.expectedVersion, { name: a.name, title: a.title, active: a.active, role: a.role });
  if (a.active === false) await cx.tx.query(`select 1`); // 세션 정리는 시스템 경로(sessions는 앱 역할 접근 불가) — API 계층에서 처리
  await cx.audit("member", a.memberId, { role: m.role, active: m.active }, a);
  await cx.emit({ type: "MEMBER_UPDATED", entityType: "member", entityId: a.memberId, payload: { active: a.active, role: a.role } });
  return { ok: true, signOut: a.active === false };
});

export const resetPassword = command({ name: "member.resetPassword", roles: ["ceo", "office"], args: v.obj({ memberId: v.id("mem_") }) }).run(async (cx, a) => {
  const m = await one<{ role: string }>(cx.tx, `select role from members where id = $1 for update`, [a.memberId], "사용자");
  if (cx.actor.role === "office" && m.role !== "customer") throw new AppError("FORBIDDEN", "사무실 직원은 거래처 계정만 관리할 수 있습니다.");
  const temp = tempPassword();
  await cx.tx.query(`update members set password_hash = $2, must_change_password = true, failed_logins = 0, locked_until = null, version = version + 1, updated_at = now() where id = $1`, [a.memberId, await hashPassword(temp)]);
  await cx.audit("member", a.memberId, null, { resetPassword: true });
  await cx.emit({ type: "PASSWORD_RESET", entityType: "member", entityId: a.memberId });
  return { tempPassword: temp, signOut: true };
});

export const updateSettings = command({
  name: "settings.update",
  roles: ["ceo"],
  args: v.obj({ companyName: v.opt(v.str({ min: 1, max: 80 })), quoteValidityDays: v.opt(v.int({ min: 3, max: 90, label: "견적 유효기간" })), followUpDays: v.opt(v.int({ min: 1, max: 30, label: "회신 독촉 기준일" })), practiceMode: v.opt(v.bool()), mergeWindowDays: v.opt(v.int({ min: 0, max: 30 })), axOwner: v.opt(v.str({ max: 40, label: "AX Owner" })), replyHours: v.opt(v.int({ min: 1, max: 72, label: "회신 기한(업무시간)" })), intakeAssigneeId: v.opt(v.str({ max: 60, label: "접수 담당자" })) }),
}).run(async (cx, a) => {
  const c = await one<{ name: string; settings: Record<string, unknown> }>(cx.tx, `select name, settings from companies where id = $1 for update`, [cx.actor.companyId]);
  const next = { ...c.settings };
  // "AUTO" = 접수 담당자 지정 해제 (빈 값은 입력 검증에서 '바꾸지 않음'으로 처리되므로 명시 값 사용)
  if (a.intakeAssigneeId && a.intakeAssigneeId !== "AUTO") {
    const m = (await cx.tx.query<{ role: string; active: boolean }>(`select role, active from members where id = $1`, [a.intakeAssigneeId]))[0];
    if (!m || !m.active || !["office", "ceo"].includes(m.role)) throw new AppError("VALIDATION", "접수 담당자는 사용 중인 사무실 직원 또는 대표여야 합니다.");
  }
  for (const k of ["quoteValidityDays", "followUpDays", "practiceMode", "mergeWindowDays", "axOwner", "replyHours"] as const) if (a[k] !== undefined) next[k] = a[k];
  // 자동 배정: 거래처 담당자 → 열린 요청이 적은 사무실 직원 → 대표 순
  if (a.intakeAssigneeId !== undefined) next.intakeAssigneeId = a.intakeAssigneeId === "AUTO" ? null : a.intakeAssigneeId;
  await cx.tx.query(`update companies set name = $2, settings = $3, updated_at = now() where id = $1`, [cx.actor.companyId, a.companyName ?? c.name, JSON.stringify(next)]);
  await cx.audit("company", cx.actor.companyId, { name: c.name, settings: c.settings }, { name: a.companyName ?? c.name, settings: next });
  await cx.emit({ type: "SETTINGS_UPDATED", entityType: "company", entityId: cx.actor.companyId, payload: next });
  return { settings: next };
});

/** 출력 문서(견적서·거래명세서)에 찍히는 회사 정보 — 대표가 직접 입력 (시스템이 값을 만들지 않는다) */
export const updateCompanyInfo = command({
  name: "company.info",
  roles: ["ceo"],
  args: v.obj({
    bizNo: v.dflt(v.str({ max: 20, label: "사업자등록번호" }), ""),
    ceoName: v.dflt(v.str({ max: 40, label: "대표자명" }), ""),
    address: v.dflt(v.str({ max: 160, label: "사업장 주소" }), ""),
    phone: v.dflt(v.str({ max: 30, label: "대표 전화" }), ""),
    fax: v.dflt(v.str({ max: 30, label: "팩스" }), ""),
    email: v.dflt(v.str({ max: 120, label: "대표 이메일" }), ""),
    bizType: v.dflt(v.str({ max: 60, label: "업태" }), ""),
    bizItem: v.dflt(v.str({ max: 60, label: "종목" }), ""),
    bankAccount: v.dflt(v.str({ max: 100, label: "입금 계좌" }), ""),
  }),
}).run(async (cx, a) => {
  const { bizNo, ...rest } = a;
  const digits = bizNo.replace(/\D/g, "");
  if (bizNo.trim() && digits.length !== 10) throw new AppError("VALIDATION", "사업자등록번호는 숫자 10자리입니다.", { fieldErrors: { bizNo: "숫자 10자리로 입력하세요 (예: 000-00-00000)" } });
  const c = await one<{ biz_no: string; info: Record<string, unknown> }>(cx.tx, `select biz_no, info from companies where id = $1 for update`, [cx.actor.companyId]);
  // 이 명령이 다루는 항목만 바꾸고 info의 다른 값은 그대로 둔다
  const info = { ...c.info, ...pickCompanyInfo(rest) };
  const no = digits ? `${digits.slice(0, 3)}-${digits.slice(3, 5)}-${digits.slice(5)}` : "";
  await cx.tx.query(`update companies set biz_no = $2, info = $3, updated_at = now() where id = $1`, [cx.actor.companyId, no, JSON.stringify(info)]);
  await cx.audit("company", cx.actor.companyId, { bizNo: c.biz_no, info: c.info }, { bizNo: no, info });
  await cx.emit({ type: "SETTINGS_UPDATED", entityType: "company", entityId: cx.actor.companyId, payload: { companyInfo: true } });
  return { missing: missingCompanyInfo(no, pickCompanyInfo(info)) };
});

/** 제조조건 새 버전 (대표 승인) — 공장 확인 여부(HYPOTHESIS/CONFIRMED)를 함께 기록 */
/** 제조조건 중 일정 규칙 (묶음 없이 최상위에 있는 근무일 항목) */
const SCHEDULE_KEYS = ["shipLagDays", "purchaseLeadDays", "promiseBufferDays"] as const;

export const updateFactoryConfig = command({
  name: "config.factory",
  planning: "RESCHEDULE",
  roles: ["ceo"],
  args: v.obj({ patch: v.record(v.record(v.num({ min: 0, max: 1_000_000 }), { maxKeys: 40 }), { maxKeys: 20 }), status: v.oneOf(["HYPOTHESIS", "CONFIRMED"] as const, "확인 상태"), note: v.str({ min: 2, max: 500, label: "변경 사유" }) }),
}).run(async (cx, a) => {
  const cur = await one<{ config: Record<string, unknown>; version_no: number }>(cx.tx, `select config, version_no from factory_configs where active order by version_no desc limit 1`, []);
  const merged: Record<string, unknown> = { ...(DEMO_FACTORY_CONFIG as unknown as Record<string, unknown>), ...cur.config };
  for (const [group, vals] of Object.entries(a.patch)) {
    // 일정 규칙은 묶음이 아니라 최상위 숫자 (근무일 0~60)
    if (group === "schedule") {
      for (const [k, val] of Object.entries(vals)) {
        if (!(SCHEDULE_KEYS as readonly string[]).includes(k)) throw new AppError("VALIDATION", `알 수 없는 설정: ${group}.${k}`);
        if (!Number.isInteger(val) || val > 60) throw new AppError("VALIDATION", "근무일은 0~60 사이 정수로 입력해주세요.");
        merged[k] = val;
      }
      continue;
    }
    const g = merged[group];
    if (!g || typeof g !== "object" || Array.isArray(g)) throw new AppError("VALIDATION", `알 수 없는 설정 묶음: ${group}`);
    const next: Record<string, unknown> = { ...(g as Record<string, unknown>) };
    for (const [k, val] of Object.entries(vals)) {
      // "하위.항목" 형식은 한 단계 아래 묶음(예: capacity.CUT.hoursPerDay, sizeLimits.TEMPER.maxLongMm)
      const [sub, item] = k.includes(".") ? k.split(".", 2) : [null, k];
      if (sub) {
        const sg = next[sub];
        if (!sg || typeof sg !== "object" || Array.isArray(sg) || typeof (sg as Record<string, unknown>)[item] !== "number") throw new AppError("VALIDATION", `알 수 없는 설정: ${group}.${k}`);
        next[sub] = { ...(sg as Record<string, unknown>), [item]: val };
      } else {
        if (!(k in next) || typeof next[k] !== "number") throw new AppError("VALIDATION", `알 수 없는 설정: ${group}.${k}`);
        next[k] = val;
      }
    }
    merged[group] = next;
  }
  const version = cur.version_no + 1;
  await cx.tx.query(`update factory_configs set active = false where active`);
  await insertRow(cx.tx, "factory_configs", { id: newId("fcf"), company_id: cx.actor.companyId, version_no: version, status: a.status, config: merged, active: true, note: a.note, created_by: cx.actor.memberId, created_at: cx.now });
  await cx.audit("factory_config", String(version), { version: cur.version_no }, { version, patch: a.patch, status: a.status, note: a.note });
  await cx.emit({ type: "FACTORY_CONFIG_CHANGED", entityType: "factory_config", entityId: String(version), payload: { version, status: a.status } });
  // 작업 시간·휴무일·조달 기간이 바뀌면 모든 주문의 출하 예정일이 달라진다
  const s = await rescheduleAll(cx, "생산 기준 변경");
  return { version, moved: s.impacts.length, late: s.late };
});

export const updateCostParams = command({
  name: "config.cost",
  roles: ["ceo"],
  args: v.obj({ patch: v.record(v.num({ min: 0, max: 100_000_000 }), { maxKeys: 40 }), groups: v.dflt(v.record(v.record(v.num({ min: 0, max: 100_000_000 }), { maxKeys: 20 }), { maxKeys: 10 }), {}), costTableConfirmed: v.dflt(v.bool(), false), note: v.str({ min: 2, max: 500, label: "변경 사유" }) }),
}).run(async (cx, a) => {
  const cur = await one<{ params: Record<string, unknown>; version_no: number; base_source: string | null }>(cx.tx, `select params, version_no, base_source from cost_params where active order by version_no desc limit 1`, []);
  const merged: Record<string, unknown> = { ...(DEMO_COST_PARAMS as unknown as Record<string, unknown>), ...cur.params };
  for (const [k, val] of Object.entries(a.patch)) {
    if (typeof merged[k] !== "number") throw new AppError("VALIDATION", `알 수 없는 원가 항목: ${k}`);
    if (k.endsWith("Rate") && val > 1) throw new AppError("VALIDATION", `${k}는 0~1 사이 비율입니다.`);
    merged[k] = val;
  }
  for (const [g, vals] of Object.entries(a.groups)) {
    if (!merged[g] || typeof merged[g] !== "object") throw new AppError("VALIDATION", `알 수 없는 원가 묶음: ${g}`);
    merged[g] = { ...(merged[g] as Record<string, number>), ...vals };
  }
  // 마진·반올림 같은 회사 정책값만 바꾸면 원가표 확인 상태를 유지한다 · 원가 값을 고치면 다시 확인해야 한다
  const policyOnly = Object.keys(a.groups).length === 0 && Object.keys(a.patch).length > 0 && Object.keys(a.patch).every((k) => COST_POLICY_KEYS.has(k));
  const base = a.costTableConfirmed ? "COST_TABLE" : policyOnly ? (cur.base_source ?? "MANUAL") : "MANUAL";
  const version = cur.version_no + 1;
  await cx.tx.query(`update cost_params set active = false where active`);
  await insertRow(cx.tx, "cost_params", { id: newId("cpr"), company_id: cx.actor.companyId, version_no: version, source: a.costTableConfirmed ? "COST_TABLE" : "MANUAL", base_source: base, params: merged, active: true, note: a.note, created_by: cx.actor.memberId, created_at: cx.now });
  await cx.audit("cost_params", String(version), { version: cur.version_no }, { version, patch: a.patch, groups: a.groups, note: a.note });
  await cx.emit({ type: "COST_PARAMS_CHANGED", entityType: "cost_params", entityId: String(version), payload: { version } });
  return { version };
});

export const upsertSku = command({
  name: "sku.upsert",
  planning: "RESCHEDULE",
  // 원판 규격·기준 단가는 대표만 (단가가 들어 있으므로)
  roles: ["ceo"],
  // priceConfirmed: 실제 매입 단가(거래명세서·견적서)로 확인한 값이면 true — 아니면 가설(데모·추정) 단가로 표시
  args: v.obj({ materialId: v.id(), widthMm: v.int({ min: 300, max: 6000, label: "가로" }), heightMm: v.int({ min: 300, max: 4000, label: "세로" }), unitCost: v.int({ min: 0, max: 10_000_000, label: "장당 단가" }), active: v.dflt(v.bool(), true), priceConfirmed: v.dflt(v.bool(), false) }),
}).run(async (cx, a) => {
  await one(cx.tx, `select id from materials where id = $1`, [a.materialId], "재질");
  const id = `${a.materialId}-${a.widthMm}x${a.heightMm}`;
  const ex = (await cx.tx.query<{ unit_cost: number; active: boolean; price_status: string }>(`select unit_cost, active, price_status from sheet_skus where id = $1`, [id]))[0];
  const status = a.priceConfirmed ? "CONFIRMED" : "HYPOTHESIS";
  if (ex) await cx.tx.query(`update sheet_skus set unit_cost = $2, active = $3, price_status = $4 where id = $1`, [id, a.unitCost, a.active, status]);
  else await insertRow(cx.tx, "sheet_skus", { id, company_id: cx.actor.companyId, material_id: a.materialId, width_mm: a.widthMm, height_mm: a.heightMm, unit_cost: a.unitCost, active: a.active, price_status: status });
  await cx.audit("sheet_sku", id, ex ?? null, a);
  await cx.emit({ type: "SKU_UPDATED", entityType: "sheet_sku", entityId: id, payload: { unitCost: a.unitCost } });
  // 규격을 끄거나 켜면 주문이 쓸 수 있는 원판이 달라진다
  const s = !ex || ex.active !== a.active ? await rescheduleAll(cx, a.active ? "원판 규격 추가" : "원판 규격 사용 중지") : null;
  return { skuId: id, moved: s?.impacts.length ?? 0, late: s?.late ?? [] };
});

export const recordBaseline = command({
  name: "kpi.baseline",
  roles: ["ceo"],
  // scope: 비교 범위 — 원판 사용원가는 재질 코드(예: CL8), 견적 처리시간은 접수 경로(PORTAL·PHONE·EMAIL·KAKAO·VISIT·FAX), 나머지는 ALL(전체)
  args: v.obj({ kpiKey: v.oneOf(["KPI1_SHEET_COST_PER_M2", "KPI2_QUOTE_CONVERSION", "KPI3_QUOTE_LEAD_HOURS", "KPI3B_ON_TIME"] as const, "KPI"), scope: v.dflt(v.str({ min: 2, max: 20, label: "비교 범위" }), "ALL"), periodFrom: v.date(), periodTo: v.date(), value: v.num({ min: 0, max: 100_000_000 }), sampleN: v.int({ min: 1, max: 100000, label: "표본 수" }), method: v.str({ min: 2, max: 300, label: "측정 방법" }), source: v.str({ min: 2, max: 300, label: "출처" }) }),
}).run(async (cx, a) => {
  if (a.periodFrom > a.periodTo) throw new AppError("VALIDATION", "기간이 올바르지 않습니다.");
  const scope = a.scope.trim().toUpperCase() === "ALL" ? "ALL" : a.scope.trim();
  if (scope !== "ALL") {
    const ok =
      a.kpiKey === "KPI1_SHEET_COST_PER_M2"
        ? (await cx.tx.query(`select id from materials where id = $1`, [scope])).length > 0
        : a.kpiKey === "KPI3_QUOTE_LEAD_HOURS"
          ? ["PORTAL", "PHONE", "EMAIL", "KAKAO", "VISIT", "FAX"].includes(scope)
          : false;
    if (!ok) throw new AppError("VALIDATION", a.kpiKey === "KPI1_SHEET_COST_PER_M2" ? "비교 범위는 재질 코드(예: CL8) 또는 ALL입니다." : a.kpiKey === "KPI3_QUOTE_LEAD_HOURS" ? "비교 범위는 접수 경로(PORTAL·PHONE·EMAIL·KAKAO·VISIT·FAX) 또는 ALL입니다." : "이 KPI는 전체(ALL)로만 기록합니다.", { fieldErrors: { scope: "비교 범위를 확인하세요" } });
  }
  const id = newId("kpb");
  await insertRow(cx.tx, "kpi_baselines", { id, company_id: cx.actor.companyId, kpi_key: a.kpiKey, scope, period_from: a.periodFrom, period_to: a.periodTo, value: a.value, sample_n: a.sampleN, method: a.method, source: a.source, data_class: cx.dataClass, recorded_by: cx.actor.memberId, created_at: cx.now });
  await cx.audit("kpi_baseline", id, null, a);
  await cx.emit({ type: "BASELINE_RECORDED", entityType: "kpi_baseline", entityId: id, payload: { kpiKey: a.kpiKey, value: a.value, sampleN: a.sampleN } });
  return { baselineId: id };
});
