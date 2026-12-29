/** 내부: 대시보드 · 사이드바 배지 · 출하·매출·청구 · 운영 관리 · 설정 */
import { costConfirmed, costSourceLabel } from "@/lib/engine/config";
import { v } from "@/lib/shared/v";
import { missingCompanyInfo, pickCompanyInfo } from "@/lib/shared/companyInfo";
import { AppError } from "@/lib/shared/errors";
import { addDays, calendarDaysBetween } from "@/lib/engine/calendar";
import { KPI_CONTRACTS } from "@/lib/engine/kpi";
import { lateFee } from "@/lib/engine/lateFee";
import { query } from "../kernel";
import { appMode } from "../mode";
import { activeConfig, activeCost, availableRemnants, glassNames, materialPlan, atRisk, shipForecast, TO_SHIP_STATUSES } from "../domain/common";
import { missionCandidates, reorderSignals } from "../domain/evidence";
import { computeKpis, sampleClass } from "./evidence";
import { costOk, marginGradeSql, redactKpis } from "./redact";
import { invoiceRows, PAGE_ARGS, paymentRows, shipmentRows } from "./lists";
import { billedShipment, outstandingOf } from "../domain/billing";
import { elevated } from "../context";
import { awaitingReply, dueState, rfqNextAction, type QuoteStatus, type RfqStatus } from "@/lib/engine/intake";

const INTERNAL = ["ceo", "office", "production"] as const;

const n = async (tx: { query: <T>(s: string, p?: unknown[]) => Promise<T[]> }, sql: string, p: unknown[] = []) => Number((await tx.query<{ n: number }>(sql, p))[0]?.n ?? 0);

export const shell = query({ name: "ax.shell", roles: [...INTERNAL], args: v.obj({}) }).run(async (qx) => {
  const tx = qx.tx;
  const company = (await tx.query<{ name: string; data_class: string; settings: Record<string, unknown> }>(`select name, data_class, settings from companies limit 1`))[0];
  const cfg = await activeConfig(tx);
  // 생산 담당은 원가 설정 표를 볼 수 없다 (DB 행 보안) → 원가 버전 정보도 보내지 않는다
  // 원가 설정 버전·출처는 대표만 (원가 표는 영업·생산 DB 역할이 읽을 수 없다)
  const cost = costOk(qx.actor.role) ? await activeCost(tx) : null;
  const badges = {
    quotes: await n(tx, `select count(*)::int as n from rfqs where status in ('SUBMITTED','IN_REVIEW','CHANGE_REQUESTED')`),
    production: await n(tx, `select count(*)::int as n from orders where status = 'CONFIRMED'`) + (await n(tx, `select count(*)::int as n from cut_plans where status = 'RELEASED'`)),
    quality: await n(tx, `select count(*)::int as n from rework_orders where status in ('OPEN','IN_PROGRESS')`),
    finance: await n(tx, `select count(*)::int as n from orders where status = 'READY_TO_SHIP'`),
    inquiries: await n(tx, `select count(*)::int as n from inquiries where status = 'OPEN'`),
    coach: await n(tx, `select count(*)::int as n from coach_missions where member_id = $1 and day = $2 and status in ('SHOWN','ADOPTED')`, [qx.actor.memberId, qx.today]),
  };
  return { company: { name: company?.name ?? "", dataClass: company?.data_class ?? "LIVE", practiceMode: !!company?.settings?.practiceMode }, mode: appMode(), config: { version: cfg.version, status: cfg.status }, cost: cost ? { version: cost.version, source: cost.source, label: costSourceLabel(cost), confirmed: costConfirmed(cost) } : null, badges, today: qx.today };
});

export const dashboard = query({ name: "ax.dashboard", roles: [...INTERNAL], args: v.obj({}) }).run(async (qx) => {
  const tx = qx.tx;
  const role = qx.actor.role;
  const priceOk = role !== "production";
  const today = qx.today;
  const queue = {
    rfqPending: await n(tx, `select count(*)::int as n from rfqs where status in ('SUBMITTED','IN_REVIEW','CHANGE_REQUESTED')`),
    blocked: await n(tx, `select count(*)::int as n from quotes q join quote_costings qc on qc.quote_id = q.id where q.status = 'DRAFT' and qc.verdict = 'BLOCKED'`),
    belowFloor: await n(tx, `select count(*)::int as n from quotes q join quote_costings qc on qc.quote_id = q.id where q.status = 'DRAFT' and (q.supply_amount < qc.floor_price)`),
    quotesOpen: await n(tx, `select count(*)::int as n from quotes where status = 'SENT'`),
    // 발송·수락됐지만 발주 전에 출하 가능일이 지난 견적 (D-37 · 거래처가 발주할 수 없음 → 새 출하일로 다시 견적)
    shipPassed: await n(tx, `select count(*)::int as n from quotes q where q.status in ('SENT','ACCEPTED') and q.ship_date < $1 and not exists (select 1 from orders o where o.quote_id = q.id)`, [today]),
    toPlan: await n(tx, `select count(*)::int as n from orders where status = 'CONFIRMED'`),
    plansReleased: await n(tx, `select count(*)::int as n from cut_plans where status = 'RELEASED'`),
    plansPlanned: await n(tx, `select count(*)::int as n from cut_plans where status = 'PLANNED'`),
    loadsPlanned: await n(tx, `select count(*)::int as n from furnace_loads f join cut_plans p on p.id = f.cut_plan_id where f.status = 'PLANNED' and p.status = 'CUT'`),
    reworkOpen: await n(tx, `select count(*)::int as n from rework_orders where status in ('OPEN','IN_PROGRESS')`),
    readyToShip: await n(tx, `select count(*)::int as n from orders where status = 'READY_TO_SHIP'`),
    unbilled: await n(tx, `select count(*)::int as n from shipments s where s.status in ('DISPATCHED','DELIVERED') and not ${billedShipment()}`),
    overdue: await n(tx, `select count(*)::int as n from invoices where status in ('ISSUED','PARTIALLY_PAID') and due_on < $1`, [today]),
    inquiries: await n(tx, `select count(*)::int as n from inquiries where status = 'OPEN'`),
  };
  const pendingQuotes = await tx.query(
    `select r.id as rfq_id, r.case_no, r.created_at, r.requested_date, c.name as customer_name, q.id as quote_id, q.supply_amount, q.ship_date, qc.verdict, qc.floor_price, ${marginGradeSql("q.supply_amount", "qc")} as margin_grade
     from rfqs r join customers c on c.id = r.customer_id join quotes q on q.rfq_id = r.id and q.status = 'DRAFT' join quote_costings qc on qc.quote_id = q.id where r.status in ('SUBMITTED','IN_REVIEW','CHANGE_REQUESTED') order by r.created_at limit 8`,
  );
  // 접수함: 회신을 기다리는 거래처 요청·문의 (담당자·기한·다음 행동) — 기한 지난 것부터
  const inboxRows = role === "production" ? [] : await tx.query<{ kind: string; id: string; case_no: string | null; title: string; customer_name: string; status: string; quote_status: string | null; verdict: string | null; assignee_member_id: string | null; assignee_name: string | null; reply_due_at: string | null; created_at: string; version: number }>(
    `select 'RFQ' as kind, r.id, r.case_no, coalesce(nullif(r.site_name,''), '견적 요청') as title, c.name as customer_name, r.status, lq.status as quote_status, qc.verdict, r.assignee_member_id, m.name as assignee_name, r.reply_due_at, r.created_at, r.version
       from rfqs r join customers c on c.id = r.customer_id left join members m on m.id = r.assignee_member_id
       left join lateral (select q.id, q.status from quotes q where q.rfq_id = r.id order by q.revision desc limit 1) lq on true left join quote_costings qc on qc.quote_id = lq.id
      where r.status in ('SUBMITTED','IN_REVIEW','CHANGE_REQUESTED')
     union all
     select 'INQUIRY', i.id, i.case_no, i.subject, c.name, i.status, null, null, i.assignee_member_id, m.name, i.reply_due_at, i.created_at, i.version
       from inquiries i join customers c on c.id = i.customer_id left join members m on m.id = i.assignee_member_id where i.status = 'OPEN'
     order by reply_due_at nulls last, created_at limit 30`,
  );
  const inbox = inboxRows.map((r) => {
    const waiting = r.kind === "RFQ" ? awaitingReply(r.status as RfqStatus) : r.status === "OPEN";
    const next = r.kind === "RFQ" ? rfqNextAction(r.status as RfqStatus, r.quote_status as QuoteStatus | null, r.verdict) : { key: "ANSWER", label: "문의 답변", side: "STAFF" as const };
    return { ...r, mine: r.assignee_member_id === qx.actor.memberId, dueState: dueState(r.reply_due_at, qx.now, waiting), next, route: r.kind === "RFQ" ? `/ax/quotes/${r.id}` : `/ax/customers?tab=inquiries&i=${r.id}` };
  });
  const cfg = await activeConfig(tx);
  // 지연 위험: 저장된 계획일이 아니라 지금 기준 예상 출하일로 (계획 전 주문·날이 지나 낡은 계획도 잡는다)
  // 늦는 주문 전체로 건수·지체상금을 세고 화면에는 약속일이 이른 8건 (금액은 생산 담당에게 주지 않는다)
  const material = await materialPlan(tx, cfg, today);
  const forecast = await shipForecast(tx, today, cfg, undefined, material);
  const lateIds = [...forecast].filter(([, f]) => atRisk(f)).map(([id]) => id);
  const lateAll = lateIds.length ? await tx.query<{ id: string; case_no: string; promised_date: string; planned_ship_date: string | null; status: string; customer_name: string; supply_amount: number; late_fee_pct: number | null }>(`select o.id, o.case_no, o.promised_date, o.planned_ship_date, o.status, c.name as customer_name, o.supply_amount, c.late_fee_pct from orders o join customers c on c.id = o.customer_id where o.id = any($1) order by o.promised_date, o.id`, [lateIds]) : [];
  const lateRows = lateAll.map(({ supply_amount, late_fee_pct, ...o }) => {
    const f = forecast.get(o.id)!;
    // 맞는 규격이 없으면 며칠 늦을지 알 수 없다 → 지체상금도 말하지 않는다
    return { ...o, forecast_ship: f.ship, late_days: f.lateDays, no_sheet: f.noSheet, ...(priceOk ? { supply_amount, late_fee: f.noSheet ? undefined : lateFee({ amount: Number(supply_amount), pctPerDay: late_fee_pct }, f.lateDays) } : {}) };
  });
  const lateRisk = lateRows.slice(0, 8);
  const lateSum = { count: lateRows.length, ...(priceOk ? { fee: lateRows.reduce((s, o) => s + (o.late_fee ?? 0), 0), feeUnknown: lateRows.filter((o) => o.late_fee === null).length } : {}) };
  const dueSoon = (await tx.query<{ id: string }>(`select o.id, o.case_no, o.promised_date, o.planned_ship_date, o.status, o.customer_stage, c.name as customer_name from orders o join customers c on c.id = o.customer_id where o.status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION','READY_TO_SHIP') and o.promised_date <= $1 order by o.promised_date limit 10`, [addDays(today, 7)])).map((o) => ({ ...o, forecast_ship: forecast.get(o.id)?.ship ?? null }));
  const remnants = await availableRemnants(tx);
  const remByMat = new Map<string, { n: number; area: number }>();
  for (const r of remnants) {
    const g = remByMat.get(r.materialId) ?? { n: 0, area: 0 };
    g.n++;
    g.area += (r.widthMm * r.heightMm) / 1e6;
    remByMat.set(r.materialId, g);
  }
  const mergeGroups = await tx.query<{ material_id: string; orders: number; case_nos: string[] }>(
    `select p->>'materialId' as material_id, count(distinct o.id)::int as orders, array_agg(distinct o.case_no) as case_nos from orders o join order_lines ol on ol.order_id = o.id, jsonb_array_elements(ol.spec->'plies') p where o.status = 'CONFIRMED' group by 1 having count(distinct o.id) >= 2`,
  );
  const quality = (await tx.query<{ passed: number; failed: number }>(`select coalesce(sum((x->>'passed')::int),0)::int as passed, coalesce(sum((x->>'failed')::int),0)::int as failed from inspections i, jsonb_array_elements(i.lines) x where i.status = 'ACTIVE' and i.inspected_at > now() - interval '30 days'`))[0];
  const revenue = priceOk
    ? await tx.query<{ month: string; revenue: number }>(
        `select to_char(s.dispatched_at at time zone 'Asia/Seoul', 'YYYY-MM') as month, sum((x->>'qty')::int * ol.unit_price)::float as revenue from shipments s, jsonb_array_elements(s.lines) x join order_lines ol on ol.id = x->>'orderLineId' where s.status in ('DISPATCHED','DELIVERED') group by 1 order by 1 desc limit 6`,
      )
    : [];
  const profit = costOk(role)
    ? await tx.query(`select o.case_no, o.id, c.name as customer_name, o.supply_amount, qc.est_cost, qc.est_margin_rate, oc.actual_cost, o.status from orders o join customers c on c.id = o.customer_id join quote_costings qc on qc.quote_id = o.quote_id left join order_closeouts oc on oc.order_id = o.id where o.status <> 'CANCELLED' order by o.confirmed_at desc limit 8`)
    : [];
  const opportunities = role === "production" ? [] : (await reorderSignals(tx, today)).filter((r) => r.due || calendarDaysBetween(today, r.nextDate) <= 14).slice(0, 6);
  const followups = role === "production" ? [] : await tx.query(`select q.id, q.case_no, q.sent_at, q.valid_until, q.supply_amount, c.name as customer_name, c.id as customer_id from quotes q join customers c on c.id = q.customer_id where q.status = 'SENT' order by q.sent_at limit 6`);
  const cls = await sampleClass(tx);
  const kpis = redactKpis(role, await computeKpis(tx, addDays(today, -89), today));
  // 실증 기록은 대표 전용 표 — 분류별 건수만 서버가 세어 보낸다
  const proof = await elevated(tx, () => tx.query<{ evidence_class: string; status: string; n: number }>(`select evidence_class, status, count(*)::int as n from proof_events where company_id = $1 group by 1,2`, [qx.actor.companyId]));
  const loadNext = await tx.query<{ stage: string; sec: number }>(`select j.stage, coalesce(sum(j.work_sec),0)::float as sec from production_jobs j join orders o on o.id = j.order_id where j.status in ('PLANNED','IN_PROGRESS') and j.planned_start <= $1 and o.status = any($2) group by 1`, [addDays(today, 6), [...TO_SHIP_STATUSES]]);
  // 규칙 기반 인사이트 (AI 모델 아님 · 근거 데이터와 함께)
  const insights: { level: "info" | "warn" | "risk"; title: string; detail: string; route: string; basis: string }[] = [];
  const glass = await glassNames(tx);
  const sheetsToOrder = material.toOrder.reduce((s, x) => s + x.sheets, 0);
  if (material.noSheet.length) insights.push({ level: "risk", title: `맞는 원판 규격이 없는 주문 ${new Set(material.noSheet.map((x) => x.orderId)).size}건`, detail: "사용 중인 원판 규격 어디에도 들어가지 않는 조각이 있습니다. 규격을 다시 켜거나 새로 등록해야 계획을 세울 수 있습니다.", route: "/ax/optimize?tab=needs", basis: "최적화 계산: 조각 치수 > 사용 중인 원판 규격" });
  if (sheetsToOrder) {
    const short = [...material.orders.values()].filter((o) => o.toOrder > 0);
    const late = short.filter((o) => (forecast.get(o.orderId)?.lateDays ?? 0) > 0).length;
    insights.push({ level: late ? "risk" : "warn", title: `원판 ${sheetsToOrder}장 발주 필요`, detail: `${[...new Set(material.toOrder.map((x) => glass.get(x.materialId) ?? x.materialId))].join(", ")} — 확정 주문 ${short.length}건이 원판을 기다립니다.${late ? ` 오늘 발주해도 ${late}건은 약속일을 넘깁니다.` : ""}`, route: "/ax/optimize?tab=needs", basis: "최적화 계산: 확정 주문 전체에 재고·입고 예정분을 급한 순서로 배분" });
  }
  const lateSheets = await n(tx, `select count(*)::int as n from sheet_orders where status = 'ORDERED' and expected_on < $1`, [today]);
  if (lateSheets) insights.push({ level: "warn", title: `입고 예정일이 지난 원판 발주 ${lateSheets}건`, detail: "공급사에 확인해 새 예정일을 적거나, 들어왔으면 입고를 기록하세요.", route: "/ax/optimize?tab=needs", basis: "규칙: 입고 예정일 < 오늘 · 미입고" });
  for (const g of mergeGroups) insights.push({ level: "info", title: `${glass.get(g.material_id) ?? g.material_id} 계획 전 주문 ${g.orders}건 — 통합 생산 검토`, detail: `${g.case_nos.join(", ")}를 한 계획으로 묶으면 원판·강화로 가동을 줄일 수 있는지 계산해 보세요.`, route: `/ax/production`, basis: "규칙: 같은 재질 · 발주 확정 · 계획 전 주문 2건 이상" });
  if (queue.blocked) insights.push({ level: "risk", title: `제조 불가 판정 견적 ${queue.blocked}건`, detail: "안전·필수 제조조건 위반 — 거래처에 사양 변경을 요청하거나 회신 불가로 처리하세요.", route: "/ax/quotes?status=IN_REVIEW", basis: "규칙: 제조 조건 검사에서 불가" });
  if (lateRisk.length) insights.push({ level: "warn", title: `납기 지연 위험 ${lateSum.count}건`, detail: "지금부터 남은 작업을 그대로 진행하면 약속일을 넘깁니다. 우선순위 조정·분할 출하를 검토하세요.", route: "/ax/production", basis: "최적화 계산: 유한용량 일정 재계산 결과" });
  {
    // 계획 전 주문과 재질이 같은 잔재만 신호로 (재고 전체 나열은 '원판·잔재 최적화' 화면에서)
    const pendingMats = new Set((await tx.query<{ m: string }>(`select distinct p->>'materialId' as m from orders o join order_lines ol on ol.order_id = o.id, jsonb_array_elements(ol.spec->'plies') p where o.status = 'CONFIRMED'`)).map((r) => r.m));
    const usable = [...remByMat.entries()].filter(([m, g]) => pendingMats.has(m) && g.area > 1).sort((a, b) => b[1].area - a[1].area);
    if (usable.length) insights.push({ level: "info", title: `계획 전 주문과 같은 재질의 재사용 잔재 ${usable.reduce((s, [, g]) => s + g.n, 0)}장`, detail: `${usable.map(([m, g]) => `${glass.get(m) ?? m} ${g.n}장(${g.area.toFixed(1)}㎡)`).join(" · ")} — 생산계획을 만들 때 잔재부터 배치합니다.`, route: "/ax/optimize", basis: "규칙: 계획 전 주문 재질 = 재고 잔재 재질" });
  }
  if (quality && quality.passed + quality.failed > 0 && quality.failed / (quality.passed + quality.failed) > 0.03) insights.push({ level: "warn", title: `최근 30일 불량률 ${((quality.failed / (quality.passed + quality.failed)) * 100).toFixed(1)}%`, detail: "불량 유형·원인별 집계를 확인하세요.", route: "/ax/quality", basis: "통계 집계: 검사 기록 합계" });
  // 지금 먼저 할 일 (최대 3): AX 코치와 같은 후보 계산 — 화면마다 따로 우선순위를 만들지 않는다
  const topActions = (await missionCandidates(tx, role, today, qx.actor.memberId, qx.now, forecast)).slice(0, 3).map((m) => ({ kind: m.kind, title: m.title, reason: priceOk ? m.reason : m.reason.replace(/[\d,]+원/g, "").replace(/ · $/, ""), expectedEffect: m.expectedEffect, route: m.route }));
  // 접수함은 30건까지만 보내므로 기한 지난 건수는 따로 센다
  const overdueReplies = role === "production" ? 0 : await n(tx, `select ((select count(*) from rfqs where status in ('SUBMITTED','IN_REVIEW','CHANGE_REQUESTED') and reply_due_at < $1) + (select count(*) from inquiries where status = 'OPEN' and reply_due_at < $1))::int as n`, [qx.now.toISOString()]);
  if (overdueReplies) insights.unshift({ level: "risk", title: `회신 기한 지난 거래처 요청 ${overdueReplies}건`, detail: "거래처가 회신을 기다리고 있습니다. 접수함에서 담당자와 다음 행동을 확인하세요.", route: "/ax", basis: "규칙: 회신 기한(업무시간) < 현재 · 회신 전 상태" });
  return { today, role, queue: { ...queue, overdueReplies }, inbox, topActions, pendingQuotes: priceOk ? pendingQuotes : pendingQuotes.map((p) => ({ ...(p as object), supply_amount: null, margin_grade: null, floor_price: null })), lateRisk, lateSum, dueSoon, remnants: [...remByMat.entries()].map(([m, g]) => ({ materialId: m, ...g })), mergeGroups, quality, revenue, profit, opportunities, followups, kpis, kpiContracts: KPI_CONTRACTS, proof, sampleClass: cls, insights, loadNext: loadNext.map((l) => ({ stage: l.stage, sec: Number(l.sec) })), furnaceCapacitySecPerDay: cfg.furnace.hoursPerDay * 3600 * cfg.furnace.availability };
});

export const financeOverview = query({ name: "finance.overview", roles: ["ceo", "office", "production"], args: v.obj({ ...PAGE_ARGS }) }).run(async (qx, a) => {
  const tx = qx.tx;
  const priceOk = qx.actor.role !== "production";
  const ready = await tx.query(`select o.id, o.case_no, o.status, o.promised_date, o.planned_ship_date, o.site_name, o.ship_to, o.version, c.name as customer_name, (select json_agg(json_build_object('id', ol.id, 'lineNo', ol.line_no, 'description', ol.description, 'qty', ol.qty, 'passed', ol.passed_qty, 'shipped', ol.shipped_qty) order by ol.line_no) from order_lines ol where ol.order_id = o.id) as lines from orders o join customers c on c.id = o.customer_id where o.status in ('READY_TO_SHIP','PARTIALLY_SHIPPED','IN_PRODUCTION') order by o.promised_date nulls last`);
  const ships = await shipmentRows(qx, a);
  const moving = await n(tx, `select count(*)::int as n from shipments where status in ('PLANNED','DISPATCHED')`);
  if (!priceOk) return { ready, shipments: ships.rows, unbilled: [], invoices: [], payments: [], aging: null, revenue: [], counts: { shipments: ships.total, moving, unbilled: 0, invoices: 0, payments: 0 } };
  const unbilled = await shipmentRows(qx, { limit: 200 }, "UNBILLED");
  const invoices = await invoiceRows(qx, a);
  const payments = await paymentRows(qx, a);
  // 미수 나이표는 목록이 아니라 모든 청구서로 계산한다 (오래된 미수가 빠지지 않게)
  const aging = (
    await tx.query<{ notDue: number; d1_30: number; d31_60: number; d61: number; total: number }>(
      `select coalesce(sum(o) filter (where d <= 0),0)::float as "notDue", coalesce(sum(o) filter (where d between 1 and 30),0)::float as d1_30, coalesce(sum(o) filter (where d between 31 and 60),0)::float as d31_60, coalesce(sum(o) filter (where d > 60),0)::float as d61, coalesce(sum(o),0)::float as total
       from (select ${outstandingOf()} as o, ($1::date - i.due_on::date) as d from invoices i where i.status in ('ISSUED','PARTIALLY_PAID')) x`,
      [qx.today],
    )
  )[0];
  const revenue = await tx.query(`select to_char(s.dispatched_at at time zone 'Asia/Seoul', 'YYYY-MM') as month, sum((x->>'qty')::int * ol.unit_price)::float as revenue, count(distinct s.id)::int as shipments from shipments s, jsonb_array_elements(s.lines) x join order_lines ol on ol.id = x->>'orderLineId' where s.status in ('DISPATCHED','DELIVERED') group by 1 order by 1`);
  return { ready, shipments: ships.rows, unbilled: unbilled.rows, invoices: invoices.rows, payments: payments.rows, aging, revenue, counts: { shipments: ships.total, moving, unbilled: unbilled.total, invoices: invoices.total, payments: payments.total } };
});

export const adminOverview = query({ name: "admin.overview", roles: ["ceo", "office"], args: v.obj({}) }).run(async (qx) => {
  const tx = qx.tx;
  const members = await tx.query(`select m.id, m.email, m.name, m.title, m.role, m.active, m.customer_id, m.last_login_at, m.must_change_password, m.version, c.name as customer_name from members m left join customers c on c.id = m.customer_id order by m.role, m.name`);
  const company = (await tx.query(`select id, name, biz_no, settings, data_class, created_at from companies limit 1`))[0];
  const counts = {
    customers: await n(tx, `select count(*)::int as n from customers`),
    rfqs: await n(tx, `select count(*)::int as n from rfqs`),
    orders: await n(tx, `select count(*)::int as n from orders`),
    files: await n(tx, `select count(*)::int as n from files where deleted_at is null`),
    events: await n(tx, `select count(*)::int as n from domain_events`),
    audit: qx.actor.role === "ceo" ? await n(tx, `select count(*)::int as n from audit_log`) : null,
  };
  return { company, members, counts, mode: appMode() };
});

export const auditList = query({ name: "audit.list", roles: ["ceo"], args: v.obj({ entityType: v.opt(v.str({ max: 40 })), entityId: v.opt(v.str({ max: 80 })), q: v.opt(v.str({ max: 60 })), before: v.opt(v.int({ min: 1 })) }) }).run(async (qx, a) => {
  return qx.tx.query(
    `select al.seq, al.at, al.actor_role, al.command, al.entity_type, al.entity_id, al.case_no, al.before, al.after, m.name as actor_name from audit_log al left join members m on m.id = al.actor_member_id
     where ($1::text is null or al.entity_type = $1) and ($2::text is null or al.entity_id = $2) and ($3::text is null or al.command ilike '%' || $3 || '%' or al.case_no ilike '%' || $3 || '%') and ($4::bigint is null or al.seq < $4) order by al.seq desc limit 100`,
    [a.entityType ?? null, a.entityId ?? null, a.q ?? null, a.before ?? null],
  );
});

export const settingsGet = query({ name: "settings.get", roles: [...INTERNAL], args: v.obj({}) }).run(async (qx) => {
  const { info, ...company } = (await qx.tx.query<{ name: string; biz_no: string; settings: Record<string, unknown>; data_class: string; info: unknown }>(`select name, biz_no, settings, data_class, info from companies limit 1`))[0];
  const companyInfo = pickCompanyInfo(info);
  const cfg = await activeConfig(qx.tx);
  const priceOk = qx.actor.role !== "production";
  const cost = costOk(qx.actor.role) ? await activeCost(qx.tx) : null;
  const staff = await qx.tx.query(`select id, name, role from members where role in ('ceo','office') and active order by role desc, name`);
  return { company, companyInfo, companyInfoMissing: missingCompanyInfo(company.biz_no, companyInfo), config: cfg, cost, canCost: costOk(qx.actor.role), mode: appMode(), staff };
});

export const inquiriesInternal = query({ name: "inquiry.list", roles: ["ceo", "office"], args: v.obj({ status: v.opt(v.str({ max: 10 })) }) }).run(async (qx, a) => {
  const list = await qx.tx.query<Record<string, unknown> & { status: string; reply_due_at: string | null }>(`select i.id, i.subject, i.status, i.case_no, i.created_at, i.updated_at, i.version, i.assignee_member_id, i.reply_due_at, m.name as assignee_name, c.name as customer_name, c.id as customer_id from inquiries i join customers c on c.id = i.customer_id left join members m on m.id = i.assignee_member_id where ($1::text is null or i.status = $1) order by i.updated_at desc limit 100`, [a.status ?? null]);
  return list.map((r) => ({ ...r, due_state: dueState(r.reply_due_at, qx.now, r.status === "OPEN") }));
});

export const inquiryThread = query({ name: "inquiry.thread", roles: ["ceo", "office", "customer"], args: v.obj({ inquiryId: v.id("inq_") }) }).run(async (qx, a) => {
  const inq = (await qx.tx.query(`select i.id, i.subject, i.status, i.case_no, i.created_at, c.name as customer_name from inquiries i join customers c on c.id = i.customer_id where i.id = $1`, [a.inquiryId]))[0];
  if (!inq) throw new AppError("NOT_FOUND", "문의를 찾을 수 없습니다.");
  const msgs = await qx.tx.query(`select m.id, m.author_side, m.body, m.created_at, mm.name as author_name from inquiry_messages m left join members mm on mm.id = m.author_member_id where m.inquiry_id = $1 order by m.created_at`, [a.inquiryId]);
  return { inquiry: inq, messages: msgs };
});
