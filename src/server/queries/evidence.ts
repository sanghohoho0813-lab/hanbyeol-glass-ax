/** 실증·KPI·AX Coach 조회 */
import { goodGlassM2, KPI_CONTRACTS, deltaGate, deltaOf, median, type KpiKey, type KpiValue } from "@/lib/engine/kpi";
import { addDays } from "@/lib/engine/calendar";
import { areaM2 } from "@/lib/engine/types";
import { v } from "@/lib/shared/v";
import { costConfirmed, costSourceLabel, type CostParams } from "@/lib/engine/config";
import { AI_ACTIONS } from "@/lib/shared/aiRegistry";
import { query, type Qx } from "../kernel";
import { PRICE_PROOF_TYPES, costOk, redactKpis, redactProofs } from "./redact";
import { elevated } from "../context";
import type { Tx } from "../sql";
import { CALIBRATION_MIN_N } from "../domain/finance";
import { RESULT_RULES, RESULT_WINDOW_DAYS, nextActions, pilotOf, planOf, summaryChanges } from "@/lib/engine/pilot";

/** 이 배포에서 실증 표본으로 쓰는 분류: 데모 회사는 DEMO(표시), 운영 회사는 LIVE만 */
export async function sampleClass(tx: Tx): Promise<"DEMO" | "LIVE"> {
  const c = (await tx.query<{ data_class: string }>(`select data_class from companies limit 1`))[0];
  return c?.data_class === "DEMO" ? "DEMO" : "LIVE";
}

async function baselineOf(tx: Tx, key: KpiKey, cls: string, scope = "ALL") {
  const b = (await tx.query<{ value: number; sample_n: number; period_from: string; period_to: string; method: string; data_class: string; scope: string }>(`select value, sample_n, period_from, period_to, method, data_class, scope from kpi_baselines where kpi_key = $1 and data_class = $2 and scope = $3 order by created_at desc limit 1`, [key, cls, scope]))[0];
  return b ? { value: Number(b.value), sampleN: b.sample_n, period: `${b.period_from}~${b.period_to}`, method: b.method, dataClass: b.data_class, scope: b.scope } : null;
}

/** 개선율: 운영 표본·운영 Baseline·같은 비교 범위·최소 표본일 때만 (아니면 null + 이유) */
function gated(key: KpiKey, cls: string, value: number | null, baseline: { value: number; dataClass: string; scope?: string } | null, sample: number, sufficient: boolean, groupedTop = false) {
  const c = KPI_CONTRACTS.find((x) => x.key === key)!;
  const note = deltaGate({ sampleClass: cls, baselineClass: baseline?.dataClass ?? null, hasBaseline: !!baseline, sufficient, sample, minSample: c.minSample, grouped: groupedTop, scope: groupedTop ? undefined : baseline?.scope });
  return note ? { delta: null, deltaNote: note } : { delta: deltaOf(c, value, baseline!.value, sufficient), deltaNote: undefined };
}

/** 비교 범위가 나뉘는 KPI의 범위별 개선율 */
async function groupDeltas(tx: Tx, key: KpiKey, cls: string, rows: { label: string; value: number; sample: number }[]) {
  const c = KPI_CONTRACTS.find((x) => x.key === key)!;
  const out = [];
  for (const r of rows) {
    const b = await baselineOf(tx, key, cls, r.label);
    const g = gated(key, cls, r.value, b, r.sample, r.sample >= c.minSample);
    out.push({ ...r, baseline: b?.value ?? null, delta: g.delta });
  }
  return out;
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
    // 같은 줄·재질을 여러 계획(원 계획 + 재제작)에서 잘랐으면 합격 면적을 계획들에 한 번만 나눠 준다 (재제작분을 양품 면적으로 두 번 세지 않게)
    const totals = new Map((await tx.query<{ order_line_id: string; material_id: string; pieces: number }>(`select i.order_line_id, p.material_id, sum(i.pieces)::int as pieces from cut_plan_items i join cut_plans p on p.id = i.cut_plan_id where p.status = 'CUT' group by 1, 2`)).map((r) => [`${r.order_line_id}|${r.material_id}`, Number(r.pieces)]));
    for (const p of plans) {
      if (p.data_class !== cls) {
        excluded[p.data_class] = (excluded[p.data_class] ?? 0) + 1;
        continue;
      }
      // 운영에서 확인 안 된 기준 단가(가설)로 들어온 원판을 쓴 계획은 실적 원가로 쓰지 않는다
      if (cls === "LIVE") {
        const unconfirmed = Number((await tx.query<{ n: number }>(`select count(*)::int as n from inventory_moves m join sheet_lots l on l.id = m.lot_id join sheet_skus s on s.id = m.sku_id where m.ref_id = $1 and m.kind = 'CONSUME' and l.price_source = 'SKU_DEFAULT' and s.price_status <> 'CONFIRMED'`, [p.id]))[0].n);
        if (unconfirmed > 0) {
          excluded["단가 미확인 원판"] = (excluded["단가 미확인 원판"] ?? 0) + 1;
          continue;
        }
      }
      const cost = Number((await tx.query<{ c: number }>(`select coalesce(sum(-m.d_on_hand * coalesce(l.unit_cost, s.unit_cost)),0)::float as c from inventory_moves m left join sheet_lots l on l.id = m.lot_id join sheet_skus s on s.id = m.sku_id where m.ref_id = $1 and m.kind = 'CONSUME'`, [p.id]))[0].c);
      const items = await tx.query<{ order_line_id: string; pieces: number; passed_qty: number; qty: number; spec: { widthMm: number; heightMm: number; plies: { materialId: string }[] } }>(`select i.order_line_id, i.pieces, ol.passed_qty, ol.qty, ol.spec from cut_plan_items i join order_lines ol on ol.id = i.order_line_id where i.cut_plan_id = $1`, [p.id]);
      const area = items.reduce(
        (s, it) =>
          s +
          goodGlassM2({
            units: it.pieces,
            totalUnits: totals.get(`${it.order_line_id}|${p.material_id}`) ?? it.pieces,
            passed: it.passed_qty,
            plies: it.spec.plies.filter((x) => x.materialId === p.material_id).length,
            unitM2: areaM2(it.spec.widthMm, it.spec.heightMm),
          }),
        0,
      );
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
    const breakdown = await groupDeltas(tx, "KPI1_SHEET_COST_PER_M2", cls, [...byMat.entries()].map(([m, g]) => ({ label: m, value: Math.round(g.cost / g.area), sample: g.n })));
    const g1 = gated("KPI1_SHEET_COST_PER_M2", cls, value, baseline, sample, sufficient, true);
    out.push({ key: "KPI1_SHEET_COST_PER_M2", value, sample, excluded, sufficient, baseline, ...g1, deltaNote: breakdown.some((b) => b.delta !== null) ? "재질별 개선율은 범위별 표에서" : g1.deltaNote, breakdown, dataClass: cls });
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
    out.push({ key: "KPI2_QUOTE_CONVERSION", value, sample: decided, pending, excluded, sufficient, baseline, ...gated("KPI2_QUOTE_CONVERSION", cls, value, baseline, decided, sufficient), dataClass: cls });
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
    const breakdown = await groupDeltas(tx, "KPI3_QUOTE_LEAD_HOURS", cls, [...byCh.entries()].map(([ch, xs]) => ({ label: ch, value: Math.round((median(xs) ?? 0) * 10) / 10, sample: xs.length })));
    const g3 = gated("KPI3_QUOTE_LEAD_HOURS", cls, value, baseline, hrs.length, sufficient, true);
    out.push({ key: "KPI3_QUOTE_LEAD_HOURS", value, sample: hrs.length, excluded, sufficient, baseline, ...g3, deltaNote: breakdown.some((b) => b.delta !== null) ? "접수 경로별 개선율은 범위별 표에서" : g3.deltaNote, breakdown, dataClass: cls });
  }
  // KPI-3B 납기 준수율
  {
    const rows = await tx.query<{ promised_date: string | null; kept_first: boolean; due_change_cause: string | null; last_ship: string | null; data_class: string }>(
      `select coalesce(o.kpi_due_date, o.promised_date) as promised_date, o.kpi_due_date is not null as kept_first, o.due_change_cause, to_char(max(s.dispatched_at) at time zone 'Asia/Seoul', 'YYYY-MM-DD') as last_ship, o.data_class from orders o join shipments s on s.order_id = o.id and s.status in ('DISPATCHED','DELIVERED') where o.status in ('SHIPPED','CLOSED') group by o.id having (max(s.dispatched_at) at time zone 'Asia/Seoul')::date between $1::date and $2::date`,
      [from, to],
    );
    const excluded: Record<string, number> = {};
    let ok = 0;
    let n = 0;
    const moved = { US: 0, CUSTOMER: 0 };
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
      // 어느 날짜로 쟀는지로 나눈다 (마지막에 누가 바꿨는지가 아니라): 우리가 어긴 약속이 남아 있으면 처음 약속일로 잰 것
      if (r.kept_first) moved.US++;
      else if (r.due_change_cause === "CUSTOMER") moved.CUSTOMER++;
      if (r.last_ship && r.last_ship <= r.promised_date) ok++;
    }
    const value = n ? Math.round((ok / n) * 1000) / 10 : null;
    const baseline = await baselineOf(tx, "KPI3B_ON_TIME", cls);
    const sufficient = n >= contract("KPI3B_ON_TIME").minSample;
    out.push({ key: "KPI3B_ON_TIME", value, sample: n, excluded, sufficient, baseline, ...gated("KPI3B_ON_TIME", cls, value, baseline, n, sufficient), ...(moved.US + moved.CUSTOMER > 0 ? { note: [moved.US > 0 && `우리 사정으로 미뤘거나 약속일을 넘긴 ${moved.US}건은 처음 약속일로 판정`, moved.CUSTOMER > 0 && `거래처 요청으로 바꾼 ${moved.CUSTOMER}건은 새 날짜로 판정`].filter(Boolean).join(" · ") } : {}), dataClass: cls });
  }
  return out;
}

export const kpis = query({ name: "evidence.kpis", roles: ["ceo", "office", "production"], args: v.obj({ from: v.opt(v.date()), to: v.opt(v.date()) }) }).run(async (q, a) => {
  const to = a.to ?? q.today;
  const from = a.from ?? addDays(to, -89);
  return { from, to, contracts: KPI_CONTRACTS, values: redactKpis(q.actor.role, await computeKpis(q.tx, from, to)) };
});

export const evidenceOverview = query({ name: "evidence.overview", roles: ["ceo", "office", "production"], args: v.obj({ cls: v.opt(v.str({ max: 20 })), type: v.opt(v.str({ max: 30 })), limit: v.dflt(v.int({ min: 1, max: 1000 }), 60) }) }).run(async (q, a) => {
  const tx = q.tx;
  // 실증 기록·기준값·원가 정산 수·원가 설정 출처는 대표 전용 표 → 서버가 읽고 역할별로 줄인다
  return elevated(tx, () => evidenceOverviewInner(q, a));
});

/**
 * 실증 기록 목록 (화면·내보내기 공용) — 호출하는 쪽이 elevated 안에서 부른다 (대표 전용 표).
 * 영업·생산에게는 금액 중심 증거(견적 판단·원가 정산)를 SQL에서 뺀다 — 최근 기록이 그 유형뿐일 때도 목록이 비지 않게
 */
async function proofRows(q: Qx, a: { cls?: string; type?: string; limit: number; offset?: number }) {
  const hidden = costOk(q.actor.role) ? [] : [...PRICE_PROOF_TYPES];
  const where = `($1::text is null or evidence_class = $1) and ($2::text is null or event_type = $2) and not (event_type = any($3::text[]))`;
  const p = [a.cls ?? null, a.type ?? null, hidden];
  const rows = await q.tx.query<{ event_type: string }>(`select id, event_type, case_no, trigger, decision, decision_method, why, human_approval, action, result, kpi, data_source, evidence_class, status, outcome, entity_type, entity_id, command_id, correlation_id, source_event_seq, result_event_seq, created_at, result_confirmed_at, user_id from proof_events where company_id = $6 and ${where} order by created_at desc, id desc limit $4 offset $5`, [...p, a.limit, a.offset ?? 0, q.actor.companyId]);
  const total = Number((await q.tx.query<{ n: number }>(`select count(*)::int as n from proof_events where company_id = $4 and ${where}`, [...p, q.actor.companyId]))[0].n);
  return { rows: redactProofs(q.actor.role, rows), total };
}

/** 실증 기록 내보내기 — 목록과 같은 권한·가림 규칙, 나눠서 전부 */
export const evidenceExport = query({ name: "evidence.export", roles: ["ceo", "office", "production"], args: v.obj({ cls: v.opt(v.str({ max: 20 })), type: v.opt(v.str({ max: 30 })), offset: v.dflt(v.int({ min: 0, max: 1_000_000 }), 0) }) }).run(async (q, a) => {
  const r = await elevated(q.tx, () => proofRows(q, { ...a, limit: 1000 }));
  const next = a.offset + r.rows.length;
  return { rows: r.rows, total: r.total, next: r.rows.length && next < r.total ? next : null };
});

async function evidenceOverviewInner(q: Qx, a: { cls?: string; type?: string; limit: number }) {
  const tx = q.tx;
  const cls = await sampleClass(tx);
  const proofs = await proofRows(q, a);
  const byClass = await tx.query<{ evidence_class: string; status: string; n: number }>(`select evidence_class, status, count(*)::int as n from proof_events group by 1,2`);
  const byType = await tx.query<{ event_type: string; n: number }>(`select event_type, count(*)::int as n from proof_events group by 1`);
  const baselines = await tx.query(`select kpi_key, scope, period_from, period_to, value, sample_n, method, source, data_class, created_at from kpi_baselines order by created_at desc`);
  const closeouts = Number((await tx.query<{ n: number }>(`select count(*)::int as n from order_closeouts where data_class = $1`, [cls]))[0].n);
  const missingDelivery = Number((await tx.query<{ n: number }>(`select count(*)::int as n from shipments where status in ('DISPATCHED','DELIVERED') and delivery_cost is null and data_class = $1`, [cls]))[0].n);
  const cutWithoutInspect = Number((await tx.query<{ n: number }>(`select count(*)::int as n from orders o where o.status in ('READY_TO_SHIP','PARTIALLY_SHIPPED','SHIPPED','CLOSED') and o.data_class = $1 and not exists (select 1 from inspections i where i.order_id = o.id)`, [cls]))[0].n);
  const configStatus = (await tx.query<{ status: string; version_no: number }>(`select status, version_no from factory_configs where active limit 1`))[0];
  const costSource = (await tx.query<{ source: CostParams["source"]; baseSource: CostParams["baseSource"]; version_no: number }>(`select source, base_source as "baseSource", version_no from cost_params where active limit 1`))[0];
  const settings = (await tx.query<{ settings: { axOwner?: string; pilot?: unknown } }>(`select settings from companies limit 1`))[0]?.settings ?? {};
  const skuPrice = (await tx.query<{ total: number; confirmed: number }>(`select count(*)::int as total, count(*) filter (where price_status = 'CONFIRMED')::int as confirmed from sheet_skus where active`))[0] ?? { total: 0, confirmed: 0 };
  // 운영 기록으로만 충족 — 데모·연습 기록으로 채워진 항목은 '충족'으로 표시하지 않는다
  const live = cls === "LIVE";
  const demoNote = "데모 데이터 — 운영 기록으로 다시 확인";
  const kp = await computeKpis(tx, addDays(q.today, -89), q.today);
  const readiness = [
    { key: "LIVE_DATA", label: "운영(LIVE) 데이터로 기록 중", ok: cls === "LIVE", note: cls === "LIVE" ? "운영 배포" : "데모 배포 — 실증 성과로 쓸 수 없음" },
    { key: "BASELINE", label: "KPI 3종 Baseline 기록 (운영)", ok: live && KPI_CONTRACTS.filter((c) => c.key !== "KPI3B_ON_TIME").every((c) => kp.find((k) => k.key === c.key)?.baseline), note: `${kp.filter((k) => k.baseline && k.key !== "KPI3B_ON_TIME").length}/3 기록 (납기 준수율은 보조·선택)${live ? "" : ` · ${demoNote}`} · 없으면 개선율을 표시하지 않음` },
    { key: "SAMPLE", label: "KPI 최소 표본 확보 (운영)", ok: live && kp.every((k) => k.sufficient), note: kp.map((k) => `${k.key.split("_")[0]} ${k.sample}/${KPI_CONTRACTS.find((c) => c.key === k.key)!.minSample}`).join(" · ") },
    { key: "CONFIG", label: "제조조건 공장 확인", ok: configStatus?.status === "CONFIRMED", note: `제조조건 v${configStatus?.version_no ?? "-"} ${configStatus?.status === "CONFIRMED" ? "확인됨" : "가설(데모 설정값)"}` },
    { key: "SKU_PRICE", label: "원판 매입 단가 확인", ok: skuPrice.total > 0 && skuPrice.confirmed === skuPrice.total, note: `확인 ${skuPrice.confirmed}/${skuPrice.total} 규격 · 미확인 규격의 기준 단가로 들어온 원판은 원판 사용원가 실적에서 뺌` },
    { key: "COST", label: "원가 설정 실제 원가표 반영", ok: costConfirmed(costSource), note: costSource ? `원가설정 v${costSource.version_no} (${costSourceLabel(costSource)})` : "원가 설정 없음" },
    { key: "CLOSEOUT", label: `원가 정산 표본 ${CALIBRATION_MIN_N}건 이상 (보정 가능)`, ok: live && closeouts >= CALIBRATION_MIN_N, note: live ? `${closeouts}건` : `${demoNote} (데모 ${closeouts}건)` },
    { key: "DELIVERY_COST", label: "실제 운송비 기록", ok: live && missingDelivery === 0, note: !live ? demoNote : missingDelivery ? `미기록 출하 ${missingDelivery}건` : "모두 기록" },
    { key: "INSPECTION", label: "출하 주문 검사 기록", ok: live && cutWithoutInspect === 0, note: !live ? demoNote : cutWithoutInspect ? `검사 없이 출하 단계 ${cutWithoutInspect}건` : "모두 기록" },
    { key: "OWNER", label: "AX Owner 지정", ok: !!settings.axOwner, note: settings.axOwner ? `담당: ${settings.axOwner}` : "설정에서 지정 필요" },
  ];
  const isCeo = costOk(q.actor.role);
  const pilot = pilotOf(settings.pilot);
  const kpisOut = redactKpis(q.actor.role, kp);
  return {
    sampleClass: cls,
    proofs: proofs.rows,
    proofTotal: proofs.total,
    byClass,
    byType,
    // 원판 사용원가 기준값은 원가 정보 → 대표만 값 표시
    // 원판 사용원가 기준값은 원가 정보 → 대표만 (값이 적혔을 수 있는 측정 방법·출처 문장도 함께 뺀다)
    baselines: isCeo ? baselines : (baselines as { kpi_key: string }[]).map((b) => (b.kpi_key === "KPI1_SHEET_COST_PER_M2" ? { ...b, value: null, method: "(대표 전용)", source: "(대표 전용)" } : b)),
    readiness,
    kpis: kpisOut,
    pilot,
    plan: planOf(readiness, pilot, q.today),
    ai: await aiUsage(q, cls),
    summary: { changes: summaryChanges(kpisOut), actions: nextActions(readiness), funnel: await coachFunnel(tx, q.today, q.actor.role === "ceo" ? null : q.actor.memberId, q.now) },
  };
}

export const AI_USAGE_DAYS = 30;

/**
 * AI 버튼 사용 (최근 30일) — 실행 → 결과 있음 → 사람이 다음 행동·초안을 고름. 합계만 돌려준다 (누가 눌렀는지는 보여주지 않음).
 * 화면에 버튼이 보인 횟수(노출)는 세지 않는다 · 고른 것은 업무 성과가 아니다.
 */
async function aiUsage(q: Qx, cls: "DEMO" | "LIVE") {
  const rows = await q.tx.query<{ action_id: string; runs: number; users: number; ok: number; next: number; draft: number; last_at: Date | string }>(
    `select action_id, count(*)::int as runs, count(distinct member_id)::int as users, count(*) filter (where outcome = 'OK')::int as ok,
            count(*) filter (where chosen = 'NEXT')::int as next, count(*) filter (where chosen in ('DRAFT_COPY','DRAFT_APPLY'))::int as draft, max(at) as last_at
       from ai_action_log where company_id = $1 and data_class = $2 and at > $3::timestamptz - interval '${AI_USAGE_DAYS} days' group by action_id`,
    [q.actor.companyId, cls, q.now.toISOString()],
  );
  const by = new Map(rows.map((r) => [r.action_id, r]));
  return {
    days: AI_USAGE_DAYS,
    actions: Object.values(AI_ACTIONS).map((d) => {
      const r = by.get(d.id);
      return { id: d.id, label: d.label, surface: d.surface, runs: r?.runs ?? 0, users: r?.users ?? 0, ok: r?.ok ?? 0, next: r?.next ?? 0, draft: r?.draft ?? 0, lastAt: r?.last_at ?? null };
    }),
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
