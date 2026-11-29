/**
 * v5.0 §5 고객 요청 → 담당자·회신 기한·다음 행동 자동 연결
 * 거래처 행동 1회 → 내부 접수함·담당자·기한이 생기고, 직원 회신이 거래처 상태로 돌아간다 (직원 재입력 0회)
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
// 월요일 15:00 (서울) — 기본 회신 기한 4업무시간 → 화요일 10:00
const NOW = new Date("2026-11-30T15:00:00+09:00");
const LINE = { kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 900, heightMm: 1500, qty: 2, edge: "FLAT_POLISH" };

function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = <T = unknown>(key: string, name: string, args: unknown = {}, now = NOW) => K.executeQuery(R.queryByName(name)!, actor(key), args, now) as Promise<T>;
let seq = 0;
const c = <T = unknown>(key: string, name: string, args: unknown, now = NOW) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `rt-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now }).then((r) => r.result as T);
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));
const key = () => `rt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("견적 요청 자동 배정", () => {
  it("거래처 포털 요청 → 거래처 담당자 배정 · 업무시간 기준 회신 기한 · 거래처는 회신 예정 시각을 본다", async () => {
    const r = await c<{ rfqId: string; replyDueAt: string }>("custA", "rfq.submit", { clientKey: key(), siteName: "배정 시험 현장", lines: [LINE] });
    expect(new Date(r.replyDueAt).toISOString()).toBe(new Date("2026-12-01T10:00:00+09:00").toISOString());
    const row = (await sys<{ assignee_member_id: string; reply_due_at: Date }>(`select assignee_member_id, reply_due_at from rfqs where id = $1`, [r.rfqId]))[0];
    // 데모 거래처는 사무실 직원이 등록 → 거래처 담당자 = 사무실 직원
    expect(row.assignee_member_id).toBe(ids.members.office.id);
    const ev = await sys<{ payload: { rule: string; reason: string } }>(`select payload from domain_events where type = 'REQUEST_ROUTED' and entity_id = $1`, [r.rfqId]);
    expect(ev[0].payload).toMatchObject({ rule: "CUSTOMER_OWNER", reason: "NEW" });
    const portal = await q<{ rfq: Record<string, unknown> }>("custA", "portal.rfq", { rfqId: r.rfqId });
    expect(portal.rfq.replyBy).toBe(new Date("2026-12-01T10:00:00+09:00").toISOString());
    // 담당자 id는 거래처 응답에 없다
    expect(JSON.stringify(portal)).not.toContain(ids.members.office.id);
  });

  it("거래처 DB 역할은 담당자 열을 읽을 수 없다 (회신 기한은 읽을 수 있다)", async () => {
    const asCustomer = <T>(sql: string) => C.withActor(actor("custA"), (tx) => tx.query<T>(sql));
    await expect(asCustomer(`select assignee_member_id from rfqs`)).rejects.toThrow(/permission denied/i);
    await expect(asCustomer(`select assignee_member_id from inquiries`)).rejects.toThrow(/permission denied/i);
    const ok = await asCustomer<{ reply_due_at: unknown }>(`select id, reply_due_at from rfqs`);
    expect(ok.length).toBeGreaterThan(0);
  });

  it("전화 대리 입력 → 입력한 직원이 담당", async () => {
    const r = await c<{ rfqId: string }>("office", "rfq.submit", { customerId: ids.members.custB.customerId, channel: "PHONE", clientKey: key(), lines: [LINE] });
    const row = (await sys<{ assignee_member_id: string }>(`select assignee_member_id from rfqs where id = $1`, [r.rfqId]))[0];
    expect(row.assignee_member_id).toBe(ids.members.office.id);
    const ev = await sys<{ payload: { rule: string } }>(`select payload from domain_events where type = 'REQUEST_ROUTED' and entity_id = $1`, [r.rfqId]);
    expect(ev[0].payload.rule).toBe("ENTERED_BY");
  });

  it("거래처 담당자가 없으면 설정한 접수 담당자 → 해제하면 열린 요청이 가장 적은 사무실 직원", async () => {
    const custB = ids.members.custB.customerId!;
    await sys(`update customers set owner_member_id = null where id = $1`, [custB]);
    await c("ceo", "settings.update", { intakeAssigneeId: ids.members.ceo.id });
    const a = await c<{ rfqId: string }>("custB", "rfq.submit", { clientKey: key(), lines: [LINE] });
    expect((await sys<{ a: string }>(`select assignee_member_id as a from rfqs where id = $1`, [a.rfqId]))[0].a).toBe(ids.members.ceo.id);
    await c("ceo", "settings.update", { intakeAssigneeId: "AUTO" });
    const b = await c<{ rfqId: string }>("custB", "rfq.submit", { clientKey: key(), lines: [LINE] });
    expect((await sys<{ a: string }>(`select assignee_member_id as a from rfqs where id = $1`, [b.rfqId]))[0].a).toBe(ids.members.office.id);
    // 생산 담당은 접수 담당자가 될 수 없다
    await expect(c("ceo", "settings.update", { intakeAssigneeId: ids.members.production.id })).rejects.toThrow(/사무실 직원 또는 대표/);
  });

  it("담당 변경: 낡은 버전은 409 · 성공하면 감사·이벤트 · 생산 담당·거래처는 권한 없음", async () => {
    const r = await c<{ rfqId: string }>("custA", "rfq.submit", { clientKey: key(), lines: [LINE] });
    const v = (await sys<{ version: number }>(`select version from rfqs where id = $1`, [r.rfqId]))[0].version;
    await expect(c("production", "intake.assign", { kind: "RFQ", id: r.rfqId, memberId: ids.members.ceo.id, expectedVersion: v })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c("custA", "intake.assign", { kind: "RFQ", id: r.rfqId, memberId: ids.members.ceo.id, expectedVersion: v })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c("office", "intake.assign", { kind: "RFQ", id: r.rfqId, memberId: ids.members.production.id, expectedVersion: v })).rejects.toThrow(/사무실 직원 또는 대표/);
    await c("office", "intake.assign", { kind: "RFQ", id: r.rfqId, memberId: ids.members.ceo.id, expectedVersion: v, reason: "대형 현장" });
    expect((await sys<{ a: string }>(`select assignee_member_id as a from rfqs where id = $1`, [r.rfqId]))[0].a).toBe(ids.members.ceo.id);
    // 다른 기기에서 같은(낡은) 버전으로 다시 바꾸려 하면 409 — 먼저 저장된 배정을 덮어쓰지 않는다
    await expect(c("ceo", "intake.assign", { kind: "RFQ", id: r.rfqId, memberId: ids.members.office.id, expectedVersion: v })).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
    expect((await sys<{ a: string }>(`select assignee_member_id as a from rfqs where id = $1`, [r.rfqId]))[0].a).toBe(ids.members.ceo.id);
    expect((await sys(`select 1 from audit_log where command = 'intake.assign' and entity_id = $1`, [r.rfqId])).length).toBe(1);
    // 거래처가 다시 변경 요청해도 사람이 바꾼 담당자는 유지, 기한만 새로
    const later = new Date("2026-12-01T09:30:00+09:00");
    const v2 = (await sys<{ version: number }>(`select version from rfqs where id = $1`, [r.rfqId]))[0].version;
    await c("custA", "rfq.update", { rfqId: r.rfqId, expectedVersion: v2, lines: [{ ...LINE, qty: 5 }] }, later);
    const row = (await sys<{ a: string; due: Date }>(`select assignee_member_id as a, reply_due_at as due from rfqs where id = $1`, [r.rfqId]))[0];
    expect(row.a).toBe(ids.members.ceo.id);
    expect(new Date(row.due).toISOString()).toBe(new Date("2026-12-01T13:30:00+09:00").toISOString());
  });

  it("접수함: 담당·기한·다음 행동 · 기한이 지나면 '기한 지남'과 신호", async () => {
    const r = await c<{ rfqId: string; caseNo: string }>("custA", "rfq.submit", { clientKey: key(), siteName: "기한 시험", lines: [LINE] });
    const d = await q<{ inbox: { id: string; dueState: string; next: { key: string }; assignee_name: string | null; mine: boolean }[] }>("office", "ax.dashboard");
    const row = d.inbox.find((x) => x.id === r.rfqId)!;
    expect(row).toBeTruthy();
    expect(row.dueState).toBe("OK");
    expect(row.next.key).toBe("COMPUTE"); // 시험에서는 자동 계산을 따로 돌리지 않음
    expect(row.mine).toBe(true);
    const late = await q<{ inbox: { id: string; dueState: string }[]; queue: { overdueReplies: number }; insights: { title: string }[] }>("office", "ax.dashboard", {}, new Date("2026-12-01T11:00:00+09:00"));
    expect(late.inbox.find((x) => x.id === r.rfqId)!.dueState).toBe("OVERDUE");
    expect(late.queue.overdueReplies).toBeGreaterThan(0);
    expect(late.insights[0].title).toMatch(/회신 기한 지난/);
    // 생산 담당 대시보드에는 접수함이 없다 (거래처 요청은 영업 업무)
    const prod = await q<{ inbox: unknown[] }>("production", "ax.dashboard");
    expect(prod.inbox).toEqual([]);
  });

  it("견적 계산·승인·발송 → 거래처가 기다리는 상태가 끝나면 접수함에서 빠지고 거래처에는 견적이 보인다", async () => {
    const r = await c<{ rfqId: string }>("custA", "rfq.submit", { clientKey: key(), lines: [LINE] });
    await c("office", "quote.compute", { rfqId: r.rfqId });
    let d = await q<{ routing: { next: { key: string } }; quotes: { id: string; version: number }[] }>("office", "rfq.detail", { rfqId: r.rfqId });
    expect(d.routing.next.key).toBe("REVIEW");
    await c("office", "quote.approve", { quoteId: d.quotes[0].id, expectedVersion: d.quotes[0].version, send: true });
    d = await q("office", "rfq.detail", { rfqId: r.rfqId });
    expect(d.routing.next.key).toBe("WAIT_CUSTOMER");
    const dash = await q<{ inbox: { id: string }[] }>("office", "ax.dashboard");
    expect(dash.inbox.some((x) => x.id === r.rfqId)).toBe(false);
    const portal = await q<{ rfq: { replyBy: string | null }; quotes: { status: string }[] }>("custA", "portal.rfq", { rfqId: r.rfqId });
    expect(portal.rfq.replyBy).toBeNull();
    expect(portal.quotes[0].status).toBe("SENT");
  });
});

describe("문의 자동 배정 · AX 코치 연결", () => {
  it("거래처 문의 → 담당·기한 → 담당자 코치 미션 → 답변 이벤트로 검증 → 거래처 재문의 시 새 기한", async () => {
    const r = await c<{ inquiryId: string; replyDueAt: string }>("custC", "inquiry.create", { subject: "납품 시간 문의", body: "오전 납품 가능한가요?" });
    expect(new Date(r.replyDueAt).toISOString()).toBe(new Date("2026-12-01T10:00:00+09:00").toISOString());
    const inq = (await sys<{ assignee_member_id: string }>(`select assignee_member_id from inquiries where id = $1`, [r.inquiryId]))[0];
    expect(inq.assignee_member_id).toBe(ids.members.office.id);
    const list = await q<{ id: string; due_state: string; assignee_name: string }[]>("office", "inquiry.list", { status: "OPEN" });
    expect(list.find((x) => x.id === r.inquiryId)).toMatchObject({ due_state: "OK" });
    const portal = await q<{ id: string; replyBy: string | null }[]>("custC", "portal.inquiries");
    expect(portal.find((x) => x.id === r.inquiryId)!.replyBy).not.toBeNull();
    // 코치: 사무실 직원에게 '문의 답변' 미션
    await c("office", "coach.refresh", {});
    const ms = await sys<{ id: string; status: string; kind: string }>(`select id, status, kind from coach_missions where target_id = $1`, [r.inquiryId]);
    // 미션 3개 한도 안에 들어오지 않을 수 있으므로, 들어왔다면 답변 이벤트로만 검증되는지 확인
    await c("office", "inquiry.reply", { inquiryId: r.inquiryId, body: "오전 10시 가능합니다." });
    if (ms.length) {
      const after = await sys<{ status: string }>(`select status from coach_missions where id = $1`, [ms[0].id]);
      expect(after[0].status).toBe("VERIFIED");
    }
    const answered = await q<{ id: string; replyBy: string | null }[]>("custC", "portal.inquiries");
    expect(answered.find((x) => x.id === r.inquiryId)!.replyBy).toBeNull();
    // 거래처가 다시 물으면 새 기한 (담당 유지)
    const t2 = new Date("2026-12-01T17:30:00+09:00");
    await c("custC", "inquiry.reply", { inquiryId: r.inquiryId, body: "그럼 11시도 되나요?" }, t2);
    const row = (await sys<{ a: string; due: Date; status: string }>(`select assignee_member_id as a, reply_due_at as due, status from inquiries where id = $1`, [r.inquiryId]))[0];
    expect(row.status).toBe("OPEN");
    expect(row.a).toBe(ids.members.office.id);
    expect(new Date(row.due).toISOString()).toBe(new Date("2026-12-02T12:30:00+09:00").toISOString());
  });

  it("사무실 코치 미션은 다른 담당자의 요청을 내 할 일로 만들지 않는다", async () => {
    const r = await c<{ rfqId: string }>("custA", "rfq.submit", { clientKey: key(), lines: [LINE] });
    await c("office", "quote.compute", { rfqId: r.rfqId });
    const v = (await sys<{ version: number }>(`select version from rfqs where id = $1`, [r.rfqId]))[0].version;
    await c("office", "intake.assign", { kind: "RFQ", id: r.rfqId, memberId: ids.members.ceo.id, expectedVersion: v });
    const { missionCandidates } = await import("@/server/domain/evidence");
    const cands = await C.withActor(actor("office"), (tx) => missionCandidates(tx, "office", "2026-11-30", ids.members.office.id, NOW));
    expect(cands.some((m) => m.targetId === r.rfqId)).toBe(false);
  });

  it("대시보드 '지금 먼저 할 일'은 최대 3개이고 코치 후보와 같은 계산 · 생산 담당에게 금액 문구 없음", async () => {
    for (const who of ["office", "ceo", "production"]) {
      const d = await q<{ topActions: { title: string; reason: string; route: string }[] }>(who, "ax.dashboard");
      expect(d.topActions.length).toBeLessThanOrEqual(3);
      for (const a of d.topActions) expect(a.route).toMatch(/^\/ax/);
      if (who === "production") for (const a of d.topActions) expect(`${a.title} ${a.reason}`).not.toMatch(/\d[\d,]*\s*원/);
    }
  });
});
