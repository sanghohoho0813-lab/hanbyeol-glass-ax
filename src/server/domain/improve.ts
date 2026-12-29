/** 불량 원인별 개선 조치 — 등록 · 결정(유지·중단·잘못 등록). 전후 비교는 조회 때 검사 기록에서 다시 계산한다 (조치 기록에 결과를 저장하지 않음) */
import { addDays } from "@/lib/engine/calendar";
import { AppError, stateError } from "@/lib/shared/errors";
import { v } from "@/lib/shared/v";
import { command, insertRow, newId, one, updateVersioned } from "../kernel";

export const DEFECT_CAUSES = ["MATERIAL", "CUTTING", "PROCESSING", "TEMPERING", "LAMINATING", "HANDLING", "ORDER_INFO", "UNKNOWN"] as const;
export const DEFECT_TYPES = ["BREAKAGE", "SCRATCH", "DISTORTION", "DIMENSION", "EDGE", "HOLE", "BUBBLE", "DELAMINATION", "COATING", "OTHER"] as const;
/** 이미 시작한 조치를 나중에 적을 수 있는 한도 (너무 오래된 날짜로 전후를 고르는 것을 막는다) */
export const IMPROVE_BACKDATE_DAYS = 60;

export const addImprovement = command({
  name: "improve.add",
  roles: ["production", "ceo"],
  args: v.obj({
    cause: v.oneOf(DEFECT_CAUSES, "불량 원인"),
    defectType: v.opt(v.oneOf(DEFECT_TYPES, "불량 유형")),
    title: v.str({ min: 2, max: 120, label: "조치 내용" }),
    detail: v.dflt(v.str({ max: 1000 }), ""),
    startedOn: v.date("시작일"),
  }),
}).run(async (cx, a) => {
  if (a.startedOn > cx.today) throw new AppError("VALIDATION", "시작일은 오늘까지만 고를 수 있습니다. 실제로 시작한 날 등록해주세요.", { fieldErrors: { startedOn: "오늘까지만" } });
  if (a.startedOn < addDays(cx.today, -IMPROVE_BACKDATE_DAYS)) throw new AppError("VALIDATION", `시작일은 최근 ${IMPROVE_BACKDATE_DAYS}일 안이어야 합니다.`, { fieldErrors: { startedOn: `최근 ${IMPROVE_BACKDATE_DAYS}일 안` } });
  const dup = (await cx.tx.query<{ id: string }>(`select id from improvement_actions where cause = $1 and title = $2 and status = 'ACTIVE' and data_class = $3`, [a.cause, a.title, cx.dataClass]))[0];
  if (dup) throw stateError("같은 원인에 같은 내용의 조치가 이미 진행 중입니다.");
  const id = newId("imp");
  await insertRow(cx.tx, "improvement_actions", { id, company_id: cx.actor.companyId, cause: a.cause, defect_type: a.defectType ?? null, title: a.title, detail: a.detail, started_on: a.startedOn, status: "ACTIVE", owner_member_id: cx.actor.memberId, data_class: cx.dataClass, created_by: cx.actor.memberId, created_at: cx.now });
  await cx.audit("improvement", id, null, a);
  await cx.emit({ type: "IMPROVEMENT_ADDED", entityType: "improvement", entityId: id, payload: { cause: a.cause, title: a.title, startedOn: a.startedOn } });
  return { improvementId: id };
});

export const decideImprovement = command({
  name: "improve.decide",
  roles: ["production", "ceo"],
  args: v.obj({ improvementId: v.id("imp_"), expectedVersion: v.int({ min: 1 }), decision: v.oneOf(["KEPT", "STOPPED", "VOID"] as const, "결정"), note: v.str({ min: 2, max: 500, label: "결정 이유" }) }),
}).run(async (cx, a) => {
  const r = await one<{ status: string; cause: string; title: string; started_on: string }>(cx.tx, `select status, cause, title, started_on from improvement_actions where id = $1 for update`, [a.improvementId], "개선 조치");
  if (r.status !== "ACTIVE") throw stateError("이미 결정한 조치입니다.");
  await updateVersioned(cx.tx, "improvement_actions", a.improvementId, a.expectedVersion, { status: a.decision, decision_note: a.note, ended_on: a.decision === "STOPPED" ? cx.today : undefined, decided_by: cx.actor.memberId, decided_at: cx.now });
  await cx.audit("improvement", a.improvementId, { status: r.status }, a);
  await cx.emit({ type: "IMPROVEMENT_DECIDED", entityType: "improvement", entityId: a.improvementId, payload: { cause: r.cause, title: r.title, decision: a.decision, reason: a.note } });
  return { ok: true };
});
