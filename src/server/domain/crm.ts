/** 거래처 · 상담/후속 활동 · 문의(고객지원) */
import { AppError, stateError } from "@/lib/shared/errors";
import { v } from "@/lib/shared/v";
import { command, insertRow, newId, nextNumber, one, updateVersioned, type Cx } from "../kernel";
import { DUP_REASON_LABEL, customerDuplicates } from "@/lib/shared/importer";
import { routeRequest } from "./intake";

const SEGMENTS = ["WINDOW", "CONSTRUCTION", "INTERIOR", "INSTALLER", "DISTRIBUTOR", "ETC"] as const;
export const SEGMENT_LABEL: Record<(typeof SEGMENTS)[number], string> = { WINDOW: "창호업체", CONSTRUCTION: "건설사", INTERIOR: "인테리어", INSTALLER: "유리 시공", DISTRIBUTOR: "유통", ETC: "기타" };

const customerFields = {
  name: v.str({ min: 1, max: 80, label: "거래처명" }),
  segment: v.dflt(v.oneOf(SEGMENTS, "업종"), "ETC"),
  bizNo: v.dflt(v.str({ max: 20 }), ""),
  phone: v.dflt(v.str({ max: 30 }), ""),
  email: v.dflt(v.str({ max: 120 }), ""),
  address: v.dflt(v.str({ max: 200 }), ""),
  region: v.dflt(v.str({ max: 40 }), ""),
  grade: v.dflt(v.oneOf(["A", "B", "C"] as const, "등급"), "B"),
  status: v.dflt(v.oneOf(["ACTIVE", "PROSPECT", "INACTIVE"] as const, "상태"), "ACTIVE"),
  paymentTermsDays: v.dflt(v.int({ min: 0, max: 180, label: "결제 조건" }), 30),
  /** 하루 지체상금률(%) — 비우면 '모름' (0 = 지체상금 없음 확인) */
  lateFeePct: v.opt(v.num({ min: 0, max: 5, label: "지체상금률" })),
  note: v.dflt(v.str({ max: 1000 }), ""),
};

/**
 * 거래처 중복 확인: 같은 사업자번호는 같은 회사 → 등록 거부.
 * 이름(㈜·공백 무시)·전화가 같으면 경고 — 확인(confirmDuplicate)하면 등록 (지점·동명이인 업체가 있을 수 있음)
 */
async function assertNoDuplicate(cx: Cx, c: { id?: string; name: string; bizNo: string; phone: string }, confirmed: boolean) {
  const existing = (await cx.tx.query<{ id: string; name: string; biz_no: string; phone: string }>(`select id, name, biz_no, phone from customers`)).map((e) => ({ id: e.id, name: e.name, bizNo: e.biz_no, phone: e.phone }));
  const hits = customerDuplicates(c, existing);
  const matches = hits.map((h) => ({ id: h.id, name: h.name, reason: DUP_REASON_LABEL[h.reason], hard: h.hard }));
  if (hits.some((h) => h.hard)) throw new AppError("DUPLICATE", `같은 사업자번호의 거래처가 이미 있습니다: ${hits.find((h) => h.hard)!.name}`, { matches, fieldErrors: { bizNo: "이미 등록된 사업자번호입니다." } });
  if (hits.length && !confirmed) throw new AppError("DUPLICATE", "비슷한 거래처가 이미 있습니다. 같은 곳인지 확인해주세요.", { matches, confirmArg: "confirmDuplicate" });
}

export const createCustomer = command({ name: "customer.create", roles: ["office", "ceo"], args: v.obj({ ...customerFields, confirmDuplicate: v.dflt(v.bool(), false) }) }).run(async (cx, a) => {
  await assertNoDuplicate(cx, { name: a.name, bizNo: a.bizNo, phone: a.phone }, a.confirmDuplicate);
  const n = await nextNumber(cx.tx, cx.actor.companyId, "customer");
  const id = newId("cus");
  const code = `C${String(n).padStart(4, "0")}`;
  await insertRow(cx.tx, "customers", { id, company_id: cx.actor.companyId, code, name: a.name, segment: a.segment, biz_no: a.bizNo, phone: a.phone, email: a.email, address: a.address, region: a.region, grade: a.grade, status: a.status, payment_terms_days: a.paymentTermsDays, late_fee_pct: a.lateFeePct ?? null, owner_member_id: cx.actor.memberId, note: a.note, data_class: cx.dataClass, created_at: cx.now, updated_at: cx.now });
  await cx.audit("customer", id, null, a);
  await cx.emit({ type: "CUSTOMER_CREATED", entityType: "customer", entityId: id, customerId: id });
  return { customerId: id, code };
});

export const updateCustomer = command({ name: "customer.update", roles: ["office", "ceo"], args: v.obj({ customerId: v.id("cus_"), expectedVersion: v.int({ min: 1 }), ...customerFields }) }).run(async (cx, a) => {
  const before = await one(cx.tx, `select name, segment, grade, status, payment_terms_days, late_fee_pct, phone, email from customers where id = $1`, [a.customerId], "거래처");
  // 수정 시에는 사업자번호 중복만 막는다 (이름·전화 경고는 등록 때)
  const existing = (await cx.tx.query<{ id: string; name: string; biz_no: string; phone: string }>(`select id, name, biz_no, phone from customers where id <> $1`, [a.customerId])).map((e) => ({ id: e.id, name: e.name, bizNo: e.biz_no, phone: e.phone }));
  const hard = customerDuplicates({ id: a.customerId, name: a.name, bizNo: a.bizNo, phone: "" }, existing).find((h) => h.hard);
  if (hard) throw new AppError("DUPLICATE", `같은 사업자번호의 거래처가 이미 있습니다: ${hard.name}`, { fieldErrors: { bizNo: "이미 등록된 사업자번호입니다." } });
  await updateVersioned(cx.tx, "customers", a.customerId, a.expectedVersion, { name: a.name, segment: a.segment, biz_no: a.bizNo, phone: a.phone, email: a.email, address: a.address, region: a.region, grade: a.grade, status: a.status, payment_terms_days: a.paymentTermsDays, late_fee_pct: a.lateFeePct ?? null, note: a.note });
  await cx.audit("customer", a.customerId, before, a);
  await cx.emit({ type: "CUSTOMER_UPDATED", entityType: "customer", entityId: a.customerId, customerId: a.customerId });
  return { ok: true };
});

export const logActivity = command({
  name: "crm.log",
  roles: ["office", "ceo"],
  args: v.obj({ customerId: v.id("cus_"), kind: v.oneOf(["CALL", "VISIT", "EMAIL", "MEETING", "NOTE", "FOLLOWUP"] as const, "활동 종류"), summary: v.str({ min: 2, max: 1000, label: "내용" }), dueOn: v.opt(v.date("후속 예정일")), caseNo: v.opt(v.str({ max: 30 })), done: v.dflt(v.bool(), true) }),
}).run(async (cx, a) => {
  await one(cx.tx, `select id from customers where id = $1`, [a.customerId], "거래처");
  const id = newId("crm");
  await insertRow(cx.tx, "crm_activities", { id, company_id: cx.actor.companyId, customer_id: a.customerId, kind: a.kind, summary: a.summary, due_on: a.dueOn ?? null, done_at: a.done ? cx.now : null, owner_member_id: cx.actor.memberId, case_no: a.caseNo ?? null, data_class: cx.dataClass, created_by: cx.actor.memberId, created_at: cx.now });
  await cx.emit({ type: "CRM_ACTIVITY_LOGGED", entityType: "customer", entityId: a.customerId, caseNo: a.caseNo, customerId: a.customerId, payload: { kind: a.kind, done: a.done } });
  return { activityId: id };
});

export const completeActivity = command({ name: "crm.complete", roles: ["office", "ceo"], args: v.obj({ activityId: v.id("crm_"), expectedVersion: v.int({ min: 1 }), result: v.dflt(v.str({ max: 500 }), "") }) }).run(async (cx, a) => {
  const r = await one<{ customer_id: string; summary: string; done_at: unknown; case_no: string | null }>(cx.tx, `select customer_id, summary, done_at, case_no from crm_activities where id = $1 for update`, [a.activityId], "활동");
  if (r.done_at) throw stateError("이미 완료한 활동입니다.");
  await updateVersioned(cx.tx, "crm_activities", a.activityId, a.expectedVersion, { done_at: cx.now, summary: a.result ? `${r.summary}\n→ ${a.result}` : r.summary }, { touch: false });
  await cx.emit({ type: "CRM_ACTIVITY_LOGGED", entityType: "customer", entityId: r.customer_id, caseNo: r.case_no, customerId: r.customer_id, payload: { completed: true } });
  return { ok: true };
});

export const createInquiry = command({
  name: "inquiry.create",
  roles: ["customer", "office", "ceo"],
  args: v.obj({ customerId: v.opt(v.id("cus_")), caseNo: v.opt(v.str({ max: 30 })), subject: v.str({ min: 2, max: 120, label: "제목" }), body: v.str({ min: 2, max: 4000, label: "내용" }), fileIds: v.dflt(v.arr(v.id("fil_"), { max: 5 }), []) }),
}).run(async (cx, a) => {
  const customerId = cx.actor.role === "customer" ? cx.actor.customerId! : a.customerId;
  if (!customerId) throw new AppError("VALIDATION", "거래처를 선택해주세요.");
  if (a.caseNo) {
    const own = await cx.tx.query(`select id from rfqs where case_no = $1 and customer_id = $2`, [a.caseNo, customerId]);
    if (!own.length) throw new AppError("VALIDATION", "해당 거래처의 사건번호가 아닙니다.");
  }
  const id = newId("inq");
  await insertRow(cx.tx, "inquiries", { id, company_id: cx.actor.companyId, customer_id: customerId, case_no: a.caseNo ?? null, subject: a.subject, status: "OPEN", created_by: cx.actor.memberId, data_class: cx.dataClass, created_at: cx.now, updated_at: cx.now });
  await insertRow(cx.tx, "inquiry_messages", { id: newId("iqm"), company_id: cx.actor.companyId, inquiry_id: id, customer_id: customerId, author_member_id: cx.actor.memberId, author_side: cx.actor.role === "customer" ? "CUSTOMER" : "STAFF", body: a.body, created_at: cx.now });
  if (a.fileIds.length) await cx.tx.query(`update files set owner_type = 'INQUIRY', owner_id = $1 where id = any($2) and customer_id = $3 and deleted_at is null`, [id, a.fileIds, customerId]);
  await cx.emit({ type: "INQUIRY_CREATED", entityType: "inquiry", entityId: id, caseNo: a.caseNo, customerId, payload: { side: cx.actor.role === "customer" ? "CUSTOMER" : "STAFF" } });
  const route = await routeRequest(cx, "INQUIRY", id, { reason: "NEW" });
  return { inquiryId: id, replyDueAt: route.dueAt };
});

export const replyInquiry = command({ name: "inquiry.reply", roles: ["customer", "office", "ceo"], args: v.obj({ inquiryId: v.id("inq_"), body: v.str({ min: 1, max: 4000, label: "답변" }), close: v.dflt(v.bool(), false) }) }).run(async (cx, a) => {
  const q = await one<{ customer_id: string; status: string; case_no: string | null }>(cx.tx, `select customer_id, status, case_no from inquiries where id = $1 for update`, [a.inquiryId], "문의");
  if (q.status === "CLOSED" && !a.body) throw stateError("종료된 문의입니다.");
  const side = cx.actor.role === "customer" ? "CUSTOMER" : "STAFF";
  await insertRow(cx.tx, "inquiry_messages", { id: newId("iqm"), company_id: cx.actor.companyId, inquiry_id: a.inquiryId, customer_id: q.customer_id, author_member_id: cx.actor.memberId, author_side: side, body: a.body, created_at: cx.now });
  const status = a.close && side === "STAFF" ? "CLOSED" : side === "STAFF" ? "ANSWERED" : "OPEN";
  await cx.tx.query(`update inquiries set status = $2, version = version + 1, updated_at = now() where id = $1`, [a.inquiryId, status]);
  await cx.emit({ type: side === "STAFF" ? "INQUIRY_ANSWERED" : "INQUIRY_CREATED", entityType: "inquiry", entityId: a.inquiryId, caseNo: q.case_no, customerId: q.customer_id, payload: { side, status } });
  if (side === "CUSTOMER") await routeRequest(cx, "INQUIRY", a.inquiryId, { reason: "CUSTOMER_FOLLOWUP" });
  return { status };
});
