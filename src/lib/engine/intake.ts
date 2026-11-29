/**
 * 고객 요청 접수 규칙 (순수 함수 · 같은 입력이면 같은 결과)
 *
 * - 회신 기한: 접수 시각 + 업무시간 N시간 (근무일 09:00~18:00, Asia/Seoul). 업무시간 밖 접수는 다음 업무 시작부터 센다.
 * - 담당자: ① 거래처 담당자(사용 중인 내부 사무 계정) ② 회사 설정의 접수 담당자 ③ 열린 요청이 가장 적은 사무실 직원 ④ 대표
 * - 다음 행동: 요청·견적 상태에서 한 곳에서만 유도 (화면마다 따로 정하지 않는다)
 *
 * 업무시간·N시간은 데모 설정값(가설)이며 회사 설정에서 바꾼다.
 */
import { addDays, isWorkday } from "./calendar";

export interface WorkCalendar {
  workdays: number[];
  holidays: string[];
}

export const DEFAULT_INTAKE = { replyHours: 4, dayStartHour: 9, dayEndHour: 18 } as const;

const KST_OFFSET_MS = 9 * 3600_000;

/** 서울 기준 날짜·분 */
function seoulParts(t: Date): { day: string; minute: number } {
  const k = new Date(t.getTime() + KST_OFFSET_MS);
  return { day: k.toISOString().slice(0, 10), minute: k.getUTCHours() * 60 + k.getUTCMinutes() };
}
function atSeoul(day: string, minute: number): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, minute) - KST_OFFSET_MS);
}

/** 업무시간 기준 회신 기한 */
export function replyDueAt(receivedAt: Date, cal: WorkCalendar, opts: { replyHours?: number; dayStartHour?: number; dayEndHour?: number } = {}): Date {
  const hours = opts.replyHours ?? DEFAULT_INTAKE.replyHours;
  const start = (opts.dayStartHour ?? DEFAULT_INTAKE.dayStartHour) * 60;
  const end = (opts.dayEndHour ?? DEFAULT_INTAKE.dayEndHour) * 60;
  if (!(hours > 0) || !(end > start)) throw new Error("회신 기한 설정이 올바르지 않습니다.");
  let remaining = Math.round(hours * 60);
  let { day, minute } = seoulParts(receivedAt);
  // 업무시간 안으로 맞춘다
  if (!isWorkday(day, cal) || minute >= end) {
    day = nextWork(addDays(day, 1), cal);
    minute = start;
  } else if (minute < start) minute = start;
  for (let guard = 0; guard < 400; guard++) {
    const left = end - minute;
    if (remaining <= left) return atSeoul(day, minute + remaining);
    remaining -= left;
    day = nextWork(addDays(day, 1), cal);
    minute = start;
  }
  throw new Error("회신 기한을 계산할 수 없습니다 (근무일 설정 확인).");
}

function nextWork(d: string, cal: WorkCalendar): string {
  let x = d;
  for (let i = 0; i < 400; i++) {
    if (isWorkday(x, cal)) return x;
    x = addDays(x, 1);
  }
  throw new Error("근무일이 없습니다 (제조조건의 근무 요일·휴일 설정 확인).");
}

export interface AssigneeCandidate {
  id: string;
  role: "ceo" | "office" | "production" | "customer";
  active: boolean;
  openRequests: number;
  createdAt: string;
}

/** 담당자 선택 — 결과와 선택 이유를 함께 */
export function pickAssignee(c: { customerOwnerId?: string | null; settingAssigneeId?: string | null; members: AssigneeCandidate[] }): { memberId: string | null; rule: "CUSTOMER_OWNER" | "SETTING" | "LEAST_LOAD" | "CEO" | "NONE" } {
  const ok = (id?: string | null) => (id ? c.members.find((m) => m.id === id && m.active && (m.role === "office" || m.role === "ceo")) : undefined);
  const owner = ok(c.customerOwnerId);
  if (owner) return { memberId: owner.id, rule: "CUSTOMER_OWNER" };
  const setting = ok(c.settingAssigneeId);
  if (setting) return { memberId: setting.id, rule: "SETTING" };
  const office = c.members.filter((m) => m.active && m.role === "office").sort((a, b) => a.openRequests - b.openRequests || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  if (office[0]) return { memberId: office[0].id, rule: "LEAST_LOAD" };
  const ceo = c.members.filter((m) => m.active && m.role === "ceo").sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  if (ceo[0]) return { memberId: ceo[0].id, rule: "CEO" };
  return { memberId: null, rule: "NONE" };
}

export type RfqStatus = "SUBMITTED" | "IN_REVIEW" | "QUOTED" | "CHANGE_REQUESTED" | "CONVERTED" | "DECLINED" | "WITHDRAWN" | "EXPIRED";
export type QuoteStatus = "DRAFT" | "APPROVED" | "SENT" | "ACCEPTED" | "ORDERED" | "CHANGE_REQUESTED" | "REJECTED" | "EXPIRED" | "SUPERSEDED" | "VOID";

/** 회신이 필요한(고객이 기다리는) 요청인가 */
export function awaitingReply(rfq: RfqStatus): boolean {
  return rfq === "SUBMITTED" || rfq === "IN_REVIEW" || rfq === "CHANGE_REQUESTED";
}

export interface NextAction {
  key: string;
  label: string;
  /** 누가 할 일인가 */
  side: "STAFF" | "CUSTOMER" | "NONE";
}

/** 요청·최신 견적 상태 → 다음 행동 (직원·거래처 화면 공통) */
export function rfqNextAction(rfq: RfqStatus, quote: QuoteStatus | null, verdict: string | null): NextAction {
  if (rfq === "CONVERTED") return { key: "ORDER", label: "발주 확정됨 — 주문 화면에서 진행", side: "NONE" };
  if (rfq === "DECLINED") return { key: "CLOSED", label: "회신 불가로 종료", side: "NONE" };
  if (rfq === "WITHDRAWN") return { key: "CLOSED", label: "거래처가 철회", side: "NONE" };
  if (rfq === "EXPIRED") return { key: "REQUOTE", label: "견적 만료 — 필요하면 재견적", side: "STAFF" };
  if (quote === "SENT") return { key: "WAIT_CUSTOMER", label: "거래처 수락·변경 요청 대기", side: "CUSTOMER" };
  if (quote === "ACCEPTED") return { key: "CONFIRM_ORDER", label: "수락됨 — 발주 확정", side: "STAFF" };
  if (verdict === "BLOCKED") return { key: "REPLY_BLOCKED", label: "제조 불가 — 대안과 함께 회신", side: "STAFF" };
  if (quote === "APPROVED") return { key: "SEND", label: "승인됨 — 견적 발송", side: "STAFF" };
  if (rfq === "CHANGE_REQUESTED") return { key: "REQUOTE", label: "변경 요청 반영 — 재계산·승인", side: "STAFF" };
  if (quote === "DRAFT") return { key: "REVIEW", label: "판단 근거 확인 — 승인·발송", side: "STAFF" };
  return { key: "COMPUTE", label: "자동 계산 확인 — 견적 작성", side: "STAFF" };
}

/** 회신 기한 상태 (화면 표시용) */
export function dueState(dueAt: Date | string | null, now: Date, waiting: boolean): "NONE" | "OK" | "SOON" | "OVERDUE" {
  if (!waiting || !dueAt) return "NONE";
  const t = (typeof dueAt === "string" ? new Date(dueAt) : dueAt).getTime();
  if (t < now.getTime()) return "OVERDUE";
  if (t - now.getTime() <= 60 * 60_000) return "SOON";
  return "OK";
}
