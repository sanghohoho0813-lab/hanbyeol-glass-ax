/**
 * Evidence-First 실증 · AX Coach
 *
 * Proof Event: 업무 이벤트(domain_events)에서 자동으로 만든다 — "완료 버튼"이 아니라 실제 업무 이벤트가 근거.
 *   Trigger → Decision(근거·방법) → Human Approval → Action → Result → KPI Delta → Data Source → User/Time
 * AX Coach: 사용자별 오늘 할 일 최대 3개. 노출(SHOWN) → 채택(ADOPTED: 바로 이동) → 실행(VERIFIED: 정해진 업무 이벤트 발생)
 *   → 결과(result_status: 실행 뒤 14일 안의 결과 이벤트 — 수주·입금·재요청·약속일 안 전량 출하).
 *   다른 사람이 처리했거나 대상이 사라지면 만료(EXPIRED). 완료 버튼으로는 VERIFIED가 되지 않는다.
 * 추적 필드(v5.0 §7): 대상(entity) · 명령 요청 번호(commandId) · 연결 ID(correlationId = 사건번호/계획번호) · 결과 판정(outcome)
 * 거래처 역할은 실증·코치 표에 접근할 수 없으므로, 거래처가 만든 이벤트는 내부 사용자의 다음 명령(또는 동기화 명령)에서 처리한다.
 */
import { dayText } from "@/lib/shared/dateText";
import type { DataClass, EvidenceClass } from "@/lib/shared/roles";
import { v } from "@/lib/shared/v";
import { addDays, calendarDaysBetween, todaySeoul } from "@/lib/engine/calendar";
import { PILOT_DEFAULTS, RESULT_RULES, pilotOf, resultWindowOf } from "@/lib/engine/pilot";
import { CALIBRATION_FACTOR_LABEL } from "@/lib/engine/config";
import { AppError } from "@/lib/shared/errors";
import { DEFECT_CAUSE, DEFECT_TYPE } from "@/lib/client/labels";
import { VERDICT_NAME } from "@/lib/shared/verdict";
import { shipDatePassed } from "@/lib/shared/quoteDates";
import { elevated } from "../context";
import { billedShipment } from "./billing";
import { atRisk, shipForecast, type ShipForecast } from "./common";
import { command, insertRow, newId, registerAfterHook, type Cx } from "../kernel";
import type { Tx } from "../sql";

interface EventRow {
  seq: number;
  type: string;
  case_no: string | null;
  entity_type: string;
  entity_id: string;
  actor_member_id: string | null;
  actor_role: string | null;
  customer_id: string | null;
  payload: Record<string, unknown>;
  data_class: DataClass;
  created_at: Date | string;
  command?: string | null;
  command_id?: string | null;
}

export function evidenceClassOf(dc: DataClass, confirmed: boolean): EvidenceClass {
  if (dc === "LIVE") return confirmed ? "LIVE_VERIFIED" : "LIVE";
  return dc;
}

/** 처리한 최대 이벤트 번호 (운영 상태 표시용 — 처리 여부 판단은 evidence_processed) */
const PROOF_KEY = "proof:last_seq";

async function openProof(tx: Tx, type: string, caseNo: string | null, extra = ""): Promise<{ id: string; kpi: Record<string, unknown> } | undefined> {
  return (await tx.query<{ id: string; kpi: Record<string, unknown> }>(`select id, kpi from proof_events where event_type = $1 and case_no is not distinct from $2 and status = 'OPEN' ${extra} order by created_at desc limit 1`, [type, caseNo]))[0];
}

async function memberName(tx: Tx, id: string | null): Promise<string> {
  if (!id) return "-";
  if (id.startsWith("system:")) return "시스템(자동 접수)";
  return (await tx.query<{ name: string }>(`select name from members where id = $1`, [id]))[0]?.name ?? id;
}

/**
 * 아직 처리하지 않은 업무 이벤트 → Proof Event 생성·결과 확정, AX Coach 미션 검증
 *
 * 동시 처리(실제 Postgres, 연결 여러 개): 이벤트 번호는 커밋 순서가 아니라 추가 순서로 붙는다.
 * "마지막 번호" 하나만 기억하면, 먼저 번호를 받고 늦게 커밋된 이벤트를 영영 건너뛸 수 있다.
 * → 처리한 이벤트를 행 단위(evidence_processed)로 기록하고, 회사별 잠금으로 동시에 두 번 처리하지 않는다.
 *   조회 범위는 '10분 이상 지난 처리 기록의 최대 번호' 이후 (요청 하나는 60초 안에 끝나므로 그보다 늦게 커밋되는 이벤트는 없다).
 */
export async function syncEvidence(tx: Tx, companyId: string, now: Date) {
  await tx.query(`select pg_advisory_xact_lock(7240513, hashtext($1))`, [companyId]);
  const from = Number((await tx.query<{ s: number | string }>(`select coalesce(max(seq), 0) as s from evidence_processed where company_id = $1 and processed_at < now() - interval '10 minutes'`, [companyId]))[0]?.s ?? 0);
  const events = await tx.query<EventRow>(
    `select * from domain_events e where e.company_id = $1 and e.seq > $2 and not exists (select 1 from evidence_processed p where p.company_id = e.company_id and p.seq = e.seq) order by e.seq limit 500`,
    [companyId, from],
  );
  for (const e of events) {
    await proofFromEvent(tx, companyId, e, now);
    await verifyMissions(tx, e, now);
    await resolveMissionResults(tx, e);
    await tx.query(`insert into evidence_processed (company_id, seq) values ($1, $2) on conflict do nothing`, [companyId, e.seq]);
  }
  await closeMissionResults(tx, now);
  if (!events.length) return 0;
  const last = events[events.length - 1].seq;
  await tx.query(`insert into counters (company_id, key, value) values ($1, $2, $3) on conflict (company_id, key) do update set value = greatest(counters.value, excluded.value)`, [companyId, PROOF_KEY, last]);
  return events.length;
}

async function proofFromEvent(tx: Tx, companyId: string, e: EventRow, now: Date) {
  const p = e.payload ?? {};
  const base = { company_id: companyId, case_no: e.case_no, user_id: e.actor_member_id, source_event_seq: e.seq, created_at: new Date(e.created_at), entity_type: e.entity_type, entity_id: e.entity_id, command_id: e.command_id ?? null, correlation_id: e.case_no };
  const settle = (id: string, result: string, outcome: string, kpi: Record<string, unknown>, cls: string) =>
    tx.query(`update proof_events set result = $2, status = 'RESULT_CONFIRMED', result_confirmed_at = $3, kpi = kpi || $4::jsonb, evidence_class = $5, outcome = $6, result_event_seq = $7 where id = $1`, [id, result, new Date(e.created_at).toISOString(), JSON.stringify(kpi), cls, outcome, e.seq]);
  switch (e.type) {
    case "QUOTE_SENT": {
      const q = (await tx.query<{ supply_amount: number; approved_by: string | null; rfq_created: Date | string; verdict: string; est_cost: number; est_margin_rate: number; result: { decision: { reasons: { text: string; level: string }[] } } }>(
        `select q.supply_amount, q.approved_by, r.created_at as rfq_created, qc.verdict, qc.est_cost, qc.est_margin_rate, qc.result from quotes q join rfqs r on r.id = q.rfq_id join quote_costings qc on qc.quote_id = q.id where q.id = $1`,
        [e.entity_id],
      ))[0];
      if (!q) return;
      // 같은 사건의 이전 견적 차수 증거가 열려 있으면 '대체됨'으로 닫는다 (결과는 최신 차수에만)
      if (e.case_no) await tx.query(`update proof_events set status = 'CANCELLED', outcome = 'CANCELLED', result = '새 견적 차수로 대체', result_event_seq = $2 where event_type = 'QUOTE_DECISION' and case_no = $1 and status = 'OPEN'`, [e.case_no, e.seq]);
      const leadHours = Math.round(((new Date(e.created_at).getTime() - new Date(q.rfq_created).getTime()) / 3_600_000) * 10) / 10;
      const why = q.result.decision.reasons.filter((r) => r.level !== "INFO").slice(0, 3).map((r) => r.text).join(" / ");
      await insertRow(tx, "proof_events", {
        id: newId("prf"),
        ...base,
        event_type: "QUOTE_DECISION",
        trigger: `견적 요청 ${e.case_no}`,
        decision: `판정 ${VERDICT_NAME[q.verdict] ?? q.verdict} · 견적 ${q.supply_amount.toLocaleString()}원 · 예상원가 ${q.est_cost.toLocaleString()}원 · 마진 ${(((q.supply_amount - q.est_cost) / Math.max(1, q.supply_amount)) * 100).toFixed(1)}%`,
        decision_method: "규칙·최적화 계산(견적 엔진) → 담당자 승인",
        why,
        human_approval: await memberName(tx, q.approved_by),
        action: "견적 발송",
        kpi: { quoteLeadHours: leadHours, supply: q.supply_amount, estCost: q.est_cost },
        data_source: "quotes · quote_costings · rfqs",
        evidence_class: evidenceClassOf(e.data_class, false),
      });
      return;
    }
    case "ORDER_CONFIRMED":
    case "QUOTE_REJECTED":
    case "QUOTE_EXPIRED": {
      const pr = await openProof(tx, "QUOTE_DECISION", e.case_no);
      if (!pr) return;
      const result = e.type === "ORDER_CONFIRMED" ? `수주 확정 ${Number(p.supply ?? 0).toLocaleString()}원` : e.type === "QUOTE_REJECTED" ? `미수주 (거래처 거절: ${String(p.reason ?? "")})` : "미수주 (유효기간 만료)";
      await settle(pr.id, result, e.type === "ORDER_CONFIRMED" ? "SUCCESS" : "FAILURE", { won: e.type === "ORDER_CONFIRMED" }, evidenceClassOf(e.data_class, true));
      return;
    }
    case "PLAN_BUILT": {
      const sheets = Number(p.sheets ?? 0);
      const baseSheets = Number(p.baselineSheets ?? 0);
      const save = Number(p.baselineSheetCost ?? 0) - Number(p.sheetCost ?? 0);
      await insertRow(tx, "proof_events", {
        id: newId("prf"),
        ...base,
        case_no: String(p.planNo ?? ""),
        correlation_id: String(p.planNo ?? ""),
        event_type: "NESTING_PLAN",
        trigger: `생산계획 ${String(p.planNo)} (${(p.orders as string[] | undefined)?.length ?? 0}개 주문)`,
        decision: `최적화 배치 원판 ${sheets}장 (같은 조각·같은 조건 일반 방식 계산 ${baseSheets}장) · 잔재 ${Number(p.remnantsUsed ?? 0)}장 사용`,
        decision_method: "최적화 계산(여러 배치 시도) — 비교 기준도 계산값(시뮬레이션)",
        why: `활용률 ${(Number(p.utilization ?? 0) * 100).toFixed(1)}% vs 일반 방식 ${(Number(p.baselineUtilization ?? 0) * 100).toFixed(1)}% · 원판 원가 차이(계산) ${save.toLocaleString()}원`,
        human_approval: await memberName(tx, e.actor_member_id),
        action: "재단 계획 확정",
        kpi: { plannedSheets: sheets, baselineSheets: baseSheets, plannedSheetCost: p.sheetCost, baselineSheetCost: p.baselineSheetCost, comparisonClass: "SIMULATION" },
        data_source: "cut_plans (layout·metrics·baseline_metrics)",
        evidence_class: evidenceClassOf(e.data_class, false),
      });
      return;
    }
    case "CUT_DONE": {
      const pr = await openProof(tx, "NESTING_PLAN", String(p.planNo ?? ""));
      if (!pr) return;
      // 계획대로 소비했으면 SUCCESS, 원판을 추가로 썼으면 PARTIAL (계획과 실제가 달랐음)
      await settle(
        pr.id,
        `재단 완료 · 실제 소비 원판 ${Number(p.actualSheets ?? 0)}장 (계획 ${Number(p.plannedSheets ?? 0)}장${Number(p.extraSheets ?? 0) ? `, 추가 ${p.extraSheets}장` : ""}) · 잔재 ${Number(p.remnantsCreated ?? 0)}장 생성`,
        Number(p.extraSheets ?? 0) > 0 ? "PARTIAL" : "SUCCESS",
        { actualSheets: p.actualSheets, extraSheets: p.extraSheets },
        evidenceClassOf(e.data_class, true),
      );
      return;
    }
    case "DEFECT_FOUND": {
      await insertRow(tx, "proof_events", {
        id: newId("prf"),
        ...base,
        event_type: "QUALITY_REWORK",
        trigger: `검사 불합격 ${Number(p.failed ?? 0)}장 (${e.case_no})`,
        decision: "재제작 지시 (원인·유형 기록)",
        decision_method: "검사자 판정 → 재작업 자동 생성(규칙)",
        why: ((p.defects as { type: string; cause: string; qty: number }[] | undefined) ?? []).map((d) => `${DEFECT_TYPE[d.type] ?? d.type}(원인 ${DEFECT_CAUSE[d.cause] ?? d.cause}) ${d.qty}장`).join(", "),
        human_approval: await memberName(tx, e.actor_member_id),
        action: "재작업 생성",
        kpi: { failed: p.failed },
        data_source: "inspections · rework_orders",
        evidence_class: evidenceClassOf(e.data_class, false),
      });
      return;
    }
    case "REWORK_CLOSED": {
      // 같은 주문의 재작업이 모두 끝났을 때 품질·재작업 증거에 결과를 기록 (예상 vs 실제 비용)
      const orderId = String(p.orderId ?? "");
      const left = (await tx.query<{ n: number }>(`select count(*)::int as n from rework_orders where order_id = $1 and status in ('OPEN','IN_PROGRESS')`, [orderId]))[0]?.n ?? 0;
      if (left > 0) return;
      const rows = await tx.query<{ qty: number; status: string; decision: string; est_cost: number; actual_cost: number | null }>(`select qty, status, decision, est_cost, actual_cost from rework_orders where order_id = $1`, [orderId]);
      const done = rows.filter((x) => x.status === "DONE");
      const est = rows.reduce((s, x) => s + x.est_cost, 0);
      const act = done.reduce((s, x) => s + (x.actual_cost ?? x.est_cost), 0);
      const result = `재작업 종료 · 완료 ${done.reduce((s, x) => s + x.qty, 0)}장${rows.length > done.length ? ` · 취소 ${rows.length - done.length}건` : ""} · 비용 ${act.toLocaleString()}원 (예상 ${est.toLocaleString()}원${done.some((x) => x.actual_cost === null) ? ", 일부 실제 비용 미기록" : ""})`;
      const open = await tx.query<{ id: string }>(`select id from proof_events where event_type = 'QUALITY_REWORK' and case_no is not distinct from $1 and status = 'OPEN'`, [e.case_no]);
      for (const pr of open) await settle(pr.id, result, rows.length > done.length ? "PARTIAL" : "SUCCESS", { reworkEstCost: est, reworkActualCost: act }, evidenceClassOf(e.data_class, true));
      return;
    }
    case "ORDER_CLOSED":
    case "CLOSEOUT_RECOMPUTED": {
      const est = Number(p.estCost ?? 0);
      const act = Number(p.actualCost ?? 0);
      const pr = e.type === "CLOSEOUT_RECOMPUTED" ? await openProof(tx, "COST_VARIANCE", e.case_no, "or (event_type = 'COST_VARIANCE' and case_no = $2)") : undefined;
      const row = {
        trigger: `주문 종료 ${e.case_no}`,
        decision: `견적 예상원가 ${est.toLocaleString()}원`,
        decision_method: "원가 계산식(규칙) — 승인 시점 값과 비교",
        why: "예상(견적 스냅샷)과 실제(LOT 단가·실적 수량·완료 적재)를 같은 항목으로 비교",
        action: "원가 정산",
        result: `실제원가 ${act.toLocaleString()}원 · 차이 ${(act - est >= 0 ? "+" : "") + (act - est).toLocaleString()}원 (${est ? (((act - est) / est) * 100).toFixed(1) : "-"}%)${Number(p.missing ?? 0) ? ` · 미기록 항목 ${p.missing}개` : ""}`,
      };
      if (pr) await tx.query(`update proof_events set result = $2, kpi = $3, result_event_seq = $4 where id = $1`, [pr.id, row.result, JSON.stringify({ estCost: est, actualCost: act }), e.seq]);
      else
        await insertRow(tx, "proof_events", {
          id: newId("prf"),
          ...base,
          event_type: "COST_VARIANCE",
          ...row,
          human_approval: "-",
          kpi: { estCost: est, actualCost: act },
          data_source: "order_closeouts · inventory_moves · production_results",
          evidence_class: evidenceClassOf(e.data_class, true),
          status: "RESULT_CONFIRMED",
          result_confirmed_at: new Date(e.created_at),
          // 원가 정산은 성공·실패가 아니라 사실 기록 (예상-실제 차이)
          outcome: "RECORDED",
          result_event_seq: e.seq,
        });
      return;
    }
    case "PRIORITY_CHANGED": {
      await insertRow(tx, "proof_events", {
        id: newId("prf"),
        ...base,
        event_type: "RUSH_REPLAN",
        trigger: `우선순위 변경 ${e.case_no} (${p.from}→${p.to})`,
        decision: `전체 생산계획 재계산 · 출하일 변경 주문 ${Number(p.impacts ?? 0)}건`,
        decision_method: "최적화 계산(설비 용량을 반영한 일정)",
        why: String(p.reason ?? ""),
        human_approval: await memberName(tx, e.actor_member_id),
        action: "우선순위 적용",
        result: "",
        kpi: { impacts: p.impacts },
        data_source: "orders · production_jobs",
        evidence_class: evidenceClassOf(e.data_class, false),
      });
      return;
    }
    case "PLAN_CANCELLED": {
      // 취소된 생산계획의 배치 증거는 결과 없이 닫는다
      await tx.query(`update proof_events set status = 'CANCELLED', outcome = 'CANCELLED', evidence_class = 'CANCELLED', result = '생산계획 취소', result_event_seq = $2 where event_type = 'NESTING_PLAN' and case_no = $1 and status = 'OPEN'`, [String(p.planNo ?? ""), e.seq]);
      return;
    }
    case "SHIPMENT_DISPATCHED": {
      // 긴급 재계획의 결과: 그 주문이 전량 출하된 날이 약속일 안인가
      if (p.orderStatus !== "SHIPPED" || !e.case_no) return;
      const pr = await openProof(tx, "RUSH_REPLAN", e.case_no);
      if (!pr) return;
      const ot = await onTimeOf(tx, e.case_no, e.created_at);
      await settle(pr.id, `전량 출하 ${dayText(ot.shipDay)} · 약속 출하일 ${dayText(ot.promised)} → ${ot.ok ? "약속일 준수" : "약속일 지남"}`, ot.ok ? "SUCCESS" : "FAILURE", { onTime: ot.ok }, evidenceClassOf(e.data_class, true));
      return;
    }
    case "ORDER_CANCELLED": {
      await tx.query(`update proof_events set evidence_class = 'CANCELLED', outcome = 'CANCELLED', result_event_seq = $2 where case_no = $1 and status = 'OPEN'`, [e.case_no, e.seq]);
      return;
    }
  }
  void now;
}

// ─────────────── AX Coach ───────────────

export interface MissionDraft {
  kind: string;
  targetType: string;
  targetId: string;
  caseNo: string | null;
  title: string;
  reason: string;
  expectedEffect: string;
  route: string;
  verifyEvent: string;
  score: number;
}

/** 미션 검증: 이벤트가 미션 대상과 맞으면 VERIFIED (미션 주인이 한 일만), 다른 사람이 했으면 EXPIRED */
async function verifyMissions(tx: Tx, e: EventRow, now: Date) {
  const targets = new Set<string>([e.entity_id]);
  const p = e.payload ?? {};
  if (typeof p.rfqId === "string") targets.add(p.rfqId);
  if (typeof p.orderId === "string") targets.add(p.orderId);
  for (const o of (p.orders as string[] | undefined) ?? []) targets.add(o);
  if (e.customer_id) targets.add(e.customer_id);
  if (e.case_no) targets.add(e.case_no);
  // 할 일로 남긴 연락(완료 안 됨)은 실행이 아니다
  if (e.type === "CRM_ACTIVITY_LOGGED" && p.done === false) return;
  const open = await tx.query<{ id: string; member_id: string; verify_event: string; target_id: string; case_no: string | null; kind: string }>(
    `select id, member_id, verify_event, target_id, case_no, kind from coach_missions where status in ('SHOWN','ADOPTED') and target_id = any($1) order by shown_at desc`,
    [[...targets]],
  );
  const seen = new Set<string>();
  for (const m of open) {
    if (!m.verify_event.split("|").includes(e.type)) continue;
    // 사건이 정해진 추천은 같은 사건의 이벤트로만 (같은 거래처의 다른 사건 기록으로 실행 처리하지 않는다)
    if (m.case_no && e.case_no && m.case_no !== e.case_no) continue;
    // 같은 사람·같은 대상의 추천이 여러 날 남아 있으면 최신 1건만 실행으로, 나머지는 만료
    const k = `${m.member_id}|${m.kind}|${m.target_id}`;
    if (seen.has(k)) {
      await tx.query(`update coach_missions set status = 'EXPIRED', dismissed_reason = '같은 대상의 최신 추천으로 처리' where id = $1`, [m.id]);
      continue;
    }
    seen.add(k);
    if (m.member_id === e.actor_member_id)
      await tx.query(`update coach_missions set status = 'VERIFIED', verified_at = $2, verify_event_seq = $3, result_status = case when kind = any($4) then 'PENDING' else 'NOT_APPLICABLE' end where id = $1`, [m.id, new Date(e.created_at).toISOString(), e.seq, Object.keys(RESULT_RULES)]);
    else await tx.query(`update coach_missions set status = 'EXPIRED', dismissed_reason = $2 where id = $1`, [m.id, e.actor_role === "customer" ? "거래처가 먼저 처리" : "다른 담당자가 처리"]);
  }
  void now;
}

/** 주문(사건번호)의 약속 출하일과 이벤트 날짜(서울) 비교 */
async function onTimeOf(tx: Tx, caseNo: string, at: Date | string): Promise<{ ok: boolean; promised: string | null; shipDay: string }> {
  const o = (await tx.query<{ promised_date: string | null }>(`select coalesce(kpi_due_date, promised_date) as promised_date from orders where case_no = $1 limit 1`, [caseNo]))[0];
  const shipDay = todaySeoul(new Date(at));
  const promised = o?.promised_date ?? null;
  return { ok: !!promised && shipDay <= promised, promised, shipDay };
}

const RESULT_NOTE: Record<string, string> = {
  ORDER_CONFIRMED: "수주 확정",
  QUOTE_REJECTED: "거래처 거절 (미수주)",
  QUOTE_EXPIRED: "유효기간 만료 (미수주)",
  RFQ_SUBMITTED: "거래처 재요청 접수",
  PAYMENT_RECORDED: "입금 기록",
  INVOICE_VOIDED: "청구 취소",
};

/** 실행(VERIFIED)된 추천의 결과: 실행 뒤에 생긴 결과 이벤트만 인정 (같은 사건번호 또는 같은 대상) */
async function resolveMissionResults(tx: Tx, e: EventRow) {
  const shippedAll = e.type === "SHIPMENT_DISPATCHED" && e.payload?.orderStatus === "SHIPPED";
  const kinds = Object.entries(RESULT_RULES)
    .filter(([, r]) => r.success.includes(e.type) || r.failure.includes(e.type) || (r.onTime && shippedAll))
    .map(([k]) => k);
  if (!kinds.length) return;
  const ids = [e.customer_id, e.entity_id].filter((x): x is string => !!x);
  const rows = await tx.query<{ id: string; kind: string; case_no: string | null; target_id: string; verified_at: Date | string }>(
    `select id, kind, case_no, target_id, verified_at from coach_missions where status = 'VERIFIED' and result_status = 'PENDING' and kind = any($1) and ((case_no is not null and case_no = $2) or target_id = any($3))`,
    [kinds, e.case_no, ids],
  );
  for (const m of rows) {
    const rule = RESULT_RULES[m.kind];
    if (rule.match === "case" ? !e.case_no || m.case_no !== e.case_no : !ids.includes(m.target_id)) continue;
    if (new Date(e.created_at).getTime() < new Date(m.verified_at).getTime()) continue;
    // 결과 판정 기간이 지난 뒤의 이벤트는 그 추천의 결과로 보지 않는다
    if (new Date(e.created_at).getTime() > new Date(m.verified_at).getTime() + resultWindowOf(m.kind) * 86_400_000) continue;
    let status: "SUCCESS" | "FAILURE";
    let note: string;
    if (rule.onTime) {
      const ot = await onTimeOf(tx, e.case_no!, e.created_at);
      status = ot.ok ? "SUCCESS" : "FAILURE";
      note = `전량 출하 ${ot.shipDay} · 약속 ${ot.promised ?? "-"}${ot.ok ? "" : " (지남)"}`;
    } else {
      status = rule.success.includes(e.type) ? "SUCCESS" : "FAILURE";
      note = RESULT_NOTE[e.type] ?? e.type;
    }
    await tx.query(`update coach_missions set result_status = $2, result_at = $3, result_note = $4, result_event_seq = $5 where id = $1`, [m.id, status, new Date(e.created_at).toISOString(), note, e.seq]);
  }
}

/** 결과 판정 기간이 지난 추천은 '결과 없음' · 이전 버전에서 실행된 추천은 결과 단계 채움 */
async function closeMissionResults(tx: Tx, now: Date) {
  await tx.query(`update coach_missions set result_status = case when kind = any($1) then 'PENDING' else 'NOT_APPLICABLE' end where status = 'VERIFIED' and result_status is null`, [Object.keys(RESULT_RULES)]);
  // 모든 명령 뒤에 도는 계산 → 종류마다 따로 묻지 않고 한 번에 (종류별 판정 기간은 그대로)
  const kinds = Object.keys(RESULT_RULES);
  await tx.query(
    `update coach_missions m set result_status = 'NO_RESULT', result_at = $1, result_note = '실행 뒤 ' || w.days || '일 안에 결과 이벤트 없음'
     from unnest($2::text[], $3::int[]) as w(kind, days)
     where m.kind = w.kind and m.status = 'VERIFIED' and m.result_status = 'PENDING' and m.verified_at < $1::timestamptz - make_interval(days => w.days)`,
    [now.toISOString(), kinds, kinds.map((k) => resultWindowOf(k))],
  );
}

/** 서울 시각 HH:mm (오늘이 아니면 MM-DD HH:mm) */
function kstHm(t: Date | string): string {
  const k = new Date(new Date(t).getTime() + 9 * 3600_000).toISOString();
  return `${k.slice(5, 10)} ${k.slice(11, 16)}`;
}

/** 현재 데이터에서 사용자별 미션 후보 계산 (점수 = 걸린 금액·긴급도) */
export async function missionCandidates(tx: Tx, role: string, today: string, memberId?: string, now: Date = new Date(), known?: Map<string, ShipForecast>): Promise<MissionDraft[]> {
  const out: MissionDraft[] = [];
  const settings = (await tx.query<{ settings: { followUpDays?: number } }>(`select settings from companies limit 1`))[0]?.settings ?? {};
  const follow = settings.followUpDays ?? 3;
  if (role === "office" || role === "ceo") {
    // 사무실: 내가 담당이거나 담당이 없는 요청만 (다른 담당자의 요청은 그 사람의 미션) · 대표: 하한가 미만 승인 판단
    const pending = await tx.query<{ rfq_id: string; case_no: string; customer: string; created_at: Date | string; supply: number; verdict: string; below: boolean; reply_due_at: Date | string | null; assignee_member_id: string | null }>(
      `select r.id as rfq_id, r.case_no, c.name as customer, r.created_at, q.supply_amount as supply, qc.verdict, coalesce((qc.override->>'belowFloor')::boolean, false) as below, r.reply_due_at, r.assignee_member_id
       from rfqs r join customers c on c.id = r.customer_id join quotes q on q.rfq_id = r.id and q.status = 'DRAFT' join quote_costings qc on qc.quote_id = q.id
       where r.status in ('SUBMITTED','IN_REVIEW','CHANGE_REQUESTED') order by r.reply_due_at nulls last, r.created_at limit 20`,
    );
    for (const r of pending) {
      const hours = Math.max(0, Math.round((now.getTime() - new Date(r.created_at).getTime()) / 3_600_000));
      if (role === "ceo" && !r.below) continue;
      if (role === "office" && memberId && r.assignee_member_id && r.assignee_member_id !== memberId) continue;
      const overdue = !!r.reply_due_at && new Date(r.reply_due_at).getTime() < now.getTime();
      const dueNote = r.reply_due_at ? (overdue ? " · 회신 기한 지남" : ` · 회신 기한 ${kstHm(r.reply_due_at)}`) : "";
      const blocked = r.verdict === "BLOCKED";
      out.push({
        kind: role === "ceo" ? "APPROVE_BELOW_FLOOR" : blocked ? "QUOTE_BLOCKED_REPLY" : "QUOTE_PENDING",
        targetType: "rfq",
        targetId: r.rfq_id,
        caseNo: r.case_no,
        title: role === "ceo" ? `${r.case_no} 하한가 미만 견적 승인 판단` : blocked ? `${r.case_no} ${r.customer} 제조 불가 — 사양 변경 안내 또는 회신` : `${r.case_no} ${r.customer} 견적 검토·발송`,
        reason: blocked ? `접수 ${hours}시간 경과${dueNote} · 안전·필수 제조조건 위반으로 승인할 수 없음 · 대안 사양과 함께 회신 필요` : `접수 ${hours}시간 경과${dueNote} · 엔진 판정 ${VERDICT_NAME[r.verdict] ?? r.verdict} · 견적 ${r.supply.toLocaleString()}원`,
        expectedEffect: blocked ? "거래처가 기다리지 않게 빠른 회신 → 재요청·수주 기회 유지" : "견적 처리시간(KPI-3) 단축 → 수주 가능성 상승",
        route: `/ax/quotes/${r.rfq_id}`,
        verifyEvent: role === "ceo" ? "QUOTE_APPROVED|QUOTE_SENT" : blocked ? "RFQ_DECLINED" : "QUOTE_SENT",
        score: r.supply / 1000 + hours * 50 + (blocked ? 2000 : 0) + (overdue ? 5000 : 0),
      });

    }
    if (role === "office") {
      // 거래처 문의: 내 담당(또는 담당 없음) · 답변 이벤트로 검증
      const inq = await tx.query<{ id: string; subject: string; customer: string; case_no: string | null; reply_due_at: Date | string | null; assignee_member_id: string | null }>(
        `select i.id, i.subject, c.name as customer, i.case_no, i.reply_due_at, i.assignee_member_id from inquiries i join customers c on c.id = i.customer_id where i.status = 'OPEN' order by i.reply_due_at nulls last limit 10`,
      );
      for (const i of inq) {
        if (memberId && i.assignee_member_id && i.assignee_member_id !== memberId) continue;
        const overdue = !!i.reply_due_at && new Date(i.reply_due_at).getTime() < now.getTime();
        out.push({ kind: "INQUIRY_REPLY", targetType: "inquiry", targetId: i.id, caseNo: i.case_no, title: `${i.customer} 문의 답변 — ${i.subject.slice(0, 30)}`, reason: i.reply_due_at ? (overdue ? "회신 기한 지남 · 거래처가 답변을 기다리는 중" : `회신 기한 ${kstHm(i.reply_due_at)}`) : "답변 대기", expectedEffect: "거래처 응답 속도 → 재주문·신뢰", route: `/ax/customers?tab=inquiries&i=${i.id}`, verifyEvent: "INQUIRY_ANSWERED", score: 1200 + (overdue ? 5000 : 0) });
      }
      const sent = await tx.query<{ quote_id: string; rfq_id: string; customer_id: string; case_no: string; customer: string; sent_at: Date | string; supply: number; valid_until: string; ship_date: string | null; status: string; assignee_member_id: string | null }>(
        `select q.id as quote_id, q.rfq_id, q.customer_id, q.case_no, c.name as customer, q.sent_at, q.supply_amount as supply, q.valid_until, q.ship_date, q.status, r.assignee_member_id
           from quotes q join customers c on c.id = q.customer_id join rfqs r on r.id = q.rfq_id
          where q.status in ('SENT','ACCEPTED') and not exists (select 1 from orders o where o.quote_id = q.id) order by q.sent_at limit 20`,
      );
      for (const q of sent) {
        // 출하 가능일이 지난 견적은 거래처가 발주할 수 없다 (D-37) — '회신 확인' 연락이 아니라 새 출하일로 다시 견적이 할 일
        if (shipDatePassed(q.ship_date, today)) {
          if (memberId && q.assignee_member_id && q.assignee_member_id !== memberId) continue;
          out.push({ kind: "QUOTE_SHIP_PASSED", targetType: "rfq", targetId: q.rfq_id, caseNo: q.case_no, title: `${q.case_no} ${q.customer} 새 출하일로 다시 견적`, reason: `출하 가능일 ${dayText(q.ship_date)} 지남 · 거래처가 이 견적으로 발주할 수 없음${q.status === "ACCEPTED" ? " (수락만 되고 발주 전)" : ""}`, expectedEffect: "지킬 수 없는 날짜 약속 없이 수주 기회 유지", route: `/ax/quotes/${q.rfq_id}`, verifyEvent: "QUOTE_SENT", score: 4000 + q.supply / 1500 });
          continue;
        }
        if (q.status !== "SENT") continue;
        const days = calendarDaysBetween(todaySeoul(new Date(q.sent_at)), today);
        if (days < follow) continue;
        out.push({ kind: "QUOTE_FOLLOWUP", targetType: "customer", targetId: q.customer_id, caseNo: q.case_no, title: `${q.customer} 견적 회신 확인 (${q.case_no})`, reason: `발송 ${days}일째 미회신 · ${q.supply.toLocaleString()}원 · 유효 ${dayText(q.valid_until)}`, expectedEffect: "미회신 견적 회수 → 수주 전환율(KPI-2) 개선", route: `/ax/customers/${q.customer_id}`, verifyEvent: "CRM_ACTIVITY_LOGGED|QUOTE_ACCEPTED|ORDER_CONFIRMED|QUOTE_REJECTED", score: q.supply / 1500 + days * 30 });
      }
      const ship = await tx.query<{ order_id: string; case_no: string; customer: string; total: number }>(
        `select distinct o.id as order_id, o.case_no, c.name as customer, o.supply_amount as total from shipments s join orders o on o.id = s.order_id join customers c on c.id = o.customer_id where s.status in ('DISPATCHED','DELIVERED') and not ${billedShipment()} order by o.supply_amount desc, o.id limit 10`,
      );
      for (const s of ship) out.push({ kind: "INVOICE_MISSING", targetType: "order", targetId: s.order_id, caseNo: s.case_no, title: `${s.case_no} 출하분 청구서 발행`, reason: `${s.customer} 출하 완료 · 청구 미발행`, expectedEffect: "매출채권 확정 → 현금흐름", route: `/ax/finance?order=${s.order_id}`, verifyEvent: "INVOICE_ISSUED", score: s.total / 1200 });
      const reorders = await reorderSignals(tx, today);
      for (const r of reorders.filter((x) => x.due)) out.push({ kind: "REORDER_DUE", targetType: "customer", targetId: r.customerId, caseNo: null, title: `${r.name} 재주문 제안 연락`, reason: `평균 주문 간격 ${r.avgDays}일 · 마지막 주문 ${dayText(r.lastDate)} · 예상 시점 ${dayText(r.nextDate)}`, expectedEffect: "반복 주문 확보 (매출 성장)", route: `/ax/customers/${r.customerId}`, verifyEvent: "CRM_ACTIVITY_LOGGED|RFQ_SUBMITTED", score: r.avgAmount / 2000 });
    }
    const overdue = await tx.query<{ invoice_id: string; customer_id: string; customer: string; outstanding: number; due_on: string; case_no: string }>(
      `select i.id as invoice_id, i.customer_id, c.name as customer, (i.total - coalesce((select sum(p.amount) from payments p where p.invoice_id = i.id and p.status = 'ACTIVE'),0))::int as outstanding, i.due_on, o.case_no
       from invoices i join customers c on c.id = i.customer_id join orders o on o.id = i.order_id where i.status in ('ISSUED','PARTIALLY_PAID') and i.due_on < $1 order by i.due_on limit 10`,
      [today],
    );
    for (const i of overdue) out.push({ kind: "OVERDUE", targetType: "customer", targetId: i.customer_id, caseNo: i.case_no, title: `${i.customer} 미수금 확인`, reason: `결제 기한 ${dayText(i.due_on)} 경과 · 미수 ${i.outstanding.toLocaleString()}원`, expectedEffect: "미수금 회수", route: `/ax/finance?customer=${i.customer_id}`, verifyEvent: "PAYMENT_RECORDED|CRM_ACTIVITY_LOGGED", score: i.outstanding / 1000 });
    if (role === "ceo") {
      const cal = await tx.query<{ id: string; factor: string; sample_n: number }>(`select id, factor, sample_n from calibration_proposals where status = 'PROPOSED' limit 3`);
      for (const c of cal) out.push({ kind: "CALIBRATION", targetType: "calibration", targetId: c.id, caseNo: null, title: `원가 보정 제안 검토 (${CALIBRATION_FACTOR_LABEL[c.factor] ?? c.factor})`, reason: `종료 주문 ${c.sample_n}건의 예상-실제 차이`, expectedEffect: "다음 견적의 원가 정확도 개선", route: "/ax/profit", verifyEvent: "CALIBRATION_DECIDED", score: 800 });
    }
  }
  if (role === "production" || role === "ceo") {
    const unplanned = await tx.query<{ id: string; case_no: string; customer: string; promised_date: string | null; supply: number }>(
      `select o.id, o.case_no, c.name as customer, o.promised_date, o.supply_amount as supply from orders o join customers c on c.id = o.customer_id where o.status = 'CONFIRMED' order by o.promised_date nulls last limit 10`,
    );
    if (role === "production")
      for (const o of unplanned) out.push({ kind: "PLAN_NEEDED", targetType: "order", targetId: o.id, caseNo: o.case_no, title: `${o.case_no} 생산계획 수립`, reason: `약속 출하일 ${dayText(o.promised_date)} · ${o.customer}`, expectedEffect: "원판 배치·통합 생산으로 원가 절감 (KPI-1)", route: `/ax/production?select=${o.id}`, verifyEvent: "PLAN_BUILT", score: 1500 - (o.promised_date ? calendarDaysBetween(today, o.promised_date) * 40 : 0) });
    // 대시보드는 이미 계산한 예상을 넘긴다 (같은 배치를 두 번 계산하지 않게)
    const forecast = known ?? (await shipForecast(tx, today));
    const lateIds = [...forecast].filter(([, f]) => atRisk(f)).map(([id]) => id);
    const late = lateIds.length ? await tx.query<{ id: string; case_no: string; customer: string; promised_date: string; supply: number }>(
      `select o.id, o.case_no, c.name as customer, o.promised_date, o.supply_amount as supply from orders o join customers c on c.id = o.customer_id where o.id = any($1) order by o.promised_date, o.id limit 10`,
      [lateIds],
    ) : [];
    for (const o of late) out.push({ kind: "LATE_RISK", targetType: "order", targetId: o.id, caseNo: o.case_no, title: `${o.case_no} 납기 지연 위험 대응`, reason: `약속 ${dayText(o.promised_date)} → ${forecast.get(o.id)!.noSheet ? "맞는 원판 규격이 없어 출하일 계산 불가" : `지금 기준 예상 출하 ${dayText(forecast.get(o.id)!.ship)}`} · ${o.customer}${forecast.get(o.id)!.sheetsToOrder ? ` · 원판 ${forecast.get(o.id)!.sheetsToOrder}장 발주 필요` : forecast.get(o.id)!.materialOn ? ` · 원판 입고 ${dayText(forecast.get(o.id)!.materialOn)} 대기` : ""}`, expectedEffect: "납기 준수율(KPI-3 보조) 방어", route: forecast.get(o.id)!.sheetsToOrder ? "/ax/optimize?tab=needs" : `/ax/production?order=${o.id}`, verifyEvent: "PRIORITY_CHANGED|DUE_CHANGED|PLAN_BUILT|RESULT_RECORDED|INSPECTION_RECORDED|SHEET_ORDERED|SHEET_ORDER_MOVED", score: 3000 + o.supply / 1000 });
    if (role === "production") {
      const released = await tx.query<{ id: string; plan_no: string; planned_date: string }>(`select id, plan_no, planned_date from cut_plans where status = 'RELEASED' order by planned_date limit 5`);
      for (const p of released) out.push({ kind: "CUT_PENDING", targetType: "cut_plan", targetId: p.id, caseNo: p.plan_no, title: `${p.plan_no} 재단 완료 기록`, reason: `작업일 ${dayText(p.planned_date)} · 원판 소비·잔재를 기록해야 실제 원가가 남습니다`, expectedEffect: "실제 원판 사용원가(KPI-1) 실측", route: `/ax/production?plan=${p.id}`, verifyEvent: "CUT_DONE", score: 1800 });
      const rework = await tx.query<{ id: string; order_id: string; case_no: string; qty: number }>(`select r.id, r.order_id, o.case_no, r.qty from rework_orders r join orders o on o.id = r.order_id where r.status in ('OPEN','IN_PROGRESS') limit 5`);
      for (const r of rework) out.push({ kind: "REWORK_OPEN", targetType: "order", targetId: r.order_id, caseNo: r.case_no, title: `${r.case_no} 재작업 ${r.qty}장 처리`, reason: "불합격분 재제작이 끝나야 출하할 수 있습니다", expectedEffect: "납기·재작업 손실 관리", route: `/ax/quality?order=${r.order_id}`, verifyEvent: "REWORK_CLOSED|REWORK_UPDATED|PLAN_BUILT", score: 2200 });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/** 거래처별 재주문 신호 (주문 2건 이상: 평균 간격으로 다음 예상 시점) */
export async function reorderSignals(tx: Tx, today: string) {
  const rows = await tx.query<{ customer_id: string; name: string; dates: string[]; amounts: number[] }>(
    `select o.customer_id, c.name, array_agg(to_char(o.confirmed_at at time zone 'Asia/Seoul', 'YYYY-MM-DD') order by o.confirmed_at) as dates, array_agg(o.supply_amount order by o.confirmed_at) as amounts
     from orders o join customers c on c.id = o.customer_id where o.status <> 'CANCELLED' group by o.customer_id, c.name having count(*) >= 2`,
  );
  const open = new Set((await tx.query<{ customer_id: string }>(`select distinct customer_id from rfqs where status in ('SUBMITTED','IN_REVIEW','QUOTED','CHANGE_REQUESTED')`)).map((r) => r.customer_id));
  return rows.map((r) => {
    const gaps: number[] = [];
    for (let i = 1; i < r.dates.length; i++) gaps.push(calendarDaysBetween(r.dates[i - 1], r.dates[i]));
    const avg = Math.max(1, Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length));
    const last = r.dates[r.dates.length - 1];
    const next = addDays(last, avg);
    return { customerId: r.customer_id, name: r.name, orders: r.dates.length, avgDays: avg, lastDate: last, nextDate: next, avgAmount: Math.round(r.amounts.reduce((s, x) => s + x, 0) / r.amounts.length), due: !open.has(r.customer_id) && calendarDaysBetween(today, next) <= 3, hasOpen: open.has(r.customer_id) };
  });
}

/** 오늘의 미션 갱신 (최대 3개) — 이미 만든 미션은 유지, 대상이 사라진 미션은 만료 */
export const refreshCoach = command({ name: "coach.refresh", roles: ["ceo", "office", "production"], args: v.obj({}) }).run(async (cx) => {
  await elevated(cx.tx, () => syncEvidence(cx.tx, cx.actor.companyId, cx.now));
  // 지난날 열린 추천은 오늘 추천으로 대체 (같은 대상의 추천이 날마다 쌓여 한 번의 처리로 여러 건이 실행되지 않게)
  await cx.tx.query(`update coach_missions set status = 'EXPIRED', dismissed_reason = '다음 날 새 추천으로 대체' where member_id = $1 and day < $2 and status in ('SHOWN','ADOPTED')`, [cx.actor.memberId, cx.today]);
  const cands = await missionCandidates(cx.tx, cx.actor.role, cx.today, cx.actor.memberId, cx.now);
  const todays = await cx.tx.query<{ id: string; kind: string; target_id: string; status: string }>(`select id, kind, target_id, status from coach_missions where member_id = $1 and day = $2`, [cx.actor.memberId, cx.today]);
  const live = new Set(cands.map((c) => `${c.kind}|${c.targetId}`));
  for (const m of todays.filter((t) => ["SHOWN", "ADOPTED"].includes(t.status) && !live.has(`${t.kind}|${t.target_id}`)))
    await cx.tx.query(`update coach_missions set status = 'EXPIRED', dismissed_reason = '대상 업무가 이미 처리되었거나 사라짐' where id = $1`, [m.id]);
  const active = todays.filter((t) => ["SHOWN", "ADOPTED"].includes(t.status) && live.has(`${t.kind}|${t.target_id}`)).length;
  let slots = Math.max(0, 3 - active);
  for (const c of cands) {
    if (slots <= 0) break;
    if (todays.some((t) => t.kind === c.kind && t.target_id === c.targetId)) continue;
    await insertRow(cx.tx, "coach_missions", { id: newId("msn"), company_id: cx.actor.companyId, member_id: cx.actor.memberId, day: cx.today, kind: c.kind, target_type: c.targetType, target_id: c.targetId, case_no: c.caseNo, title: c.title, reason: c.reason, expected_effect: c.expectedEffect, route: c.route, verify_event: c.verifyEvent, status: "SHOWN", shown_at: cx.now, data_class: cx.dataClass });
    slots--;
  }
  return { ok: true };
});

export const adoptMission = command({ name: "coach.adopt", roles: ["ceo", "office", "production"], args: v.obj({ missionId: v.id("msn_") }) }).run(async (cx, a) => {
  await cx.tx.query(`update coach_missions set status = 'ADOPTED', adopted_at = coalesce(adopted_at, $3) where id = $1 and member_id = $2 and status = 'SHOWN'`, [a.missionId, cx.actor.memberId, cx.now.toISOString()]);
  return { ok: true };
});

export const dismissMission = command({ name: "coach.dismiss", roles: ["ceo", "office", "production"], args: v.obj({ missionId: v.id("msn_"), reason: v.str({ min: 1, max: 200, label: "사유" }) }) }).run(async (cx, a) => {
  await cx.tx.query(`update coach_missions set status = 'DISMISSED', dismissed_reason = $3 where id = $1 and member_id = $2 and status in ('SHOWN','ADOPTED')`, [a.missionId, cx.actor.memberId, a.reason]);
  return { ok: true };
});

/** 12주 실증 파일럿 조건 (대표) — 저장하면 '현장 합의됨'으로 표시. 저장 전에는 데모 기본값(가설) */
export const updatePilot = command({
  name: "pilot.update",
  roles: ["ceo"],
  args: v.obj({
    startDate: v.opt(v.date()),
    owner: v.str({ min: 1, max: 40, label: "파일럿 담당자" }),
    scope: v.str({ min: 4, max: 300, label: "대상 업무" }),
    targetCount: v.int({ min: 1, max: 10_000, label: "대상 수" }),
    exclusions: v.str({ min: 2, max: 300, label: "제외 조건" }),
    stopCriteria: v.str({ min: 4, max: 300, label: "중단 기준" }),
    cadence: v.str({ min: 2, max: 120, label: "측정 주기" }),
  }),
}).run(async (cx, a) => {
  const c = (await cx.tx.query<{ settings: Record<string, unknown> }>(`select settings from companies where id = $1 for update`, [cx.actor.companyId]))[0];
  if (!c) throw new AppError("NOT_FOUND", "회사를 찾을 수 없습니다.");
  const before = pilotOf(c.settings.pilot ?? PILOT_DEFAULTS);
  const pilot = { ...a, startDate: a.startDate ?? null, agreed: true };
  await cx.tx.query(`update companies set settings = $2, updated_at = now() where id = $1`, [cx.actor.companyId, JSON.stringify({ ...c.settings, pilot })]);
  await cx.audit("company", cx.actor.companyId, { pilot: before }, { pilot });
  await cx.emit({ type: "PILOT_UPDATED", entityType: "company", entityId: cx.actor.companyId, payload: { startDate: pilot.startDate, targetCount: pilot.targetCount } });
  return { pilot };
});

export const syncNow = command({ name: "evidence.sync", roles: ["ceo", "office", "production"], args: v.obj({}) }).run(async (cx) => ({ processed: await elevated(cx.tx, () => syncEvidence(cx.tx, cx.actor.companyId, cx.now)) }));

/** 모든 내부 명령 뒤에 실증·코치 동기화 (거래처 명령은 RLS상 불가 → 다음 내부 명령에서 처리) */
registerAfterHook(async (cx: Cx) => {
  if (cx.actor.role === "customer") return;
  // 실증 동기화는 원가·업무 이벤트 상세를 읽으므로 서버 정의 계산으로 (영업·생산 DB 역할은 원가 표를 읽을 수 없다)
  await elevated(cx.tx, () => syncEvidence(cx.tx, cx.actor.companyId, cx.now));
});
