/** 실증·KPI·AX Coach 조회 */
import { KPI_CONTRACTS, deltaOf, median, type KpiKey, type KpiValue } from "@/lib/engine/kpi";
import { addDays } from "@/lib/engine/calendar";
import { areaM2 } from "@/lib/engine/types";
import { v } from "@/lib/shared/v";
import { query, type Qx } from "../kernel";
import { costOk, redactKpis, redactProofs } from "./redact";
import { elevated } from "../context";
import type { Tx } from "../sql";
import { CALIBRATION_MIN_N } from "../domain/finance";
import { RESULT_RULES, RESULT_WINDOW_DAYS, nextActions, pilotOf, planOf, summaryChanges } from "@/lib/engine/pilot";

/** 이 배포에서 실증 표본으로 쓰는 분류: 데모 회사는 DEMO(표시), 운영 회사는 LIVE만 */
export async function sampleClass(tx: Tx): Promise<"DEMO" | "LIVE"> {
  const c = (await tx.query<{ data_class: string }>(`select data_class from companies limit 1`))[0];
  return c?.data_class === "DEMO" ? "DEMO" : "LIVE";
}

async function baselineOf(tx: Tx, key: KpiKey, cls: string) {
  const b = (await tx.query<{ value: number; sample_n: number; period_from: string; period_to: string; method: string; data_class: string }>(`select value, sample_n, period_from, period_to, method, data_class from kpi_baselines where kpi_key = $1 and data_class = $2 order by created_at desc limit 1`, [key, cls]))[0];
  return b ? { value: Number(b.value), sampleN: b.sample_n, period: `${b.period_from}~${b.period_to}`, method: b.method, dataClass: b.data_class } : null;
}

/**
 * KPI 계산 — 원판 사용원가(KPI-1)는 LOT 단가·원판 단가가 필요하므로 서버 정의 계산(범위 제한 내부 권한)으로 한다.
 * 화면 응답에서는 역할별로 줄인다 (redactKpis: KPI-1 값은 대표만).
 */
export async function computeKpis(tx: Tx, from: string, to: string): Promise<KpiValue[]> {
  return elevated(tx, () => computeKpisInner(tx, from, to));
}

async function computeKpisInner(tx: Tx, from: string, to: string): Promise<KpiValue[]> {
  const cls = await sampleClass(tx);
  const out: KpiValue[] = [];
  const contract = (k: KpiKey) => KPI_CONTRACTS.find((c) => c.key === k)!;
  // KPI-1 원판 사용원가 / 양품 ㎡ (재질별)
  {
    const plans = await tx.query<{ id: string; material_id: string; data_class: string; cut_at: Date | string }>(`select id, material_id, data_class, cut_at from cut_plans where status = 'CUT' and (cut_at at time zone 'Asia/Seoul')::date between $1::date and $2::date`, [from, to]);
    const excluded: Record<string, number> = {};
    const byMat = new Map<string, { cost: number; area: number; n: number }>();
    for (const p of plans) {
      if (p.data_class !== cls) {
        excluded[p.data_class] = (excluded[p.data_class] ?? 0) + 1;
        continue;
      }
      const cost = Number((await tx.query<{ c: number }>(`select coalesce(sum(-m.d_on_hand * coalesce(l.unit_cost, s.unit_cost)),0)::float as c from inventory_moves m left join sheet_lots l on l.id = m.lot_id join sheet_skus s on s.id = m.sku_id where m.ref_id = $1 and m.kind = 'CONSUME'`, [p.id]))[0].c);
      const items = await tx.query<{ pieces: number; passed_qty: number; qty: number; spec: { widthMm: number; heightMm: number } }>(`select i.pieces, ol.passed_qty, ol.qty, ol.spec from cut_plan_items i join order_lines ol on ol.id = i.order_line_id where i.cut_plan_id = $1`, [p.id]);
      // 이 계획의 조각 중 합격분 (줄의 합격률을 계획 조각 수에 적용)
      const area = items.reduce((s, it) => s + Math.min(it.pieces, it.pieces * (it.passed_qty / Math.max(1, it.qty))) * areaM2(it.spec.widthMm, it.spec.heightMm), 0);
      if (area <= 0) {
        excluded["검사 미기록"] = (excluded["검사 미기록"] ?? 0) + 1;
        continue;
      }
      const g = byMat.get(p.material_id) ?? { cost: 0, area: 0, n: 0 };
      g.cost += cost;
      g.area += area;
      g.n++;
      byMat.set(p.material_id, g);
    }
    const sample = [...byMat.values()].reduce((s, g) => s + g.n, 0);
    const totalCost = [...byMat.values()].reduce((s, g) => s + g.cost, 0);
    const totalArea = [...byMat.values()].reduce((s, g) => s + g.area, 0);
    const value = totalArea > 0 ? Math.round(totalCost / totalArea) : null;
    const baseline = await baselineOf(tx, "KPI1_SHEET_COST_PER_M2", cls);
    const sufficient = sample >= contract("KPI1_SHEET_COST_PER_M2").minSample;
    out.push({ key: "KPI1_SHEET_COST_PER_M2", value, sample, excluded, sufficient, baseline, delta: deltaOf(contract("KPI1_SHEET_COST_PER_M2"), value, baseline?.value ?? null, sufficient), breakdown: [...byMat.entries()].map(([m, g]) => ({ label: m, value: Math.round(g.cost / g.area), sample: g.n })), dataClass: cls });
  }
  // KPI-2 수주 전환율 (요청별 마지막 발송 견적)
  {
    const qs = await tx.query<{ rfq_id: string; status: string; data_class: string; valid_until: string | null }>(
      `select distinct on (q.rfq_id) q.rfq_id, q.status, q.data_class, q.valid_until from quotes q where q.sent_at is not null and (q.sent_at at time zone 'Asia/Seoul')::date between $1::date and $2::date order by q.rfq_id, q.revision desc`,
      [from, to],
    );
    const excluded: Record<string, number> = {};
    let won = 0;
    let decided = 0;
    let pending = 0;
    for (const q of qs) {
      if (q.data_class !== cls) {
        excluded[q.data_class] = (excluded[q.data_class] ?? 0) + 1;
        continue;
      }
      if (q.status === "ORDERED") {
        won++;
        decided++;
      } else if (["REJECTED", "EXPIRED"].includes(q.status) || (q.status === "SENT" && q.valid_until && q.valid_until < to)) decided++;
      else if (q.status === "VOID" || q.status === "SUPERSEDED") excluded["무효·대체"] = (excluded["무효·대체"] ?? 0) + 1;
      else pending++;
    }
    const value = decided ? Math.round((won / decided) * 1000) / 10 : null;
    const baseline = await baselineOf(tx, "KPI2_QUOTE_CONVERSION", cls);
    const sufficient = decided >= contract("KPI2_QUOTE_CONVERSION").minSample;
    out.push({ key: "KPI2_QUOTE_CONVERSION", value, sample: decided, pending, excluded, sufficient, baseline, delta: deltaOf(contract("KPI2_QUOTE_CONVERSION"), value, baseline?.value ?? null, sufficient), dataClass: cls });
  }
  // KPI-3 견적 처리시간 (요청별 첫 발송)
  {
    const rows = await tx.query<{ hours: number; channel: string; data_class: string }>(
      `select extract(epoch from (min(q.sent_at) - r.created_at)) / 3600 as hours, r.channel, r.data_class from rfqs r join quotes q on q.rfq_id = r.id where q.sent_at is not null group by r.id, r.channel, r.data_class, r.created_at having (min(q.sent_at) at time zone 'Asia/Seoul')::date between $1::date and $2::date`,
      [from, to],
    );
    const excluded: Record<string, number> = {};
    const hrs: number[] = [];
    const byCh = new Map<string, number[]>();
    for (const r of rows) {
      if (r.data_class !== cls) {
        excluded[r.data_class] = (excluded[r.data_class] ?? 0) + 1;
        continue;
      }
      hrs.push(Number(r.hours));
      byCh.set(r.channel, [...(byCh.get(r.channel) ?? []), Number(r.hours)]);
    }
    const m = median(hrs);
    const value = m === null ? null : Math.round(m * 10) / 10;
    const baseline = await baselineOf(tx, "KPI3_QUOTE_LEAD_HOURS", cls);
    const sufficient = hrs.length >= contract("KPI3_QUOTE_LEAD_HOURS").minSample;
    out.push({ key: "KPI3_QUOTE_LEAD_HOURS", value, sample: hrs.length, excluded, sufficient, baseline, delta: deltaOf(contract("KPI3_QUOTE_LEAD_HOURS"), value, baseline?.value ?? null, sufficient), breakdown: [...byCh.entries()].map(([ch, xs]) => ({ label: ch, value: Math.round((median(xs) ?? 0) * 10) / 10, sample: xs.length })), dataClass: cls });
  }
  // KPI-3B 납기 준수율
  {
    const rows = await tx.query<{ promised_date: string | null; last_ship: string | null; data_class: string }>(
      `select o.promised_date, to_char(max(s.dispatched_at) at time zone 'Asia/Seoul', 'YYYY-MM-DD') as last_ship, o.data_class from orders o join shipments s on s.order_id = o.id and s.status in ('DISPATCHED','DELIVERED') where o.status in ('SHIPPED','CLOSED') group by o.id, o.promised_date, o.data_class having (max(s.dispatched_at) at time zone 'Asia/Seoul')::date between $1::date and $2::date`,
      [from, to],
    );
    const excluded: Record<string, number> = {};
    let ok = 0;
    let n = 0;
    for (const r of rows) {
      if (r.data_class !== cls) {
        excluded[r.data_class] = (excluded[r.data_class] ?? 0) + 1;
        continue;
      }
      if (!r.promised_date) {
        excluded["약속일 없음"] = (excluded["약속일 없음"] ?? 0) + 1;
        continue;
      }
      n++;
      if (r.last_ship && r.last_ship <= r.promised_date) ok++;
    }
    const value = n ? Math.round((ok / n) * 1000) / 10 : null;
    const baseline = await baselineOf(tx, "KPI3B_ON_TIME", cls);
    const sufficient = n >= contract("KPI3B_ON_TIME").minSample;
    out.push({ key: "KPI3B_ON_TIME", value, sample: n, excluded, sufficient, baseline, delta: deltaOf(contract("KPI3B_ON_TIME"), value, baseline?.value ?? null, sufficient), dataClass: cls });
  }
  return out;
}

export const kpis = query({ name: "evidence.kpis", roles: ["ceo", "office", "production"], args: v.obj({ from: v.opt(v.date()), to: v.opt(v.date()) }) }).run(async (q, a) => {
  const to = a.to ?? q.today;
  const from = a.from ?? addDays(to, -89);
  return { from, to, contracts: KPI_CONTRACTS, values: redactKpis(q.actor.role, await computeKpis(q.tx, from, to)) };
});

export const evidenceOverview = query({ name: "evidence.overview", roles: ["ceo", "office", "production"], args: v.obj({ cls: v.opt(v.str({ max: 20 })), type: v.opt(v.str({ max: 30 })) }) }).run(async (q, a) => {
  const tx = q.tx;
  // 실증 기록·기준값·원가 정산 수·원가 설정 출처는 대표 전용 표 → 서버가 읽고 역할별로 줄인다
  return elevated(tx, () => evidenceOverviewInner(q, a));
});

async function evidenceOverviewInner(q: Qx, a: { cls?: string; type?: string }) {
  const tx = q.tx;
  const cls = await sampleClass(tx);
  const proofs = await tx.query(`select id, event_type, case_no, trigger, decision, decision_method, why, human_approval, action, result, kpi, data_source, evidence_class, status, outcome, entity_type, entity_id, command_id, correlation_id, source_event_seq, result_event_seq, created_at, result_confirmed_at, user_id from proof_events where ($1::text is null or evidence_class = $1) and ($2::text is null or event_type = $2) order by created_at desc limit 200`, [a.cls ?? null, a.type ?? null]);
  const byClass = await tx.query<{ evidence_class: string; status: string; n: number }>(`select evidence_class, status, count(*)::int as n from proof_events group by 1,2`);
  const byType = await tx.query<{ event_type: string; n: number }>(`select event_type, count(*)::int as n from proof_events group by 1`);
  const baselines = await tx.query(`select kpi_key, period_from, period_to, value, sample_n, method, source, data_class, created_at from kpi_baselines order by created_at desc`);
  const closeouts = Number((await tx.query<{ n: number }>(`select count(*)::int as n from order_closeouts where data_class = $1`, [cls]))[0].n);
  const missingDelivery = Number((await tx.query<{ n: number }>(`select count(*)::int as n from shipments where status in ('DISPATCHED','DELIVERED') and delivery_cost is null and data_class = $1`, [cls]))[0].n);
  const cutWithoutInspect = Number((await tx.query<{ n: number }>(`select count(*)::int as n from orders o where o.status in ('READY_TO_SHIP','PARTIALLY_SHIPPED','SHIPPED','CLOSED') and o.data_class = $1 and not exists (select 1 from inspections i where i.order_id = o.id)`, [cls]))[0].n);
  const configStatus = (await tx.query<{ status: string; version_no: number }>(`select status, version_no from factory_configs where active limit 1`))[0];
  const costSource = (await tx.query<{ source: string; version_no: number }>(`select source, version_no from cost_params where active limit 1`))[0];
  const settings = (await tx.query<{ settings: { axOwner?: string; pilot?: unknown } }>(`select settings from companies limit 1`))[0]?.settings ?? {};
  const kp = await computeKpis(tx, addDays(q.today, -89), q.today);
  const readiness = [
    { key: "LIVE_DATA", label: "운영(LIVE) 데이터로 기록 중", ok: cls === "LIVE", note: cls === "LIVE" ? "운영 배포" : "데모 배포 — 실증 성과로 쓸 수 없음" },
    { key: "BASELINE", label: "KPI 3종 Baseline 기록", ok: KPI_CONTRACTS.filter((c) => c.key !== "KPI3B_ON_TIME").every((c) => kp.find((k) => k.key === c.key)?.baseline), note: `${kp.filter((k) => k.baseline).length}/4 기록 · 없으면 개선율을 표시하지 않음` },
    { key: "SAMPLE", label: "KPI 최소 표본 확보", ok: kp.every((k) => k.sufficient), note: kp.map((k) => `${k.key.split("_")[0]} ${k.sample}/${KPI_CONTRACTS.find((c) => c.key === k.key)!.minSample}`).join(" · ") },
    { key: "CONFIG", label: "제조조건 공장 확인", ok: configStatus?.status === "CONFIRMED", note: `제조조건 v${configStatus?.version_no ?? "-"} ${configStatus?.status === "CONFIRMED" ? "확인됨" : "가설(데모 설정값)"}` },
    { key: "COST", label: "원가 설정 실제 원가표 반영", ok: costSource?.source === "COST_TABLE" || costSource?.source === "CALIBRATION", note: `원가설정 v${costSource?.version_no ?? "-"} (${({ DEMO_DEFAULT: "데모 기본값", MANUAL: "수기 수정 · 원가표 확인 전", COST_TABLE: "실제 원가표 확인", CALIBRATION: "정산 기반 보정" } as Record<string, string>)[costSource?.source ?? ""] ?? costSource?.source ?? "-"})` },
    { key: "CLOSEOUT", label: `원가 정산 표본 ${CALIBRATION_MIN_N}건 이상 (보정 가능)`, ok: closeouts >= CALIBRATION_MIN_N, note: `${closeouts}건` },
    { key: "DELIVERY_COST", label: "실제 운송비 기록", ok: missingDelivery === 0, note: missingDelivery ? `미기록 출하 ${missingDelivery}건` : "모두 기록" },
    { key: "INSPECTION", label: "출하 주문 검사 기록", ok: cutWithoutInspect === 0, note: cutWithoutInspect ? `검사 없이 출하 단계 ${cutWithoutInspect}건` : "모두 기록" },
    { key: "OWNER", label: "AX Owner 지정", ok: !!settings.axOwner, note: settings.axOwner ? `담당: ${settings.axOwner}` : "설정에서 지정 필요" },
  ];
  const isCeo = costOk(q.actor.role);
  const pilot = pilotOf(settings.pilot);
  const kpisOut = redactKpis(q.actor.role, kp);
  return {
    sampleClass: cls,
    proofs: redactProofs(q.actor.role, proofs as { event_type: string }[]),
    byClass,
    byType,
    // 원판 사용원가 기준값은 원가 정보 → 대표만 값 표시
    baselines: isCeo ? baselines : (baselines as { kpi_key: string }[]).map((b) => (b.kpi_key === "KPI1_SHEET_COST_PER_M2" ? { ...b, value: null } : b)),
    readiness,
    kpis: kpisOut,
    pilot,
    plan: planOf(readiness, pilot, q.today),
    summary: { changes: summaryChanges(kpisOut), actions: nextActions(readiness), funnel: await coachFunnel(tx, q.today, q.actor.role === "ceo" ? null : q.actor.memberId, q.now) },
  };
}

/**
 * AX 코치 추천 추적: 노출 → 채택 → 실행 → 결과 (같은 추천 ID로 이어서 센다 · 단계끼리 합산하지 않음)
 * 7일·14일 결과: 실행한 지 7일(14일)이 지난 추천 중 결과가 확인된 비율
 */
export async function coachFunnel(tx: Tx, today: string, memberId: string | null, now: Date, days = 28) {
  const from = addDays(today, -(days - 1));
  const rows = await tx.query<{ status: string; adopted_at: Date | string | null; verified_at: Date | string | null; result_status: string | null; kind: string; dismissed_reason: string }>(
    `select status, adopted_at, verified_at, result_status, kind, dismissed_reason from coach_missions where day between $1 and $2 and ($3::text is null or member_id = $3)`,
    [from, today, memberId],
  );
  const age = (t: Date | string | null) => (t ? (now.getTime() - new Date(t).getTime()) / 86_400_000 : -1);
  const executed = rows.filter((r) => r.status === "VERIFIED");
  const withRule = executed.filter((r) => RESULT_RULES[r.kind]);
  const after = (d: number) => {
    const xs = withRule.filter((r) => age(r.verified_at) >= d);
    const known = xs.filter((r) => r.result_status === "SUCCESS" || r.result_status === "FAILURE");
    return { eligible: xs.length, known: known.length, success: known.filter((r) => r.result_status === "SUCCESS").length };
  };
  const reasons = new Map<string, number>();
  for (const r of rows.filter((x) => x.status === "EXPIRED" || x.status === "DISMISSED")) reasons.set(r.dismissed_reason || "사유 없음", (reasons.get(r.dismissed_reason || "사유 없음") ?? 0) + 1);
  return {
    from,
    to: today,
    windowDays: RESULT_WINDOW_DAYS,
    shown: rows.length,
    adopted: rows.filter((r) => r.adopted_at || r.status === "VERIFIED").length,
    executed: executed.length,
    result: {
      success: executed.filter((r) => r.result_status === "SUCCESS").length,
      failure: executed.filter((r) => r.result_status === "FAILURE").length,
      pending: executed.filter((r) => r.result_status === "PENDING").length,
      noResult: executed.filter((r) => r.result_status === "NO_RESULT").length,
      notApplicable: executed.filter((r) => r.result_status === "NOT_APPLICABLE").length,
    },
    d7: after(7),
    d14: after(14),
    notDone: [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([reason, n]) => ({ reason, n })),
  };
}

export const coachToday = query({ name: "coach.today", roles: ["ceo", "office", "production"], args: v.obj({}) }).run(async (q) => {
  const missions = await q.tx.query(`select id, kind, target_type, target_id, case_no, title, reason, expected_effect, route, verify_event, status, shown_at, adopted_at, verified_at, dismissed_reason, result_status, result_note, result_at from coach_missions where member_id = $1 and day = $2 order by shown_at`, [q.actor.memberId, q.today]);
  return { missions };
});

export const coachReport = query({ name: "coach.report", roles: ["ceo", "office", "production"], args: v.obj({ days: v.dflt(v.int({ min: 1, max: 90 }), 14), memberId: v.opt(v.id("mem_")) }) }).run(async (q, a) => {
  const member = q.actor.role === "ceo" ? (a.memberId ?? null) : q.actor.memberId;
  const from = addDays(q.today, -(a.days - 1));
  const rows = await q.tx.query<{ member_id: string; name: string; status: string; n: number }>(`select cm.member_id, m.name, cm.status, count(*)::int as n from coach_missions cm join members m on m.id = cm.member_id where cm.day between $1 and $2 and ($3::text is null or cm.member_id = $3) group by 1,2,3`, [from, q.today, member]);
  const list = await q.tx.query(`select cm.id, cm.day, cm.kind, cm.title, cm.status, cm.reason, cm.verified_at, cm.verify_event_seq, cm.dismissed_reason, cm.result_status, cm.result_note, cm.result_at, m.name as member_name, de.type as verify_type from coach_missions cm join members m on m.id = cm.member_id left join domain_events de on de.seq = cm.verify_event_seq where cm.day between $1 and $2 and ($3::text is null or cm.member_id = $3) order by cm.day desc, cm.shown_at desc limit 200`, [from, q.today, member]);
  const byMember = new Map<string, { name: string; shown: number; adopted: number; verified: number; expired: number; dismissed: number }>();
  for (const r of rows) {
    const m = byMember.get(r.member_id) ?? { name: r.name, shown: 0, adopted: 0, verified: 0, expired: 0, dismissed: 0 };
    m.shown += r.n;
    if (r.status === "ADOPTED") m.adopted += r.n;
    if (r.status === "VERIFIED") {
      m.verified += r.n;
      m.adopted += r.n;
    }
    if (r.status === "EXPIRED") m.expired += r.n;
    if (r.status === "DISMISSED") m.dismissed += r.n;
    byMember.set(r.member_id, m);
  }
  return { from, to: q.today, days: a.days, members: [...byMember.entries()].map(([id, m]) => ({ id, ...m, adoptRate: m.shown ? m.adopted / m.shown : 0, verifyRate: m.shown ? m.verified / m.shown : 0 })), list, funnel: await coachFunnel(q.tx, q.today, member, q.now, a.days) };
});
