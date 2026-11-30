/**
 * v5.0 §7 추적성 — 업무 이벤트의 요청 번호 · Proof Event 대상·연결 ID·결과 판정 ·
 * AX 코치 추천 노출 → 채택 → 실행 → 결과 (성공·실패·14일 안 결과 없음) · 파일럿 조건 · 성과 화면 요약
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
let D: typeof import("@/server/demoCourse");
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = <T = unknown>(key: string, name: string, args: unknown = {}, now?: Date) => K.executeQuery(R.queryByName(name)!, actor(key), args, now) as Promise<T>;
let seq = 0;
const c = <T = unknown>(key: string, name: string, args: unknown, now?: Date) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `tr-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now }) as Promise<{ result: T }>;
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  D = await import("@/server/demoCourse");
  ids = await seedDemo(new Date());
}, 600_000);

type Proof = { event_type: string; case_no: string; entity_type: string | null; entity_id: string | null; command_id: string | null; correlation_id: string | null; outcome: string; status: string; source_event_seq: number; result_event_seq: number | null };

/** 데모 코스 계정(첫 사무실 직원)과 같은 사람에게 추천을 하나 만든다 — 추천 생성 규칙은 coach 시험에서 따로 본다 */
async function mission(kind: string, targetType: string, targetId: string, caseNo: string | null, verify: string, memberKey = "office") {
  const id = `msn_tr${++seq}${Math.random().toString(36).slice(2, 8)}`;
  await sys(`insert into coach_missions (id, company_id, member_id, day, kind, target_type, target_id, case_no, title, reason, expected_effect, route, verify_event, status, data_class) values ($1,$2,$3,(now() at time zone 'Asia/Seoul')::date,$4,$5,$6,$7,'시험 추천','시험','시험','/ax',$8,'SHOWN','DEMO')`, [id, ids.companyId, ids.members[memberKey].id, kind, targetType, targetId, caseNo, verify]);
  return id;
}
const missionRow = async (id: string) => (await sys<{ status: string; result_status: string | null; result_note: string; result_event_seq: number | null; verify_event_seq: number | null }>(`select status, result_status, result_note, result_event_seq, verify_event_seq from coach_missions where id = $1`, [id]))[0];

describe("업무 이벤트 · Proof Event 추적 필드", () => {
  let caseNo = "";
  let rfqId = "";
  it("시연 코스 한 사건: 모든 업무 이벤트에 명령 이름·요청 번호 · Proof Event에 대상·연결 ID·요청 번호", async () => {
    let ctx: import("@/server/demoCourse").CourseCtx = await D.runCourseStep("request", {});
    caseNo = ctx.caseNo!;
    rfqId = ctx.rfqId!;
    // 견적 검토 추천 (사무실) — 노출 상태로 만들고, 승인·발송하면 실행으로 바뀌어야 한다
    const m = await mission("QUOTE_PENDING", "rfq", rfqId, caseNo, "QUOTE_SENT");
    ctx = await D.runCourseStep("approve", ctx);
    await c("office", "evidence.sync", {});
    const afterSend = await missionRow(m);
    expect(afterSend.status).toBe("VERIFIED");
    expect(afterSend.result_status).toBe("PENDING");
    ctx = await D.runCourseStep("order", ctx);
    await c("office", "evidence.sync", {});
    const afterOrder = await missionRow(m);
    expect(afterOrder.result_status).toBe("SUCCESS");
    expect(afterOrder.result_note).toBe("수주 확정");
    expect(Number(afterOrder.result_event_seq)).toBeGreaterThan(Number(afterOrder.verify_event_seq));

    const ev = await sys<{ type: string; command: string | null; command_id: string | null }>(`select type, command, command_id from domain_events where case_no = $1 order by seq`, [caseNo]);
    expect(ev.length).toBeGreaterThan(3);
    for (const e of ev) {
      expect(e.command, e.type).toMatch(/^[a-z]+\.[a-zA-Z]+$/);
      // 사람이 실행한 명령은 화면·코스의 요청 번호, 접수 자동 계산은 시스템 요청 번호
      expect(e.command_id, e.type).toMatch(e.type === "QUOTE_COMPUTED" || e.type === "REQUEST_ROUTED" ? /^(auto-intake:|course-)/ : /^course-/);
    }
    const p = (await sys<Proof>(`select * from proof_events where case_no = $1 and event_type = 'QUOTE_DECISION'`, [caseNo]))[0];
    expect(p).toMatchObject({ entity_type: "quote", correlation_id: caseNo, outcome: "SUCCESS", status: "RESULT_CONFIRMED" });
    expect(p.entity_id).toBe(ctx.quoteId);
    expect(p.command_id).toMatch(/^course-/);
    expect(Number(p.result_event_seq)).toBeGreaterThan(Number(p.source_event_seq));
    // 같은 요청 번호로 감사 기록과 이어진다
    expect((await sys(`select 1 from audit_log where idem_key = $1`, [p.command_id])).length).toBeGreaterThan(0);
  }, 300_000);

  it("생산계획 증거: 연결 ID = 계획 번호 · 재단 완료 후 결과 판정(계획대로면 성공)", async () => {
    const plans = await sys<Proof>(`select * from proof_events where event_type = 'NESTING_PLAN' and status = 'RESULT_CONFIRMED'`);
    expect(plans.length).toBeGreaterThan(0);
    for (const p of plans) {
      expect(p.correlation_id).toBe(p.case_no);
      expect(["SUCCESS", "PARTIAL"]).toContain(p.outcome);
    }
    const open = await sys<Proof>(`select * from proof_events where status = 'OPEN' and evidence_class <> 'CANCELLED'`);
    for (const p of open) expect(p.outcome, p.event_type).toBe("PENDING");
  });

  it("거래처가 거절하면 같은 견적 추천의 결과는 실패", async () => {
    const sent = (await sys<{ id: string; case_no: string; rfq_id: string; version: number }>(`select id, case_no, rfq_id, version from quotes where status = 'SENT' order by sent_at limit 1`))[0];
    const m = await mission("QUOTE_FOLLOWUP", "customer", "cus_none", sent.case_no, "QUOTE_SENT");
    await sys(`update coach_missions set status = 'VERIFIED', verified_at = now() - interval '1 hour', result_status = 'PENDING' where id = $1`, [m]);
    await c("office", "quote.reject", { quoteId: sent.id, expectedVersion: sent.version, reason: "예산 초과 (시험)" });
    await c("office", "evidence.sync", {});
    const r = await missionRow(m);
    expect(r.result_status).toBe("FAILURE");
    expect(r.result_note).toMatch(/거절/);
    const p = (await sys<Proof>(`select * from proof_events where case_no = $1 and event_type = 'QUOTE_DECISION' order by created_at desc limit 1`, [sent.case_no]))[0];
    if (p) expect(p.outcome).toBe("FAILURE");
  });

  it("실행보다 먼저 생긴 결과 이벤트는 결과로 인정하지 않는다 · 14일 안에 결과가 없으면 '결과 없음'", async () => {
    // 이미 수주된 사건에 '나중에 실행된' 추천 → 과거 수주 이벤트는 결과가 아님
    const m = await mission("QUOTE_FOLLOWUP", "customer", `cus_late${seq}`, caseNo, "CRM_ACTIVITY_LOGGED");
    await sys(`update coach_missions set status = 'VERIFIED', verified_at = now(), result_status = 'PENDING' where id = $1`, [m]);
    await c("office", "evidence.sync", {});
    expect((await missionRow(m)).result_status).toBe("PENDING");
    // 15일 뒤 동기화 → 결과 없음
    const later = new Date(Date.now() + 15 * 86_400_000);
    await c("office", "evidence.sync", {}, later);
    const r = await missionRow(m);
    expect(r.result_status).toBe("NO_RESULT");
    expect(r.result_note).toMatch(/14일/);
  });

  it("결과 판정 규칙이 없는 추천(예: 문의 답변)은 실행으로 끝 — '결과 판정 없음'으로 따로 센다", async () => {
    const inq = (await sys<{ id: string; case_no: string | null }>(`select id, case_no from inquiries where status = 'OPEN' limit 1`))[0];
    if (!inq) return;
    const m = await mission("INQUIRY_REPLY", "inquiry", inq.id, inq.case_no, "INQUIRY_ANSWERED");
    await c("office", "inquiry.reply", { inquiryId: inq.id, body: "답변드립니다 (시험)" });
    const r = await missionRow(m);
    expect(r.status).toBe("VERIFIED");
    expect(r.result_status).toBe("NOT_APPLICABLE");
  });

  it("추천 추적 집계: 노출 ≥ 채택 ≥ 실행 · 결과는 실행 안에서만 센다", async () => {
    const d = await q<{ funnel: { shown: number; adopted: number; executed: number; result: Record<string, number> } }>("ceo", "coach.report", { days: 30 });
    const f = d.funnel;
    expect(f.shown).toBeGreaterThanOrEqual(f.adopted);
    expect(f.adopted).toBeGreaterThanOrEqual(f.executed);
    const sum = Object.values(f.result).reduce((s, x) => s + x, 0);
    expect(sum).toBeLessThanOrEqual(f.executed);
    expect(f.result.success).toBeGreaterThanOrEqual(1);
    expect(f.result.failure).toBeGreaterThanOrEqual(1);
    expect(f.result.noResult).toBeGreaterThanOrEqual(1);
  });
});

describe("성과 화면 요약 · 파일럿 조건", () => {
  type Ov = {
    pilot: { agreed: boolean; startDate: string | null; targetCount: number; owner: string };
    plan: { week: number | null; phases: { key: string; state: string; exitStatus: { ok: boolean }[] }[] };
    summary: { changes: { delta: number | null; nature: string; why: string }[]; actions: { route: string }[] };
  };
  it("데모 배포: 핵심 변화 최대 3개 · 개선율 없음(데모) · 다음 행동 최대 3개 · 계획 4단계", async () => {
    const d = await q<Ov>("ceo", "evidence.overview");
    expect(d.summary.changes.length).toBeLessThanOrEqual(3);
    for (const ch of d.summary.changes) {
      expect(ch.delta).toBeNull();
      if (ch.nature !== "NONE") expect(ch.nature).toBe("DEMO");
      expect(ch.why).not.toBe("");
    }
    expect(d.summary.actions.length).toBeGreaterThan(0);
    expect(d.summary.actions.length).toBeLessThanOrEqual(3);
    for (const a of d.summary.actions) expect(a.route).toMatch(/^\/ax/);
    expect(d.plan.phases.map((p) => p.key)).toEqual(["W1_2", "W3_4", "W5_8", "W9_12"]);
    expect(d.pilot.agreed).toBe(false);
    expect(d.plan.week).toBeNull();
  });
  it("파일럿 조건은 대표만 저장 · 저장하면 '현장 합의'와 주차가 반영된다", async () => {
    const args = { startDate: "2026-11-02", owner: "공장장 (가상)", scope: "강화 견적·생산 기록", targetCount: 25, exclusions: "샘플 제작", stopCriteria: "출하 오류 1건 시 중단", cadence: "주 1회" };
    await expect(c("office", "pilot.update", args)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c("production", "pilot.update", args)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c("ceo", "pilot.update", { ...args, targetCount: 0 })).rejects.toMatchObject({ code: "VALIDATION" });
    await c("ceo", "pilot.update", args, new Date("2026-11-30T10:00:00+09:00"));
    const d = await q<Ov>("ceo", "evidence.overview", {}, new Date("2026-11-30T10:00:00+09:00"));
    expect(d.pilot).toMatchObject({ agreed: true, startDate: "2026-11-02", targetCount: 25, owner: "공장장 (가상)" });
    expect(d.plan.week).toBe(5);
    // 5주째: W1~2·W3~4는 기간이 지났고 (조건 미충족이면 '지남'), W5~8이 진행 중
    expect(d.plan.phases.find((p) => p.key === "W5_8")!.state).toMatch(/CURRENT|DONE/);
    expect(d.plan.phases.find((p) => p.key === "W9_12")!.state).toMatch(/UPCOMING|DONE/);
    expect((await sys(`select 1 from audit_log where command = 'pilot.update'`)).length).toBe(1);
  });
});
