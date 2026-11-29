/** 고객 요청 접수 규칙: 회신 기한(업무시간) · 담당자 선택 · 다음 행동 · 기한 상태 */
import { describe, expect, it } from "vitest";
import { awaitingReply, dueState, pickAssignee, replyDueAt, rfqNextAction, type AssigneeCandidate } from "@/lib/engine/intake";

const CAL = { workdays: [1, 2, 3, 4, 5], holidays: ["2026-12-25"] };
const kst = (s: string) => new Date(`${s}+09:00`);
const iso = (d: Date) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 16);

describe("회신 기한 (근무일 09~18시, 서울)", () => {
  it("업무시간 안이면 그대로 N시간 뒤", () => {
    expect(iso(replyDueAt(kst("2026-12-01T10:00:00"), CAL, { replyHours: 4 }))).toBe("2026-12-01T14:00");
  });
  it("오늘 남은 업무시간을 넘으면 다음 근무일로 이어서 센다", () => {
    // 화 16:30 접수 → 오늘 1.5시간 + 수 09:00부터 2.5시간 = 수 11:30
    expect(iso(replyDueAt(kst("2026-12-01T16:30:00"), CAL, { replyHours: 4 }))).toBe("2026-12-02T11:30");
  });
  it("업무 종료 후·이른 아침 접수는 업무 시작부터", () => {
    expect(iso(replyDueAt(kst("2026-12-01T21:10:00"), CAL, { replyHours: 4 }))).toBe("2026-12-02T13:00");
    expect(iso(replyDueAt(kst("2026-12-01T06:00:00"), CAL, { replyHours: 4 }))).toBe("2026-12-01T13:00");
  });
  it("주말·공휴일은 건너뛴다", () => {
    // 금 17:00 접수 → 금 1시간 + 월 09:00부터 3시간 = 월 12:00
    expect(iso(replyDueAt(kst("2026-12-04T17:00:00"), CAL, { replyHours: 4 }))).toBe("2026-12-07T12:00");
    // 토요일 접수 → 월 09:00부터
    expect(iso(replyDueAt(kst("2026-12-05T11:00:00"), CAL, { replyHours: 2 }))).toBe("2026-12-07T11:00");
    // 크리스마스(금, 공휴일) 전날 목 17:00 → 목 1시간 + 월 09:00부터 1시간
    expect(iso(replyDueAt(kst("2026-12-24T17:00:00"), CAL, { replyHours: 2 }))).toBe("2026-12-28T10:00");
  });
  it("여러 날에 걸친 기한", () => {
    // 20시간 = 화 10~18(8) + 수(9) + 목 09~12(3)
    expect(iso(replyDueAt(kst("2026-12-01T10:00:00"), CAL, { replyHours: 20 }))).toBe("2026-12-03T12:00");
  });
  it("같은 입력이면 같은 결과 · 잘못된 설정은 거부", () => {
    const t = kst("2026-12-01T10:00:00");
    expect(replyDueAt(t, CAL).getTime()).toBe(replyDueAt(t, CAL).getTime());
    expect(() => replyDueAt(t, CAL, { replyHours: 0 })).toThrow();
    expect(() => replyDueAt(t, CAL, { dayStartHour: 18, dayEndHour: 9 })).toThrow();
    expect(() => replyDueAt(t, { workdays: [], holidays: [] })).toThrow();
  });
});

describe("담당자 선택", () => {
  const m = (id: string, role: AssigneeCandidate["role"], open: number, active = true, createdAt = "2026-01-01T00:00:00Z"): AssigneeCandidate => ({ id, role, active, openRequests: open, createdAt });
  const members = [m("ceo", "ceo", 0), m("o1", "office", 3), m("o2", "office", 1), m("o3", "office", 1, false), m("p1", "production", 0)];
  it("① 거래처 담당자 ② 설정 ③ 열린 요청이 적은 사무실 ④ 대표", () => {
    expect(pickAssignee({ customerOwnerId: "o1", settingAssigneeId: "o2", members })).toEqual({ memberId: "o1", rule: "CUSTOMER_OWNER" });
    expect(pickAssignee({ customerOwnerId: null, settingAssigneeId: "o1", members })).toEqual({ memberId: "o1", rule: "SETTING" });
    expect(pickAssignee({ members })).toEqual({ memberId: "o2", rule: "LEAST_LOAD" });
    expect(pickAssignee({ members: [m("ceo", "ceo", 5), m("p1", "production", 0)] })).toEqual({ memberId: "ceo", rule: "CEO" });
    expect(pickAssignee({ members: [m("p1", "production", 0)] })).toEqual({ memberId: null, rule: "NONE" });
  });
  it("사용 중지 계정·생산 담당·없는 계정은 담당자가 되지 않는다", () => {
    expect(pickAssignee({ customerOwnerId: "o3", members }).memberId).toBe("o2");
    expect(pickAssignee({ customerOwnerId: "p1", members }).memberId).toBe("o2");
    expect(pickAssignee({ settingAssigneeId: "ghost", members }).memberId).toBe("o2");
  });
  it("부하가 같으면 먼저 만든 계정 → id 순 (결정적)", () => {
    const tie = [m("b", "office", 2, true, "2026-02-01T00:00:00Z"), m("a", "office", 2, true, "2026-02-01T00:00:00Z"), m("c", "office", 2, true, "2026-01-01T00:00:00Z")];
    expect(pickAssignee({ members: tie }).memberId).toBe("c");
    expect(pickAssignee({ members: tie.slice(0, 2) }).memberId).toBe("a");
  });
});

describe("다음 행동 · 기한 상태", () => {
  it("요청·견적 상태에서 한 가지로 유도", () => {
    expect(rfqNextAction("SUBMITTED", null, null).key).toBe("COMPUTE");
    expect(rfqNextAction("IN_REVIEW", "DRAFT", "RECOMMEND").key).toBe("REVIEW");
    expect(rfqNextAction("IN_REVIEW", "DRAFT", "BLOCKED").key).toBe("REPLY_BLOCKED");
    expect(rfqNextAction("IN_REVIEW", "APPROVED", "CONDITIONAL").key).toBe("SEND");
    expect(rfqNextAction("QUOTED", "SENT", "RECOMMEND")).toMatchObject({ key: "WAIT_CUSTOMER", side: "CUSTOMER" });
    expect(rfqNextAction("QUOTED", "ACCEPTED", "RECOMMEND").key).toBe("CONFIRM_ORDER");
    expect(rfqNextAction("CHANGE_REQUESTED", "CHANGE_REQUESTED", "RECOMMEND").key).toBe("REQUOTE");
    expect(rfqNextAction("CONVERTED", "ORDERED", "RECOMMEND").side).toBe("NONE");
    expect(rfqNextAction("DECLINED", "VOID", "BLOCKED").side).toBe("NONE");
  });
  it("회신 대기 상태만 기한을 따진다", () => {
    const now = kst("2026-12-01T12:00:00");
    expect(awaitingReply("SUBMITTED") && awaitingReply("IN_REVIEW") && awaitingReply("CHANGE_REQUESTED")).toBe(true);
    expect(awaitingReply("QUOTED") || awaitingReply("CONVERTED")).toBe(false);
    expect(dueState(kst("2026-12-01T11:59:00"), now, true)).toBe("OVERDUE");
    expect(dueState(kst("2026-12-01T12:30:00"), now, true)).toBe("SOON");
    expect(dueState(kst("2026-12-01T15:00:00"), now, true)).toBe("OK");
    expect(dueState(kst("2026-12-01T11:00:00"), now, false)).toBe("NONE");
    expect(dueState(null, now, true)).toBe("NONE");
  });
});
