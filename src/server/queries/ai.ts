/**
 * AI 버튼 처리 (v5.1 §4) — 외부 AI 호출 없음 · 규칙·집계·최적화 결과로 분석
 *
 * 권한: 각 처리는 그 화면이 쓰는 조회를 **같은 역할·같은 행 보안(RLS)**으로 다시 실행해 결과를 읽는다.
 *   → 영업·생산·거래처에게 원가·마진이 화면에서 오지 않는 것과 똑같이 AI 결과에도 들어갈 수 없다.
 * 기록: 실행할 때마다 ai_action_log에 (누가·무엇을·결과 유무) 한 줄 — 내용(결과 본문)은 남기지 않는다.
 */
import { josa } from "@/lib/shared/josa";
import { dayText } from "@/lib/shared/dateText";
import { shipOutlook } from "@/lib/shared/quoteDates";
import { VERDICT_NAME } from "@/lib/shared/verdict";
import { AppError } from "@/lib/shared/errors";
import { v } from "@/lib/shared/v";
import { AI_ACTIONS, AI_ENGINE_VERSION, AI_MODE_LABEL, PRODUCT_USES, type AiActionId, type AiResult, type ProductUse } from "@/lib/shared/aiRegistry";
import { CUSTOMER_STAGE_LABEL } from "@/lib/engine/progress";
import type { QuoteResult } from "@/lib/engine/quoteEngine";
import { DEMO_FACTORY_CONFIG, type FactoryConfig } from "@/lib/engine/config";
import { STAGE_LABEL } from "@/lib/engine/schedule";
import { elevated } from "../context";
import { newId, query, type Qx } from "../kernel";
import { dashboard, inquiryThread } from "./ops";
import { IMPROVE_VERDICT_TEXT } from "@/lib/engine/improvement";
import { improveList } from "./improve";
import { productionBoard, qualityOverview } from "./production";
import { lineTitle } from "@/lib/engine/specFix";
import { rfqDetail } from "./sales";

const DEFECT_TYPE: Record<string, string> = { BREAKAGE: "파손", SCRATCH: "스크래치", DISTORTION: "왜곡(평활도)", DIMENSION: "치수", EDGE: "가장자리", HOLE: "타공", BUBBLE: "기포", DELAMINATION: "접합 박리", COATING: "코팅", OTHER: "기타" };
const DEFECT_CAUSE: Record<string, string> = { MATERIAL: "원판", CUTTING: "재단", PROCESSING: "가공", TEMPERING: "강화", LAMINATING: "접합", HANDLING: "취급·운반", ORDER_INFO: "주문 정보", UNKNOWN: "미확인" };
const won = (n: number | null | undefined) => (n == null ? "—" : `${Math.round(n).toLocaleString("ko-KR")}원`);
const COMMON_LIMITS = ["학습된 AI 모델이 아니라 이 시스템의 규칙·집계 결과입니다.", "입력된 기록만큼만 반영합니다 (기록 안 된 현장 상황은 모릅니다)."];

function base(id: AiActionId, qx: Qx): Omit<AiResult, "status" | "top" | "reasons" | "risks" | "missing" | "actions" | "sources" | "limits"> {
  return { actionId: id, modeLabel: AI_MODE_LABEL, method: AI_ACTIONS[id].method, version: AI_ENGINE_VERSION, generatedAt: qx.now.toISOString(), dataClass: qx.actor.dataClass };
}

// ─────────────── 오늘 업무 정리 ───────────────
async function todayBriefing(qx: Qx): Promise<AiResult> {
  const d = await dashboard.run(qx, {});
  const priceOk = qx.actor.role !== "production";
  const q = d.queue as Record<string, number>;
  const top = d.topActions[0];
  const reasons: AiResult["reasons"] = [];
  if (priceOk && q.rfqPending) reasons.push({ text: `판단을 기다리는 견적 요청 ${q.rfqPending}건${q.blocked ? ` (제조 불가 ${q.blocked}건 포함)` : ""}`, basis: "견적 요청 상태(접수·검토·변경 요청)" });
  if (priceOk && q.overdueReplies) reasons.push({ text: `회신 기한이 지난 거래처 요청 ${q.overdueReplies}건`, basis: "접수 시 정한 업무시간 기준 회신 기한" });
  if (q.toPlan) reasons.push({ text: `생산계획이 필요한 확정 주문 ${q.toPlan}건`, basis: "발주 확정 · 재단할 조각이 남은 주문" });
  if (q.reworkOpen) reasons.push({ text: `처리 안 된 재작업 ${q.reworkOpen}건`, basis: "검사 불합격으로 생긴 재작업 지시" });
  if (q.readyToShip) reasons.push({ text: `출하할 수 있는 주문 ${q.readyToShip}건`, basis: "검사 합격 − 출하 수량" });
  const risks: string[] = [];
  const late = d.lateRisk as { case_no: string; customer_name: string }[];
  if (late.length) risks.push(`납기 지연 위험 ${d.lateSum.count}건: ${late.slice(0, 3).map((o) => `${o.case_no} ${o.customer_name}`).join(", ")}`);
  for (const i of d.insights.filter((x: { level: string }) => x.level === "risk").slice(0, 2)) risks.push(`${i.title} (근거: ${i.basis})`);
  if (priceOk && q.overdue) risks.push(`입금 기한이 지난 청구 ${q.overdue}건`);
  const actions = d.topActions.slice(0, 3).map((a: { title: string; route: string }) => ({ label: a.title, route: a.route }));
  if (!actions.length && q.toPlan) actions.push({ label: "생산계획 열기", route: "/ax/production" });
  return {
    ...base("AX_TODAY_BRIEFING", qx),
    status: top || reasons.length ? "OK" : "NO_DATA",
    top: top ? { title: top.title, reason: top.reason } : reasons[0] ? { title: reasons[0].text, reason: "오늘 처리 대기 중 가장 앞선 항목" } : null,
    reasons,
    risks,
    missing: [],
    actions,
    sources: ["견적 요청·주문·생산 일정·검사·출하 기록 (이 시스템)", "AX 코치 추천 (같은 후보 계산)"],
    limits: [...COMMON_LIMITS, ...(d.sampleClass === "DEMO" ? ["데모(가상) 데이터입니다."] : [])],
  };
}

// ─────────────── 견적 분석 ───────────────
async function quoteAnalysis(qx: Qx, rfqId: string): Promise<AiResult> {
  const d = await rfqDetail.run(qx, { rfqId });
  // 영업(사무실)에게는 서버가 이미 원가·마진율을 뺀 영업용 결과를 준다 — 그 값만 쓴다
  const r = (d.costing as { result?: QuoteResult } | null)?.result;
  const rfq = d.rfq as { customer_name: string; case_no: string; requested_date: string | null };
  const id = "QUOTE_DECISION_ANALYSIS" as const;
  if (!r) return { ...base(id, qx), status: "NO_DATA", top: null, reasons: [], risks: [], missing: ["아직 계산된 견적이 없습니다 — 견적 화면에서 '다시 계산'"], actions: [{ label: "견적 화면으로", route: `/ax/quotes/${rfqId}` }], sources: [], limits: COMMON_LIMITS };
  const v = r.decision.verdict;
  const reasons = r.decision.reasons.filter((x) => x.level !== "OK" || v === "RECOMMEND").slice(0, 5).map((x) => ({ text: x.text, basis: `견적 엔진 판정 사유 (${x.code})` }));
  const risks: string[] = [];
  for (const x of r.decision.reasons) if (x.level === "RISK" || x.level === "BLOCK") risks.push(x.text);
  if (r.configStatus !== "CONFIRMED") risks.push(`제조조건 v${r.configVersion}이 공장 확인 전(가설)입니다 — 발송 전 확인 필요`);
  if (r.schedule.shortage.length) risks.push(`원판 부족 ${r.schedule.shortage.length}종 — 입고 계획 확인`);
  const alt = r.decision.alternatives.slice(0, 3).map((a) => ({ text: `${a.title} — ${a.detail}`, basis: "견적 엔진 대안" }));
  // 사람이 조정한 견적이 있으면 그 금액·출하일을 쓴다 (초안이 실제 견적과 달라지지 않게) · 진행 단계별로 문구를 바꾼다
  const latest = (d.quotes as { status: string; supply_amount: number | null; ship_date: string | null; valid_until: string | null; revision: number }[])[0];
  const order = d.order as { promised_date: string | null } | null;
  const rfqStatus = (d.rfq as { status: string }).status;
  const price = latest?.supply_amount ?? r.price.recommended;
  const ship = latest?.ship_date ?? r.schedule.keepPlan.shipDate;
  const adjusted = !!latest && latest.supply_amount != null && Math.round(latest.supply_amount) !== Math.round(r.price.recommended);
  const stage = order || rfqStatus === "CONVERTED" ? "ORDERED" : rfqStatus === "QUOTED" || ["SENT", "ACCEPTED"].includes(latest?.status ?? "") ? "SENT" : rfqStatus === "DECLINED" ? "DECLINED" : "OPEN";
  const late = !!(r.schedule.requestedDate && ship > r.schedule.requestedDate);
  let topTitle: string;
  let draft: string;
  let action: { label: string; route: string };
  if (stage === "ORDERED") {
    topTitle = "수주 완료 — 생산·출하 진행을 확인하세요";
    draft = `${rfq.customer_name} 담당자님, ${rfq.case_no} 발주 확인했습니다.${order?.promised_date ? ` 약속 출하일은 ${dayText(order.promised_date)}입니다.` : ""} 진행 상황은 포털에서 단계별로 확인하실 수 있습니다.`;
    action = { label: "주문 진행 보기", route: `/ax/quotes/${rfqId}` };
  } else if (stage === "SENT") {
    topTitle = "발송한 견적 — 거래처 결정 대기 (유효기간 안에 후속 연락)";
    draft = `${rfq.customer_name} 담당자님, 보내드린 ${rfq.case_no} 견적(공급가 ${won(price)} 부가세 별도, 출하 가능일 ${dayText(ship)}${latest?.valid_until ? `, 유효 ${dayText(latest.valid_until)}까지` : ""}) 검토 부탁드립니다. 조정이 필요한 부분이 있으면 말씀해 주세요.`;
    action = { label: "견적 화면", route: `/ax/quotes/${rfqId}` };
  } else if (stage === "DECLINED" || v === "BLOCKED") {
    // 계산된 대안 사양이 있으면 '안 됩니다'가 아니라 '이렇게 바꾸면 됩니다'로 회신한다 (금액은 넣지 않는다)
    const many = (r.fix?.lines.length ?? 1) > 1;
    const fixText = r.fix?.solved ? r.fix.changes.map((c) => `- ${many ? `${lineTitle(c.lineKey)}: ` : ""}${c.text}`).join("\n") : "";
    topTitle = stage === "DECLINED" ? "제작 불가로 회신한 요청입니다" : fixText ? "제작 불가 — 대안 사양과 함께 회신하세요" : "제작 불가로 회신하세요";
    const whyText = r.decision.reasons.filter((x) => x.level === "BLOCK").map((x) => x.text).join(" / ") || "가공 범위 초과";
    draft = `${rfq.customer_name} 담당자님, 요청하신 ${rfq.case_no} 건은 보내주신 사양 그대로는 제작이 어렵습니다. 이유: ${whyText}.${fixText ? `\n아래처럼 바꾸면 만들 수 있습니다.\n${fixText}\n현장에 맞는지 도면으로 확인해 주시면 바꾼 사양으로 견적을 보내드리겠습니다.` : " 규격 조정이 가능하시면 다시 검토하겠습니다."}`;
    action = { label: fixText && stage !== "DECLINED" ? "대안과 함께 회신" : "제작 불가 회신", route: `/ax/quotes/${rfqId}` };
  } else {
    topTitle = v === "RECOMMEND" ? `${adjusted ? "조정한 견적가" : "추천가"} ${won(price)} · ${dayText(ship)} 출하로 승인·발송` : v === "CONDITIONAL" ? "조건을 확인한 뒤 승인 (대안 참고)" : "근거를 검토한 뒤 결정";
    draft = `${rfq.customer_name} 담당자님, ${rfq.case_no} 견적을 보내드립니다. 공급가 ${won(price)}(부가세 별도), 출하 가능일 ${dayText(ship)}입니다.${late ? ` 희망하신 ${dayText(r.schedule.requestedDate)}보다 늦어지는 점 양해 부탁드립니다.` : ""} 확인 후 포털에서 수락해 주시면 생산 일정에 반영합니다.`;
    action = { label: "승인·발송 버튼으로", route: `/ax/quotes/${rfqId}` };
  }
  if (late && !risks.some((x) => x.includes("희망일"))) risks.push(`출하 가능일 ${dayText(ship)}이 거래처 희망일 ${dayText(r.schedule.requestedDate)}보다 늦습니다`);
  return {
    ...base(id, qx),
    status: "OK",
    top: { title: topTitle, reason: `판정 ${VERDICT_NAME[v] ?? v}${r.cost.basis === "MERGED" ? " · 기존 주문과 통합 생산 기준" : ""}${adjusted ? ` · 견적 ${latest!.revision}차에서 금액 조정됨` : ""}` },
    reasons: [...reasons, ...alt],
    risks,
    missing: rfq.requested_date ? [] : ["거래처 희망 출하일이 비어 있습니다 — 납기 비교 불가"],
    actions: [action],
    draft: { label: "거래처 안내 문구 초안 (금액·날짜는 현재 견적 값 · 보내기 전 확인)", text: draft },
    sources: ["견적 엔진 계산 결과 (제조가능성·원판 배치·강화로·유한용량 일정)", "현재 견적(차수·금액·출하일·상태)", `제조조건 v${r.configVersion} (${r.configStatus === "CONFIRMED" ? "공장 확인" : "가설"})`],
    limits: [...COMMON_LIMITS, "가격은 추천값입니다 — 최종 가격은 사람이 정합니다."],
  };
}

// ─────────────── 생산계획 분석 ───────────────
async function productionAnalysis(qx: Qx): Promise<AiResult> {
  const b = await productionBoard.run(qx, {});
  const pending = b.orders.filter((o) => o.toPlan > 0 && o.status !== "ON_HOLD");
  const byMat = new Map<string, { pieces: number; orders: { caseNo: string; late: boolean; promised: string | null }[] }>();
  for (const o of pending)
    for (const l of o.lines) {
      const left = Math.max(0, l.needCut - l.planned);
      if (!left) continue;
      // 접합 품목은 판마다 재질이 다를 수 있다 → 재질 조합으로 묶는다
      const mat = [...new Set(((l.spec as { plies?: { materialId: string }[] })?.plies ?? []).map((p) => p.materialId))].sort().join("+") || "?";
      const g = byMat.get(mat) ?? { pieces: 0, orders: [] };
      g.pieces += left;
      if (!g.orders.some((x) => x.caseNo === o.case_no)) g.orders.push({ caseNo: o.case_no, late: o.late, promised: o.promised_date });
      byMat.set(mat, g);
    }
  const groups = [...byMat.entries()].sort((a, b) => Number(b[1].orders.some((o) => o.late)) - Number(a[1].orders.some((o) => o.late)) || b[1].orders.length - a[1].orders.length || b[1].pieces - a[1].pieces);
  const lateOrders = b.orders.filter((o) => o.late);
  const id = "PRODUCTION_MERGE_ANALYSIS" as const;
  if (!groups.length)
    return { ...base(id, qx), status: "NO_DATA", top: null, reasons: [], risks: lateOrders.map((o) => `${o.case_no} 지금 기준 예상 출하 ${o.forecast_ship ? dayText(o.forecast_ship) : o.no_sheet > 0 ? "계산 불가(맞는 원판 규격 없음)" : "미정(보류)"} · 약속 ${dayText(o.promised_date)}보다 늦음`), missing: ["계획할 주문이 없습니다"], actions: [{ label: "생산계획 화면", route: "/ax/production" }], sources: ["생산계획 화면 데이터"], limits: COMMON_LIMITS };
  const [mat, g] = groups[0];
  const loadsWaiting = (b.loads as { status: string }[]).filter((l) => l.status === "PLANNED").length;
  return {
    ...base(id, qx),
    status: "OK",
    top: { title: g.orders.length > 1 ? `${mat} 재질 주문 ${g.orders.length}건을 한 계획으로 묶기` : `${g.orders[0].caseNo} (${mat}) 먼저 계획`, reason: `${g.orders.map((o) => o.caseNo).join(", ")} · 남은 조각 ${g.pieces}장${g.orders.some((o) => o.late) ? " · 납기 지연 위험 주문 포함" : ""}` },
    reasons: [
      ...groups.slice(0, 4).map(([m, x]) => ({ text: `${m}: 주문 ${x.orders.length}건 · 조각 ${x.pieces}장${x.orders.some((o) => o.late) ? " · 지연 위험 있음" : ""}`, basis: "같은 재질끼리 원판 배치를 함께 계산하면 원판·강화로 횟수를 줄일 여지가 있음 (계산 결과로 확인)" })),
      { text: `강화로 적재 대기 ${loadsWaiting}회`, basis: "계획된 강화로 로드" },
    ],
    risks: lateOrders.slice(0, 4).map((o) => `${o.case_no} ${o.customer_name}: 지금 기준 예상 출하 ${o.forecast_ship ? dayText(o.forecast_ship) : o.no_sheet > 0 ? "계산 불가(맞는 원판 규격 없음)" : "미정(보류)"} · 약속 ${dayText(o.promised_date)}보다 늦음`),
    missing: [],
    actions: [{ label: "생산계획 화면에서 이 주문들 선택 → 계획 수립", route: "/ax/production" }, ...lateOrders.slice(0, 1).map((o) => ({ label: `${o.case_no} 긴급 처리 영향 보기`, route: `/ax/production?rush=${o.id}` }))],
    sources: ["계획 전 주문·재질·납기 (생산계획 화면과 같은 데이터)"],
    limits: [...COMMON_LIMITS, "실제 절감량은 계획을 세운 뒤 배치 계산 결과로 확인합니다 (여기서는 묶을 후보만 제시)."],
  };
}

// ─────────────── 불량 원인 분석 ───────────────
async function qualityAnalysis(qx: Qx): Promise<AiResult> {
  const d = await qualityOverview.run(qx, { days: 90 });
  const id = "QUALITY_CAUSE_ANALYSIS" as const;
  const totalDef = d.byCause.reduce((s, x) => s + x.n, 0);
  const stageDef = (d.stageDefects as { stage: string; defects: number }[]).filter((x) => x.defects > 0).sort((a, b) => b.defects - a.defects);
  const openRework = (d.rework as { status: string }[]).filter((r) => r.status === "OPEN" || r.status === "IN_PROGRESS").length;
  if (!totalDef && !stageDef.length)
    return { ...base(id, qx), status: "NO_DATA", top: null, reasons: [], risks: openRework ? [`열린 재작업 ${openRework}건`] : [], missing: ["최근 90일 불량 기록이 없습니다"], actions: [{ label: "검사 대기 보기", route: "/ax/quality" }], sources: ["최근 90일 검사·실적 기록"], limits: COMMON_LIMITS };
  const causes = [...d.byCause].sort((a, b) => b.n - a.n);
  const types = [...d.byType].sort((a, b) => b.n - a.n);
  const topCause = causes[0];
  const share = topCause && totalDef ? topCause.n / totalDef : 0;
  const small = totalDef < 20;
  // 가장 많은 원인에 이미 진행 중인 개선 조치가 있으면 알려 주고, 없으면 등록으로 이어 준다
  const active = topCause ? (await improveList.run(qx, {})).items.filter((x) => x.status === "ACTIVE" && x.cause === topCause.key) : [];
  const canAct = qx.actor.role === "ceo" || qx.actor.role === "production";
  return {
    ...base(id, qx),
    status: "OK",
    top: topCause ? { title: `'${DEFECT_CAUSE[topCause.key] ?? topCause.key}' 원인을 먼저 확인`, reason: `최근 90일 검사 불량 ${totalDef}장 중 ${topCause.n}장 (${Math.round(share * 100)}%)` } : { title: `공정 중 불량: ${STAGE_LABEL[stageDef[0].stage as keyof typeof STAGE_LABEL] ?? stageDef[0].stage}`, reason: `${stageDef[0].defects}장` },
    reasons: [
      ...causes.slice(0, 3).map((c) => ({ text: `원인 ${DEFECT_CAUSE[c.key] ?? c.key}: ${c.n}장`, basis: "검사 기록의 불량 원인 (검사자가 입력)" })),
      ...types.slice(0, 3).map((t) => ({ text: `유형 ${DEFECT_TYPE[t.key] ?? t.key}: ${t.n}장`, basis: "검사 기록의 불량 유형" })),
      ...active.slice(0, 2).map((x) => ({ text: `진행 중인 개선 조치: ${x.title} (${x.days}일째 · ${IMPROVE_VERDICT_TEXT[x.verdict].label})`, basis: "개선 조치 기록 · 조치 전후 검사 기록 비교" })),
      ...stageDef.slice(0, 2).map((s) => ({ text: `공정 중 불량 ${STAGE_LABEL[s.stage as keyof typeof STAGE_LABEL] ?? s.stage}: ${s.defects}장`, basis: "생산 실적 기록" })),
    ],
    risks: [...(openRework ? [`열린 재작업 ${openRework}건 — 납기 영향 확인`] : []), ...(d.defectRate != null && d.defectRate > 0.03 ? [`불량률 ${(d.defectRate * 100).toFixed(1)}% (최근 90일)`] : [])],
    missing: small ? [`표본이 적습니다 (불량 ${totalDef}장) — 원인 비중은 참고용`] : [],
    actions: [...(topCause && canAct && !active.length ? [{ label: `'${DEFECT_CAUSE[topCause.key] ?? topCause.key}' 개선 조치 등록`, route: `/ax/quality?improve=${topCause.key}` }] : []), { label: "재작업 목록", route: "/ax/quality" }],
    sources: ["최근 90일 검사 기록·생산 실적 (정정된 기록은 최신 값만)"],
    limits: [...COMMON_LIMITS, "원인은 검사자가 고른 분류입니다 — 현장 확인 없이 확정하지 마세요."],
  };
}

// ─────────────── 문의 회신 초안 ───────────────
async function inquiryDraft(qx: Qx, inquiryId: string): Promise<AiResult> {
  const t = await inquiryThread.run(qx, { inquiryId });
  const inq = t.inquiry as { subject: string; case_no: string | null; customer_name: string };
  const last = [...(t.messages as { author_side: string; body: string }[])].reverse().find((m) => m.author_side === "CUSTOMER");
  const id = "INQUIRY_REPLY_DRAFT" as const;
  const order = inq.case_no ? (await qx.tx.query<{ status: string; customer_stage: string; planned_ship_date: string | null; ship_unknown: boolean; promised_date: string | null; due_changed_at: string | null }>(`select status, customer_stage, planned_ship_date, ship_unknown, promised_date, due_changed_at from orders where case_no = $1 limit 1`, [inq.case_no]))[0] : undefined;
  const text = String(last?.body ?? inq.subject);
  const facts: AiResult["reasons"] = [];
  let body: string;
  if (order) {
    const stage = CUSTOMER_STAGE_LABEL[order.customer_stage as keyof typeof CUSTOMER_STAGE_LABEL] ?? order.customer_stage;
    // 거래처 화면과 같은 판정: 보류·지난 날짜를 '출하 예정일'이라고 쓰지 않는다
    const look = shipOutlook(order, qx.today);
    const ship = look.kind === "OK" || look.kind === "LATER" ? look.date : null;
    const when = look.kind === "DONE" ? "출하를 마쳤습니다" : look.kind === "HOLD" ? "일시 보류되어 출하 일정이 정해지지 않았습니다. 담당자가 확인해 연락드리겠습니다" : ship ? `출하 예정일은 ${dayText(ship)}입니다 (생산 일정에 따라 바뀔 수 있습니다)${look.kind === "LATER" ? ` · 약속드린 ${dayText(order.promised_date)}보다 늦어질 수 있어 죄송합니다` : ""}` : "출하 일정을 다시 확인하고 있습니다";
    facts.push({ text: `${inq.case_no} 진행 단계: ${stage}`, basis: "거래처 화면과 같은 진행 단계" });
    facts.push({ text: ship ? `출하 예정 ${dayText(ship)}` : when, basis: "거래처 화면과 같은 출하 안내" });
    body = /납기|언제|출하|일정|배송/.test(text)
      ? `${inq.customer_name} 담당자님, 문의 주신 ${inq.case_no} 건은 현재 '${stage}' 단계입니다. ${when}. 변경이 생기면 포털과 담당자를 통해 안내드리겠습니다.`
      : `${inq.customer_name} 담당자님, 문의 주신 ${inq.case_no} 건 확인했습니다. 현재 '${stage}' 단계입니다. 말씀하신 내용("${text.slice(0, 40)}${text.length > 40 ? "…" : ""}")은 담당자가 확인 후 상세히 답변드리겠습니다.`;
  } else {
    body = `${inq.customer_name} 담당자님, 문의("${inq.subject}") 잘 받았습니다. 담당자가 확인한 뒤 답변드리겠습니다.`;
  }
  return {
    ...base(id, qx),
    status: "OK",
    top: { title: "회신 초안을 확인하고 필요한 부분을 고친 뒤 보내세요", reason: order ? "관련 주문의 진행 단계·출하 예정일로 작성" : "관련 주문이 없어 접수 확인 문구로 작성" },
    reasons: facts,
    risks: [],
    missing: order ? [] : ["문의에 사건번호가 없어 주문 진행 정보를 넣지 못했습니다"],
    actions: [],
    draft: { label: "회신 초안 (자동 전송 안 함)", text: body },
    sources: ["문의 내용", ...(order ? ["관련 주문의 거래처용 진행 단계"] : [])],
    limits: [...COMMON_LIMITS, "정해진 문장 틀에 사실 값을 넣은 초안입니다 — 약속·보상 문구는 사람이 판단하세요."],
  };
}

// ─────────────── 거래처: 품목 찾기 ───────────────
const USE_RULE: Record<ProductUse, { kind: "TEMPERED" | "HEAT_STRENGTHENED" | "LAMINATED"; name: string; why: string; cap: string }> = {
  RAILING: { kind: "LAMINATED", name: "접합유리", why: "난간에는 일반적으로 파손 시 파편이 중간막에 붙어 있도록 접합유리(각 판 강화 또는 배강도)를 검토합니다. 적용 기준은 설계자가 확인합니다.", cap: "LAMINATED" },
  SHOWER: { kind: "TEMPERED", name: "강화유리", why: "샤워부스·욕실은 일반적으로 깨질 때 작은 알갱이로 부서지는 강화유리를 씁니다.", cap: "TEMPER" },
  DOOR: { kind: "TEMPERED", name: "강화유리", why: "출입문은 일반적으로 강화유리를 씁니다. 손잡이·경첩 구멍은 강화 전에 가공합니다.", cap: "TEMPER" },
  WINDOW: { kind: "TEMPERED", name: "강화유리", why: "창호는 크기·위치에 따라 일반 판유리 또는 강화유리를 씁니다. 강화가 필요한 경우 견적을 요청하세요.", cap: "TEMPER" },
  FACADE: { kind: "HEAT_STRENGTHENED", name: "배강도유리", why: "커튼월·외장은 평활도가 중요해 배강도유리를 많이 쓰고, 안전이 필요한 위치는 접합과 함께 씁니다.", cap: "HS" },
  ROOF: { kind: "LAMINATED", name: "접합유리", why: "천장·지붕에는 일반적으로 파손 시 파편이 중간막에 붙어 있도록 접합유리를 검토합니다. 적용 기준은 설계자가 확인합니다.", cap: "LAMINATED" },
  FURNITURE: { kind: "TEMPERED", name: "강화유리", why: "가구 상판·선반·인테리어는 일반적으로 강화유리를 씁니다.", cap: "TEMPER" },
  SECURITY: { kind: "LAMINATED", name: "접합유리", why: "방범 목적에는 일반적으로 중간막이 있는 접합유리를 검토합니다. 방범·방음 성능은 중간막 종류·두께에 따라 다르며, 지금 고를 수 있는 중간막은 견적 요청 때 확인됩니다.", cap: "LAMINATED" },
};

async function productFinder(qx: Qx, input: { use?: string; widthMm?: number; heightMm?: number }): Promise<AiResult> {
  const id = "PORTAL_PRODUCT_FINDER" as const;
  const use = PRODUCT_USES.find((u) => u.id === input.use)?.id;
  if (!use) throw new AppError("VALIDATION", "용도를 골라주세요.");
  const rule = USE_RULE[use];
  // 거래처 DB 역할은 제조조건 표를 읽을 수 없다 → 공개 범위(크기 한계·확인 상태)만 시스템 권한으로 읽는다 (공개 가공 범위 API와 같은 범위)
  const row = (await elevated(qx.tx, () => qx.tx.query<{ config: Partial<FactoryConfig>; version_no: number; status: string }>(`select config, version_no, status from factory_configs where active and company_id = $1 order by version_no desc limit 1`, [qx.actor.companyId])))[0];
  if (!row) throw new AppError("CONFIG", "가공 범위를 아직 정하지 않았습니다. 담당자에게 문의해주세요.");
  const cfg = { sizeLimits: { ...DEMO_FACTORY_CONFIG.sizeLimits, ...row.config.sizeLimits }, status: row.status, version: row.version_no };
  const lim = cfg.sizeLimits[rule.cap as "TEMPER" | "HS" | "LAMINATED"];
  const reasons: AiResult["reasons"] = [{ text: rule.why, basis: "판유리 가공의 일반적인 쓰임 (설계·법규 기준은 설계 도서로 확인)" }];
  const risks: string[] = [];
  const missing: string[] = [];
  if (input.widthMm && input.heightMm && lim) {
    const s = Math.min(input.widthMm, input.heightMm);
    const l = Math.max(input.widthMm, input.heightMm);
    if (s > lim.maxShortMm || l > lim.maxLongMm) risks.push(`입력한 크기 ${input.widthMm}×${input.heightMm}mm가 현재 가공 범위(최대 ${lim.maxShortMm}×${lim.maxLongMm}mm)를 넘습니다 — 분할하거나 담당자와 협의가 필요합니다.`);
    else if (s < lim.minShortMm || l < lim.minLongMm) risks.push(`입력한 크기가 최소 가공 크기(${lim.minShortMm}×${lim.minLongMm}mm)보다 작습니다.`);
    else reasons.push({ text: `크기 ${input.widthMm}×${input.heightMm}mm는 현재 가공 범위 안입니다`, basis: `가공 범위 최대 ${lim.maxShortMm}×${lim.maxLongMm}mm` });
  } else missing.push("크기를 넣으면 가공 범위 안인지 함께 확인합니다");
  if (cfg.status !== "CONFIRMED") missing.push(`가공 범위는 데모 설정값(가설) v${cfg.version}입니다`);
  return {
    ...base(id, qx),
    status: "OK",
    top: { title: `${josa(rule.name, "을")} 추천합니다`, reason: rule.why },
    reasons,
    risks,
    missing,
    actions: [{ label: `${rule.name}으로 견적 요청서 열기`, route: `/portal/request?kind=${rule.kind}` }],
    sources: ["입력한 용도·크기", "한별강화 공개 가공 범위 (크기 한계)"],
    limits: ["일반적인 쓰임에 따른 안내입니다 — 안전·법규 적합성은 설계자 확인이 필요하고, 제작 가능 여부와 금액은 견적에서 확정됩니다.", "학습된 AI가 아니라 정해진 규칙입니다."],
  };
}

export const aiRun = query({
  name: "ai.run",
  roles: ["ceo", "office", "production", "customer"],
  args: v.obj({
    actionId: v.str({ max: 40 }),
    targetId: v.opt(v.str({ max: 60 })),
    input: v.opt(v.obj({ use: v.opt(v.str({ max: 20 })), widthMm: v.opt(v.int({ min: 1, max: 20000 })), heightMm: v.opt(v.int({ min: 1, max: 20000 })) })),
  }),
}).run(async (qx, a): Promise<AiResult> => {
  const def = AI_ACTIONS[a.actionId as AiActionId];
  if (!def) throw new AppError("NOT_FOUND", "알 수 없는 AI 기능입니다.");
  if (!def.roles.includes(qx.actor.role)) throw new AppError("FORBIDDEN", "이 AI 기능을 쓸 권한이 없습니다.");
  let out: AiResult;
  switch (def.id) {
    case "AX_TODAY_BRIEFING":
      out = await todayBriefing(qx);
      break;
    case "QUOTE_DECISION_ANALYSIS":
      if (!a.targetId || !/^rfq_[A-Za-z0-9_-]{6,40}$/.test(a.targetId)) throw new AppError("VALIDATION", "견적을 지정해주세요.");
      out = await quoteAnalysis(qx, a.targetId);
      break;
    case "PRODUCTION_MERGE_ANALYSIS":
      out = await productionAnalysis(qx);
      break;
    case "QUALITY_CAUSE_ANALYSIS":
      out = await qualityAnalysis(qx);
      break;
    case "INQUIRY_REPLY_DRAFT":
      if (!a.targetId || !/^inq_[A-Za-z0-9_-]{6,40}$/.test(a.targetId)) throw new AppError("VALIDATION", "문의를 지정해주세요.");
      out = await inquiryDraft(qx, a.targetId);
      break;
    case "PORTAL_PRODUCT_FINDER":
      out = await productFinder(qx, a.input ?? {});
      break;
  }
  // 사용 기록 (결과 본문은 남기지 않는다 · 앱 역할은 읽을 수 없는 내부 표)
  const runId = newId("air");
  await elevated(qx.tx, () =>
    qx.tx.query(`insert into ai_action_log (company_id, member_id, actor_role, action_id, target_id, mode, outcome, data_class, run_id) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, [qx.actor.companyId, qx.actor.memberId, qx.actor.role, def.id, a.targetId ?? null, out.method.join("+"), out.status, qx.actor.dataClass, runId]),
  );
  return { ...out, runId };
});
