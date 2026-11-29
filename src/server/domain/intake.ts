/**
 * 고객 요청 자동 배정: 견적 요청·문의가 들어오면 같은 트랜잭션에서 담당자·회신 기한을 정한다.
 * 규칙은 순수 함수(lib/engine/intake.ts) — 여기서는 필요한 사실만 모아 넘기고 결과를 저장한다.
 *
 * 거래처가 보낸 요청이어도 담당자 후보(사용자 목록)·거래처 담당자 열은 거래처 권한으로 보이지 않으므로
 * 이 계산만 범위 제한 내부 권한(elevated)으로 수행한다 (대상: 방금 만든/확인한 요청 1건).
 */
import { AppError, conflict, stateError } from "@/lib/shared/errors";
import { v } from "@/lib/shared/v";
import { pickAssignee, replyDueAt, type AssigneeCandidate } from "@/lib/engine/intake";
import { elevated } from "../context";
import { command, one, type Cx } from "../kernel";
import { activeConfig } from "./common";

export interface IntakeSettings {
  intakeAssigneeId?: string | null;
  replyHours?: number;
}

type Kind = "RFQ" | "INQUIRY";
const TABLE: Record<Kind, string> = { RFQ: "rfqs", INQUIRY: "inquiries" };

async function candidates(cx: Cx): Promise<AssigneeCandidate[]> {
  const rows = await cx.tx.query<{ id: string; role: AssigneeCandidate["role"]; active: boolean; created_at: Date | string; open_n: number }>(
    `select m.id, m.role, m.active, m.created_at,
       ((select count(*) from rfqs r where r.assignee_member_id = m.id and r.status in ('SUBMITTED','IN_REVIEW','CHANGE_REQUESTED'))
        + (select count(*) from inquiries i where i.assignee_member_id = m.id and i.status = 'OPEN'))::int as open_n
     from members m where m.company_id = $1 and m.role in ('ceo','office')`,
    [cx.actor.companyId],
  );
  return rows.map((r) => ({ id: r.id, role: r.role, active: r.active, openRequests: Number(r.open_n), createdAt: new Date(r.created_at).toISOString() }));
}

/**
 * 접수 배정 (새 요청) 또는 기한 재설정 (거래처가 다시 요청한 경우: 변경 요청·추가 문의)
 * - assign: 담당자가 없을 때만 정한다 (이미 담당자가 있으면 유지 — 사람이 바꾼 배정을 덮어쓰지 않음)
 */
export async function routeRequest(cx: Cx, kind: Kind, id: string, opts: { reason: "NEW" | "CUSTOMER_FOLLOWUP" }): Promise<{ assigneeId: string | null; rule: string; dueAt: string }> {
  return elevated(cx.tx, async () => {
    const table = TABLE[kind];
    const row = await one<{ customer_id: string; assignee_member_id: string | null; case_no: string | null }>(cx.tx, `select customer_id, assignee_member_id, case_no from ${table} where id = $1 and company_id = $2 for update`, [id, cx.actor.companyId], "요청");
    const settings = ((await cx.tx.query<{ settings: IntakeSettings }>(`select settings from companies where id = $1`, [cx.actor.companyId]))[0]?.settings ?? {}) as IntakeSettings;
    const cfg = await activeConfig(cx.tx);
    let assigneeId = row.assignee_member_id;
    let rule = "KEPT";
    if (!assigneeId) {
      if (cx.actor.role === "office" || cx.actor.role === "ceo") {
        // 전화·이메일 대리 입력: 입력한 직원이 담당
        assigneeId = cx.actor.memberId;
        rule = "ENTERED_BY";
      } else {
        const owner = (await cx.tx.query<{ owner_member_id: string | null }>(`select owner_member_id from customers where id = $1`, [row.customer_id]))[0]?.owner_member_id ?? null;
        const p = pickAssignee({ customerOwnerId: owner, settingAssigneeId: settings.intakeAssigneeId ?? null, members: await candidates(cx) });
        assigneeId = p.memberId;
        rule = p.rule;
      }
    }
    const due = replyDueAt(cx.now, cfg, { replyHours: settings.replyHours });
    await cx.tx.query(`update ${table} set assignee_member_id = $2, reply_due_at = $3 where id = $1`, [id, assigneeId, due.toISOString()]);
    await cx.emit({ type: "REQUEST_ROUTED", entityType: kind === "RFQ" ? "rfq" : "inquiry", entityId: id, caseNo: row.case_no, customerId: row.customer_id, payload: { kind, assigneeId, rule, dueAt: due.toISOString(), reason: opts.reason } });
    return { assigneeId, rule, dueAt: due.toISOString() };
  });
}

/** 담당자 변경 (사무실·대표) — 기한은 그대로, 사유 기록 */
export const reassignRequest = command({
  name: "intake.assign",
  roles: ["office", "ceo"],
  args: v.obj({ kind: v.oneOf(["RFQ", "INQUIRY"] as const, "요청 종류"), id: v.id(), memberId: v.id("mem_"), expectedVersion: v.int({ min: 1 }), reason: v.dflt(v.str({ max: 200 }), "") }),
}).run(async (cx, a) => {
  const table = TABLE[a.kind];
  const m = (await cx.tx.query<{ role: string; active: boolean }>(`select role, active from members where id = $1`, [a.memberId]))[0];
  if (!m || !m.active || !["office", "ceo"].includes(m.role)) throw new AppError("VALIDATION", "사무실 직원 또는 대표만 담당자로 지정할 수 있습니다.");
  const r = await one<{ assignee_member_id: string | null; case_no: string | null; customer_id: string; status: string; version: number }>(cx.tx, `select assignee_member_id, case_no, customer_id, status, version from ${table} where id = $1 for update`, [a.id], "요청");
  if (["CONVERTED", "DECLINED", "WITHDRAWN", "CLOSED"].includes(r.status)) throw stateError("종료된 요청은 담당자를 바꿀 수 없습니다.");
  if (r.version !== a.expectedVersion) throw conflict({ table, id: a.id, expectedVersion: a.expectedVersion, currentVersion: r.version });
  await cx.tx.query(`update ${table} set assignee_member_id = $2, version = version + 1, updated_at = now() where id = $1`, [a.id, a.memberId]);
  await cx.audit(a.kind === "RFQ" ? "rfq" : "inquiry", a.id, { assignee: r.assignee_member_id }, { assignee: a.memberId, reason: a.reason }, r.case_no);
  await cx.emit({ type: "REQUEST_REASSIGNED", entityType: a.kind === "RFQ" ? "rfq" : "inquiry", entityId: a.id, caseNo: r.case_no, customerId: r.customer_id, payload: { from: r.assignee_member_id, to: a.memberId } });
  return { ok: true };
});
