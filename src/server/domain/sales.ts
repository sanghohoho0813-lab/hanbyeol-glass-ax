/**
 * 견적 요청 → 견적 → 발주 (영업 사이클)
 * 모든 단계가 같은 사건번호(case_no)를 쓴다. 견적은 개정(revision)으로 쌓이고, 승인된 견적의 계산 조건은 스냅샷으로 고정된다.
 */
import { runQuoteEngine, type QuoteEngineInput, type QuoteResult } from "@/lib/engine/quoteEngine";
import { shipDatePassed, SHIP_PASSED_MESSAGE, STALE_DRAFT_MESSAGE } from "@/lib/shared/quoteDates";
import { addDays, promiseDateOf } from "@/lib/engine/calendar";
import { AppError, stateError } from "@/lib/shared/errors";
import { v } from "@/lib/shared/v";
import { rescheduleAll } from "./reschedule";
import { command, insertRow, newId, nextNumber, one, updateVersioned, yymm, type Cx } from "../kernel";
import { checkLines } from "@/lib/engine/rules";
import { lineTitle, sameSpec } from "@/lib/engine/specFix";
import { costConfirmed, materialMap, type CostParams } from "@/lib/engine/config";
import { marginGradeOf } from "@/lib/engine/salesView";
import { elevated } from "../context";
import { activeConfig, engineContext, lineSpecOf, materials as loadMaterials, type RfqLineRow } from "./common";
import type { Tx } from "../sql";
import { routeRequest } from "./intake";

export const lineArgs = v.obj({
  label: v.dflt(v.str({ max: 80 }), ""),
  kind: v.oneOf(["TEMPERED", "HEAT_STRENGTHENED", "LAMINATED"] as const, "제품 종류"),
  plies: v.arr(v.obj({ materialId: v.id(), process: v.oneOf(["TEMPER", "HS", "ANNEALED"] as const, "판 공정") }), { min: 1, max: 4, label: "유리 구성" }),
  interlayer: v.opt(v.oneOf(["PVB_076", "PVB_152", "SGP_152"] as const, "중간막")),
  widthMm: v.int({ min: 1, max: 10000, label: "가로" }),
  heightMm: v.int({ min: 1, max: 10000, label: "세로" }),
  qty: v.int({ min: 1, max: 20000, label: "수량" }),
  edge: v.oneOf(["SEAMED", "FLAT_POLISH", "PENCIL_POLISH"] as const, "가장자리 가공"),
  holes: v.dflt(v.arr(v.obj({ diameterMm: v.num({ min: 1, max: 500, label: "구멍 지름" }), xMm: v.num({ min: -10000, max: 10000 }), yMm: v.num({ min: -10000, max: 10000 }) }), { max: 30 }), []),
  notches: v.dflt(v.int({ min: 0, max: 20 }), 0),
  cutouts: v.dflt(v.int({ min: 0, max: 20 }), 0),
  rotationAllowed: v.dflt(v.bool(), true),
  note: v.dflt(v.str({ max: 300 }), ""),
});
export type LineArgs = ReturnType<typeof lineArgs>;

const rfqArgs = v.obj({
  customerId: v.opt(v.id("cus_")),
  channel: v.dflt(v.oneOf(["PORTAL", "PHONE", "EMAIL", "KAKAO", "VISIT", "FAX"] as const, "접수 경로"), "PORTAL"),
  siteName: v.dflt(v.str({ max: 120, label: "현장명" }), ""),
  shipTo: v.dflt(v.str({ max: 200, label: "납품지" }), ""),
  requestedDate: v.opt(v.date("희망 출하일")),
  targetPrice: v.opt(v.int({ min: 1, max: 2_000_000_000, label: "희망가" })),
  includeDelivery: v.dflt(v.bool(), true),
  note: v.dflt(v.str({ max: 2000 }), ""),
  clientKey: v.str({ min: 8, max: 80, label: "요청 키", pattern: /^[A-Za-z0-9_\-]+$/ }),
  fileIds: v.dflt(v.arr(v.id("fil_"), { max: 10 }), []),
  sourceOrderId: v.opt(v.id("ord_")),
  /** 제작 불가 회신에 붙은 대안 사양으로 다시 요청할 때: 원래 요청 */
  sourceRfqId: v.opt(v.id("rfq_")),
  lines: v.arr(lineArgs, { min: 1, max: 60, label: "품목" }),
});

async function insertLines(cx: Cx, rfqId: string, customerId: string, lines: LineArgs[]) {
  let no = 1;
  for (const l of lines) {
    await insertRow(cx.tx, "rfq_lines", {
      id: newId("rql"),
      company_id: cx.actor.companyId,
      rfq_id: rfqId,
      customer_id: customerId,
      line_no: no++,
      label: l.label,
      kind: l.kind,
      plies: l.plies,
      interlayer: l.interlayer ?? null,
      width_mm: l.widthMm,
      height_mm: l.heightMm,
      qty: l.qty,
      edge: l.edge,
      holes: l.holes,
      notches: l.notches,
      cutouts: l.cutouts,
      rotation_allowed: l.rotationAllowed,
      note: l.note,
    });
  }
}

function customerOf(cx: Cx, argCustomer?: string): string {
  if (cx.actor.role === "customer") {
    if (argCustomer && argCustomer !== cx.actor.customerId) throw new AppError("FORBIDDEN", "다른 거래처로 요청할 수 없습니다.");
    return cx.actor.customerId!;
  }
  if (!argCustomer) throw new AppError("VALIDATION", "거래처를 선택해주세요.", { fieldErrors: { customerId: "거래처를 선택해주세요." } });
  return argCustomer;
}

export const submitRfq = command({
  name: "rfq.submit",
  roles: ["customer", "office", "ceo"],
  args: rfqArgs,
}).run(async (cx, a) => {
    const customerId = customerOf(cx, a.customerId);
    // 같은 요청 키 = 같은 요청 (네트워크 재시도·두 번 누름에도 1건만)
    const dup = (await cx.tx.query<{ id: string; case_no: string }>(`select id, case_no from rfqs where client_key = $1`, [a.clientKey]))[0];
    if (dup) return { rfqId: dup.id, caseNo: dup.case_no, duplicate: true };
    const cust = await one<{ id: string; status: string }>(cx.tx, `select id, status from customers where id = $1`, [customerId], "거래처");
    if (cust.status === "INACTIVE") throw stateError("거래가 중지된 거래처입니다.");
    let fromFix: "SAME" | "CHANGED" | null = null;
    if (a.sourceRfqId) {
      // 거래처는 행 정책으로 자기 요청만 보인다 · 사무실이 대신 넣을 때도 같은 거래처의 것이어야 한다
      const src = await one<{ customer_id: string; offered_fix: OfferedFix | null }>(cx.tx, `select customer_id, offered_fix from rfqs where id = $1`, [a.sourceRfqId], "원래 요청");
      if (src.customer_id !== customerId || !src.offered_fix) throw stateError("대안 사양을 받은 요청이 아닙니다. 새 견적 요청으로 보내주세요.");
      fromFix = sameSpec(a.lines, src.offered_fix.lines) ? "SAME" : "CHANGED";
    }
    const n = await nextNumber(cx.tx, cx.actor.companyId, `case:${yymm(cx.today)}`);
    const caseNo = `HB-${yymm(cx.today)}-${String(n).padStart(4, "0")}`;
    const id = newId("rfq");
    const channel = cx.actor.role === "customer" ? "PORTAL" : a.channel;
    await insertRow(cx.tx, "rfqs", {
      id,
      company_id: cx.actor.companyId,
      case_no: caseNo,
      customer_id: customerId,
      channel,
      status: "SUBMITTED",
      site_name: a.siteName,
      ship_to: a.shipTo,
      requested_date: a.requestedDate ?? null,
      target_price: a.targetPrice ?? null,
      include_delivery: a.includeDelivery,
      note: a.note,
      submitted_by: cx.actor.memberId,
      client_key: a.clientKey,
      source_order_id: a.sourceOrderId ?? null,
      source_rfq_id: a.sourceRfqId ?? null,
      data_class: cx.dataClass,
      created_at: cx.now,
      updated_at: cx.now,
    });
    await insertLines(cx, id, customerId, a.lines);
    if (a.fileIds.length) {
      const n2 = await cx.tx.query(`update files set owner_type = 'RFQ', owner_id = $1 where id = any($2) and customer_id = $3 and deleted_at is null returning id`, [id, a.fileIds, customerId]);
      if (n2.length !== a.fileIds.length) throw new AppError("VALIDATION", "첨부 파일을 찾을 수 없습니다. 다시 첨부해주세요.");
    }
    await cx.audit("rfq", id, null, { caseNo, customerId, lines: a.lines.length, channel }, caseNo);
    // 접수 즉시 담당자·회신 기한 (고객 행동 1회 → 직원 재입력 0회)
    const route = await routeRequest(cx, "RFQ", id, { reason: "NEW" });
    await cx.emit({ type: "RFQ_SUBMITTED", entityType: "rfq", entityId: id, caseNo, customerId, payload: { channel, lines: a.lines.length, reorder: !!a.sourceOrderId, fromFix: !!fromFix, fixChanged: fromFix === "CHANGED" } });
    return { rfqId: id, caseNo, duplicate: false, replyDueAt: route.dueAt };
});

const updateRfqArgs = v.obj({ rfqId: v.id("rfq_"), expectedVersion: v.int({ min: 1 }), siteName: v.dflt(v.str({ max: 120 }), ""), shipTo: v.dflt(v.str({ max: 200 }), ""), requestedDate: v.opt(v.date("희망 출하일")), targetPrice: v.opt(v.int({ min: 1, max: 2_000_000_000 })), note: v.dflt(v.str({ max: 2000 }), ""), lines: v.arr(lineArgs, { min: 1, max: 60 }) });

export const updateRfq = command({
  name: "rfq.update",
  roles: ["customer", "office", "ceo"],
  args: updateRfqArgs,
}).run(async (cx, a) => {
    const r = await one<{ id: string; status: string; case_no: string; customer_id: string; version: number }>(cx.tx, `select id, status, case_no, customer_id, version from rfqs where id = $1 for update`, [a.rfqId], "견적 요청");
    if (!["SUBMITTED", "IN_REVIEW", "CHANGE_REQUESTED", "QUOTED", "EXPIRED"].includes(r.status)) throw stateError("이미 발주로 전환되었거나 종료된 요청은 바꿀 수 없습니다. 주문 변경 요청을 이용하세요.");
    const sent = await cx.tx.query(`select id from quotes where rfq_id = $1 and status in ('ACCEPTED','ORDERED')`, [a.rfqId]);
    if (sent.length) throw stateError("수락된 견적이 있어 요청을 바꿀 수 없습니다.");
    const before = await cx.tx.query(`select * from rfq_lines where rfq_id = $1 order by line_no`, [a.rfqId]);
    await updateVersioned(cx.tx, "rfqs", a.rfqId, a.expectedVersion, { site_name: a.siteName, ship_to: a.shipTo, requested_date: a.requestedDate ?? null, target_price: a.targetPrice ?? null, note: a.note, status: "CHANGE_REQUESTED" });
    // 견적 줄이 기존 요청 줄을 참조하므로 줄을 지우지 않고, 바뀐 요청으로 새 견적을 만든다: 기존 줄은 보관 → 새 줄 번호 이어서
    // 작성 중·승인된 견적과 견적 차수는 거래처 권한으로 보이지 않는다 → 이전 품목 보관·견적 대체는 서버가 내부 권한으로 (대상: 이미 확인된 이 요청)
    await elevated(cx.tx, async () => {
      await cx.tx.query(`update rfq_lines set line_no = line_no + 1000 * (select coalesce(max(revision),0) + 1 from quotes where rfq_id = $1) where rfq_id = $1 and line_no < 1000`, [a.rfqId]);
      await insertLines(cx, a.rfqId, r.customer_id, a.lines);
      await cx.tx.query(`update quotes set status = 'SUPERSEDED', version = version + 1, updated_at = now() where rfq_id = $1 and status in ('DRAFT','APPROVED','SENT','CHANGE_REQUESTED','EXPIRED')`, [a.rfqId]);
    });
    await cx.audit("rfq", a.rfqId, { lines: before.length }, { lines: a.lines.length }, r.case_no);
    if (cx.actor.role === "customer") await routeRequest(cx, "RFQ", a.rfqId, { reason: "CUSTOMER_FOLLOWUP" });
    await cx.emit({ type: "RFQ_UPDATED", entityType: "rfq", entityId: a.rfqId, caseNo: r.case_no, customerId: r.customer_id, payload: { lines: a.lines.length } });
    return { rfqId: a.rfqId, caseNo: r.case_no };
});

export const withdrawRfq = command({
  name: "rfq.withdraw",
  roles: ["customer", "office", "ceo"],
  args: v.obj({ rfqId: v.id("rfq_"), expectedVersion: v.int({ min: 1 }), reason: v.dflt(v.str({ max: 500 }), "") }),
}).run(async (cx, a) => {
    const r = await one<{ status: string; case_no: string; customer_id: string }>(cx.tx, `select status, case_no, customer_id from rfqs where id = $1 for update`, [a.rfqId], "견적 요청");
    if (["CONVERTED", "WITHDRAWN", "DECLINED"].includes(r.status)) throw stateError("이미 종료된 요청입니다.");
    await updateVersioned(cx.tx, "rfqs", a.rfqId, a.expectedVersion, { status: "WITHDRAWN", decline_reason: a.reason });
    await cx.tx.query(`update quotes set status = 'VOID', version = version + 1, updated_at = now() where rfq_id = $1 and status in ('DRAFT','APPROVED','SENT','CHANGE_REQUESTED')`, [a.rfqId]);
    await cx.audit("rfq", a.rfqId, { status: r.status }, { status: "WITHDRAWN", reason: a.reason }, r.case_no);
    await cx.emit({ type: "RFQ_WITHDRAWN", entityType: "rfq", entityId: a.rfqId, caseNo: r.case_no, customerId: r.customer_id, payload: { reason: a.reason } });
    return { ok: true };
});

/** 거래처에 보내는 대안 사양 — 바뀐 점과 품목만 (추천가·출하일·재고는 넣지 않는다: 금액은 승인된 견적으로만 나간다) */
export interface OfferedFix {
  changes: string[];
  lines: LineArgs[];
  /** 만들 수는 있지만 확인이 필요한 점 (꼭짓점에 가까운 구멍 등) — 이 항목이 생기기 전 회신에는 없다 */
  cautions?: string[];
  /** 제조조건이 공장 확인 전(가설)일 때 계산한 것인가 */
  hypothesis: boolean;
}

/**
 * 화면이 보낸 값을 믿지 않고, 저장된 마지막 계산에서 가져와 지금 제조조건·원판·강화로로 한 번 더 계산한다.
 * 운영(LIVE)에서 제조조건이 아직 가설이면 '만들 수 있다'는 회신도 가격 발송과 같은 규칙이다: 대표가 확인(hypothesisAck)해야 나간다.
 */
async function offeredFix(cx: Cx, rfqId: string, ack: boolean): Promise<OfferedFix> {
  const q = (await cx.tx.query<{ id: string }>(`select id from quotes where rfq_id = $1 and status = 'DRAFT' order by revision desc limit 1`, [rfqId]))[0];
  const res = q ? (await elevated(cx.tx, () => cx.tx.query<{ result: QuoteResult }>(`select result from quote_costings where quote_id = $1`, [q.id])))[0]?.result : undefined;
  const fix = res?.fix;
  if (!fix?.solved) throw stateError("함께 보낼 대안 사양이 없습니다. '다시 계산'으로 최신 계산을 만든 뒤 보내거나, 대안 없이 회신해주세요.");
  const ctx = await engineContext(cx.tx, cx.today);
  const hypothesis = ctx.cfg.status !== "CONFIRMED";
  if (hypothesis && cx.dataClass === "LIVE") {
    if (cx.actor.role !== "ceo" || !ack) throw new AppError("STATE", "제조조건이 아직 공장 확인 전입니다. '만들 수 있는 사양'은 설정에서 공장 기준으로 확정하거나 대표가 확인한 뒤 보낼 수 있습니다. 대안 없이는 지금 회신할 수 있습니다.", { needsCeoAck: true });
    await cx.audit("rfq", rfqId, null, { hypothesisAck: true, factoryConfig: ctx.cfg.status });
  }
  const now = runQuoteEngine({ lines: fix.lines, today: cx.today, includeDelivery: false }, ctx, false);
  if (now.blocked) throw stateError("제조조건이나 원판이 바뀌어 이 대안으로는 만들 수 없습니다. '다시 계산'을 누른 뒤 보내주세요.");
  const told = (n: { lineKey: string; text: string }) => (fix.lines.length > 1 && n.lineKey !== "-" ? `${lineTitle(n.lineKey)}: ${n.text}` : n.text);
  // 직원이 창에서 본 '확인할 점'과 지금 계산이 다르면 보내지 않는다 — 아무도 보지 못한 경고가 거래처에게 먼저 가지 않게
  const cautions = now.violations.filter((x) => x.severity === "WARN").map((x) => told({ lineKey: x.lineKey, text: x.message }));
  const seen = (fix.cautions ?? []).map(told);
  if (cautions.length !== seen.length || cautions.some((x) => !seen.includes(x))) throw stateError("대안에서 확인할 점이 계산했을 때와 달라졌습니다. '다시 계산'을 눌러 확인한 뒤 보내주세요.");
  const rows = await cx.tx.query<{ line_no: number; note: string }>(`select line_no, note from rfq_lines where rfq_id = $1 and line_no < 1000`, [rfqId]);
  return {
    hypothesis,
    changes: fix.changes.map(told),
    cautions,
    lines: fix.lines.map((l) => ({ label: l.label ?? "", kind: l.kind, plies: l.plies, interlayer: l.interlayer, widthMm: l.widthMm, heightMm: l.heightMm, qty: l.qty, edge: l.edge, holes: l.holes, notches: l.notches, cutouts: l.cutouts, rotationAllowed: l.rotationAllowed, note: rows.find((x) => `L${x.line_no}` === l.key)?.note ?? "" })),
  };
}

export const declineRfq = command({
  name: "rfq.decline",
  roles: ["office", "ceo"],
  args: v.obj({ rfqId: v.id("rfq_"), expectedVersion: v.int({ min: 1 }), reason: v.str({ min: 2, max: 500, label: "회신 사유" }), offerFix: v.dflt(v.bool(), false), hypothesisAck: v.dflt(v.bool(), false) }),
}).run(async (cx, a) => {
    const r = await one<{ status: string; case_no: string; customer_id: string }>(cx.tx, `select status, case_no, customer_id from rfqs where id = $1 for update`, [a.rfqId], "견적 요청");
    if (["CONVERTED", "WITHDRAWN", "DECLINED"].includes(r.status)) throw stateError("이미 종료된 요청입니다.");
    const offer = a.offerFix ? await offeredFix(cx, a.rfqId, a.hypothesisAck) : null;
    await updateVersioned(cx.tx, "rfqs", a.rfqId, a.expectedVersion, { status: "DECLINED", decline_reason: a.reason, offered_fix: offer ? JSON.stringify(offer) : null });
    await cx.tx.query(`update quotes set status = 'VOID', version = version + 1, updated_at = now() where rfq_id = $1 and status in ('DRAFT','APPROVED','SENT','ACCEPTED','CHANGE_REQUESTED')`, [a.rfqId]);
    await cx.audit("rfq", a.rfqId, { status: r.status }, { status: "DECLINED", reason: a.reason, offered: offer?.changes ?? null }, r.case_no);
    await cx.emit({ type: "RFQ_DECLINED", entityType: "rfq", entityId: a.rfqId, caseNo: r.case_no, customerId: r.customer_id, payload: { reason: a.reason, offered: !!offer } });
    return { ok: true, offered: !!offer };
});

// ─────────────────────────────────────────────────────────────
// 견적 계산 (엔진 실행 → 초안 견적 + 계산 스냅샷)
// ─────────────────────────────────────────────────────────────

export async function computeQuoteFor(cx: Cx, rfqId: string, over: { targetPrice?: number; rawPricePerM2?: Record<string, number>; requestedDate?: string; includeDelivery?: boolean }) {
  // 원재료 단가 직접 입력은 대표만 (영업·생산은 원재료 단가를 보거나 넣지 않는다 — 계산은 서버가 설정값으로)
  if (over.rawPricePerM2 && cx.actor.role !== "ceo") throw new AppError("FORBIDDEN", "원재료 단가 입력은 대표만 할 수 있습니다.");
  const r0 = await one<{ id: string; case_no: string; customer_id: string; status: string; requested_date: string | null; target_price: number | null; include_delivery: boolean }>(
    cx.tx,
    `select id, case_no, customer_id, status, requested_date, target_price, include_delivery from rfqs where id = $1 for update`,
    [rfqId],
    "견적 요청",
  );
  // 대표가 앞서 넣은 원재료 입력가는 계산에만 쓴다 (영업 DB 역할은 이 열을 읽을 수 없다)
  const raw = (await elevated(cx.tx, () => cx.tx.query<{ raw_price: Record<string, number> }>(`select raw_price from rfqs where id = $1`, [rfqId])))[0]?.raw_price ?? {};
  const r = { ...r0, raw_price: raw };
  if (["CONVERTED", "WITHDRAWN", "DECLINED"].includes(r.status)) throw stateError("종료된 요청은 견적을 계산할 수 없습니다.");
  const rows = await cx.tx.query<RfqLineRow>(`select * from rfq_lines where rfq_id = $1 and line_no < 1000 order by line_no`, [rfqId]);
  if (!rows.length) throw stateError("견적할 품목이 없습니다.");
  const ctx = await engineContext(cx.tx, cx.today);
  const input: QuoteEngineInput = {
    lines: rows.map((x) => lineSpecOf(x)),
    today: cx.today,
    requestedDate: over.requestedDate ?? r.requested_date ?? undefined,
    targetPrice: over.targetPrice ?? r.target_price ?? undefined,
    rawPricePerM2: over.rawPricePerM2 ?? (Object.keys(r.raw_price ?? {}).length ? r.raw_price : undefined),
    includeDelivery: over.includeDelivery ?? r.include_delivery,
  };
  const res: QuoteResult = runQuoteEngine(input, ctx);
  // 이 계산에 쓴 원판 단가 — 단가는 원가 설정 버전과 따로 바뀌므로, 나중에 '같은 기준이었나'를 판단하려면 함께 남겨야 한다
  const used = new Set(input.lines.flatMap((l) => l.plies.map((p) => p.materialId)));
  const sheetPrices = Object.fromEntries(ctx.skus.filter((s) => used.has(s.materialId)).map((s) => [s.id, s.unitCost]));
  if (over.rawPricePerM2) await cx.tx.query(`update rfqs set raw_price = $2 where id = $1`, [rfqId, JSON.stringify(over.rawPricePerM2)]);
  // 새 계산이 나오면 이전의 열린 견적(작성·승인·발송·수락·변경요청)은 모두 대체 — 옛 견적으로 발주하는 우회 차단
  await cx.tx.query(`update quotes set status = 'SUPERSEDED', version = version + 1, updated_at = now() where rfq_id = $1 and status in ('DRAFT','APPROVED','SENT','ACCEPTED','CHANGE_REQUESTED')`, [rfqId]);
  const rev = Number((await cx.tx.query<{ n: number }>(`select coalesce(max(revision),0)::int + 1 as n from quotes where rfq_id = $1`, [rfqId]))[0].n);
  const settings = (await cx.tx.query<{ settings: { quoteValidityDays?: number } }>(`select settings from companies where id = $1`, [cx.actor.companyId]))[0]?.settings ?? {};
  const quoteId = newId("quo");
  // 약속 출하일: 기존 계획을 흔들지 않고 가능한 날 (희망일이 그보다 늦으면 희망일). 재배치가 필요하면 담당자가 조정
  const shipDate = res.blocked ? null : promiseDateOf(res.schedule.keepPlan.shipDate, input.requestedDate, ctx.cfg);
  await insertRow(cx.tx, "quotes", {
    id: quoteId,
    company_id: cx.actor.companyId,
    rfq_id: rfqId,
    case_no: r.case_no,
    customer_id: r.customer_id,
    revision: rev,
    status: "DRAFT",
    valid_until: addDays(cx.today, settings.quoteValidityDays ?? 14),
    ship_date: shipDate,
    supply_amount: res.blocked ? 0 : res.price.recommended,
    vat: res.blocked ? 0 : res.price.vat,
    total: res.blocked ? 0 : res.price.totalWithVat,
    basis: res.cost.basis,
    terms: "부가세 별도 · 공장 상차도 기준이 아닌 납품지 도착 기준(물류비 포함 시) · 유효기간 내 발주 시 확정",
    created_by: cx.actor.memberId,
    data_class: cx.dataClass,
    created_at: cx.now,
    updated_at: cx.now,
  });
  let no = 1;
  for (const pl of res.price.lines) {
    const row = rows.find((x) => `L${x.line_no}` === pl.key)!;
    await insertRow(cx.tx, "quote_lines", {
      id: newId("qul"),
      company_id: cx.actor.companyId,
      quote_id: quoteId,
      customer_id: r.customer_id,
      rfq_line_id: row.id,
      line_no: no++,
      description: describeLine(row),
      qty: pl.qty,
      area_m2: pl.areaM2,
      unit_price: res.blocked ? 0 : pl.unitPrice,
      amount: res.blocked ? 0 : pl.amount,
    });
  }
  await insertRow(cx.tx, "quote_costings", {
    id: newId("qco"),
    company_id: cx.actor.companyId,
    quote_id: quoteId,
    engine_version: res.engineVersion,
    input_digest: res.inputDigest,
    factory_config_version: res.configVersion,
    cost_params_version: res.costVersion,
    input: { ...input, context: { configStatus: ctx.cfg.status, costSource: ctx.cost.source, openOrders: ctx.openWork.length, mergeCandidates: ctx.mergeCandidates.length, remnants: ctx.remnants.length, sheetStock: ctx.sheetStock, sheetPrices } },
    result: res,
    verdict: res.decision.verdict,
    est_cost: res.price.estCost,
    est_margin_rate: res.price.estMarginRate,
    recommended_price: res.price.recommended,
    floor_price: res.price.floor,
    created_at: cx.now,
  });
  if (["SUBMITTED", "CHANGE_REQUESTED", "EXPIRED"].includes(r.status)) await cx.tx.query(`update rfqs set status = 'IN_REVIEW', version = version + 1, updated_at = now() where id = $1`, [rfqId]);
  await cx.audit("quote", quoteId, null, { revision: rev, verdict: res.decision.verdict, recommended: res.price.recommended, estCost: res.price.estCost }, r.case_no);
  await cx.emit({ type: "QUOTE_COMPUTED", entityType: "quote", entityId: quoteId, caseNo: r.case_no, customerId: r.customer_id, payload: { rfqId, revision: rev, verdict: res.decision.verdict, recommended: res.price.recommended, estCost: res.price.estCost, margin: res.price.estMarginRate, sheets: res.cost.standalone.sheets, auto: cx.actor.memberId === SYSTEM_MEMBER } });
  return { quoteId, revision: rev, verdict: res.decision.verdict };
}

export const SYSTEM_MEMBER = "system:auto";

export function describeLine(r: Pick<RfqLineRow, "kind" | "plies" | "width_mm" | "height_mm" | "interlayer" | "label">): string {
  const kind = r.kind === "TEMPERED" ? "강화" : r.kind === "HEAT_STRENGTHENED" ? "배강도" : "접합";
  const plies = r.plies.map((p) => p.materialId).join("+");
  return `${r.label ? `${r.label} · ` : ""}${kind} ${plies}${r.interlayer ? ` (${r.interlayer.replace("_", " ").replace("076", "0.76").replace("152", "1.52")})` : ""} ${r.width_mm}×${r.height_mm}`;
}

export const computeQuote = command({
  name: "quote.compute",
  roles: ["office", "ceo"],
  args: v.obj({
    rfqId: v.id("rfq_"),
    targetPrice: v.opt(v.int({ min: 1, max: 2_000_000_000 })),
    requestedDate: v.opt(v.date("희망 출하일")),
    rawPricePerM2: v.opt(v.record(v.int({ min: 0, max: 1_000_000, label: "원재료 가격" }))),
    includeDelivery: v.opt(v.bool()),
  }),
}).run((cx, a) => computeQuoteFor(cx, a.rfqId, a));

async function quoteRow(tx: Tx, id: string) {
  return one<{ id: string; rfq_id: string; case_no: string; customer_id: string; status: string; valid_until: string | null; ship_date: string | null; supply_amount: number; version: number; revision: number }>(
    tx,
    `select id, rfq_id, case_no, customer_id, status, valid_until, ship_date, supply_amount, version, revision from quotes where id = $1 for update`,
    [id],
    "견적",
  );
}

export const adjustQuote = command({
  name: "quote.adjust",
  roles: ["office", "ceo"],
  args: v.obj({
    quoteId: v.id("quo_"),
    expectedVersion: v.int({ min: 1 }),
    lines: v.dflt(v.arr(v.obj({ lineNo: v.int({ min: 1 }), unitPrice: v.int({ min: 0, max: 500_000_000, label: "단가" }) }), { max: 60 }), []),
    shipDate: v.opt(v.date("출하 예정일")),
    validUntil: v.opt(v.date("유효기간")),
    customerNote: v.dflt(v.str({ max: 1000 }), ""),
    reason: v.str({ min: 2, max: 500, label: "수정 사유" }),
  }),
}).run(async (cx, a) => {
    const q = await quoteRow(cx.tx, a.quoteId);
    if (q.status !== "DRAFT") throw stateError("승인 전(작성 중) 견적만 수정할 수 있습니다.");
    const cost = await one<{ floor_price: number; recommended_price: number; override: unknown; verdict: string }>(cx.tx, `select floor_price, recommended_price, override, verdict from quote_costings where quote_id = $1`, [a.quoteId]);
    if (cost.verdict === "BLOCKED") throw new AppError("BLOCKED_RULE", "제조 불가 판정 견적은 가격을 조정할 수 없습니다. 사양을 바꿔 다시 계산하세요.");
    const lines = await cx.tx.query<{ id: string; line_no: number; qty: number; unit_price: number; amount: number }>(`select id, line_no, qty, unit_price, amount from quote_lines where quote_id = $1 order by line_no`, [a.quoteId]);
    for (const ch of a.lines) {
      const l = lines.find((x) => x.line_no === ch.lineNo);
      if (!l) throw new AppError("VALIDATION", `${ch.lineNo}번 줄이 없습니다.`);
      l.unit_price = ch.unitPrice;
      l.amount = ch.unitPrice * l.qty;
      await cx.tx.query(`update quote_lines set unit_price = $2, amount = $3 where id = $1`, [l.id, l.unit_price, l.amount]);
    }
    const supply = lines.reduce((s, l) => s + l.amount, 0);
    const vat = Math.round(supply * 0.1);
    // 마진율은 원가가 필요하므로 서버 계산(대표 전용 기록)으로만 — 조정 기록(override)에는 판매가 기준 등급만 남긴다
    const estCost = (await elevated(cx.tx, () => cx.tx.query<{ est_cost: number }>(`select est_cost from quote_costings where quote_id = $1`, [a.quoteId])))[0]?.est_cost ?? 0;
    const margin = supply > 0 ? (supply - estCost) / supply : -1;
    const grade = marginGradeOf(supply, cost.recommended_price, cost.floor_price);
    const override = { by: cx.actor.memberId, byName: cx.actor.name, at: cx.now.toISOString(), reason: a.reason, recommended: cost.recommended_price, adjusted: supply, grade, belowFloor: supply < cost.floor_price };
    if (a.shipDate && a.shipDate < cx.today) throw new AppError("VALIDATION", "출하 예정일은 오늘 이후로 정해주세요.", { fieldErrors: { shipDate: "오늘 이후 날짜" } });
    await updateVersioned(cx.tx, "quotes", a.quoteId, a.expectedVersion, { supply_amount: supply, vat, total: supply + vat, ship_date: a.shipDate ?? q.ship_date, valid_until: a.validUntil ?? q.valid_until, customer_note: a.customerNote });
    await cx.tx.query(`update quote_costings set override = $2 where quote_id = $1`, [a.quoteId, JSON.stringify(override)]);
    await cx.audit("quote", a.quoteId, { supply: q.supply_amount, shipDate: q.ship_date }, { supply, shipDate: a.shipDate ?? q.ship_date, reason: a.reason }, q.case_no);
    await cx.emit({ type: "QUOTE_ADJUSTED", entityType: "quote", entityId: a.quoteId, caseNo: q.case_no, customerId: q.customer_id, payload: { supply, margin, belowFloor: override.belowFloor } });
    return { supply, grade, belowFloor: override.belowFloor, ...(cx.actor.role === "ceo" ? { marginRate: Math.round(margin * 10000) / 10000 } : {}) };
});

/**
 * 운영(LIVE) 기록에서 제조조건·원가 설정이 아직 가설(데모 설정값)이면 거래처에 가격을 보내지 않는다.
 * 대표가 직접 확인(hypothesisAck)하면 보낼 수 있고, 그 사실을 감사 기록에 남긴다. 연습 모드·데모는 해당 없음.
 */
async function assertSendable(cx: Cx, quoteId: string, ack: boolean) {
  if (cx.dataClass !== "LIVE") return;
  const cfg = (await cx.tx.query<{ status: string }>(`select status from factory_configs where active order by version_no desc limit 1`))[0];
  const cost = (await elevated(cx.tx, () => cx.tx.query<{ source: CostParams["source"]; baseSource: CostParams["baseSource"] }>(`select source, base_source as "baseSource" from cost_params where active order by version_no desc limit 1`)))[0];
  const hyp = cfg?.status !== "CONFIRMED" || !costConfirmed(cost);
  if (!hyp) return;
  if (cx.actor.role !== "ceo" || !ack) throw new AppError("STATE", "제조조건·원가 설정이 아직 공장 확인 전입니다. 설정에서 공장 기준·실제 원가표로 확정하거나, 대표가 확인한 뒤 발송하세요.", { needsCeoAck: true });
  await cx.audit("quote", quoteId, null, { hypothesisAck: true, factoryConfig: cfg?.status ?? null, costSource: cost?.source ?? null });
}

async function sendQuote(cx: Cx, q: { id: string; rfq_id: string; case_no: string; customer_id: string }) {
  await cx.tx.query(`update quotes set status = 'SENT', sent_at = $2, version = version + 1, updated_at = now() where id = $1`, [q.id, cx.now.toISOString()]);
  await cx.tx.query(`update rfqs set status = 'QUOTED', version = version + 1, updated_at = now() where id = $1`, [q.rfq_id]);
  await cx.emit({ type: "QUOTE_SENT", entityType: "quote", entityId: q.id, caseNo: q.case_no, customerId: q.customer_id, payload: { rfqId: q.rfq_id } });
}

export const approveQuote = command({
  name: "quote.approve",
  roles: ["office", "ceo"],
  args: v.obj({ quoteId: v.id("quo_"), expectedVersion: v.int({ min: 1 }), send: v.dflt(v.bool(), true), hypothesisAck: v.dflt(v.bool(), false) }),
}).run(async (cx, a) => {
    const q = await quoteRow(cx.tx, a.quoteId);
    if (q.status !== "DRAFT") throw stateError("작성 중인 견적만 승인할 수 있습니다.");
    if (a.send) await assertSendable(cx, a.quoteId, a.hypothesisAck);
    const c0 = await one<{ verdict: string; floor_price: number }>(cx.tx, `select verdict, floor_price from quote_costings where quote_id = $1`, [a.quoteId]);
    // 실증 기록용 예상 원가는 서버 계산으로 (승인자에게 응답하지 않음)
    const c = { ...c0, est_cost: (await elevated(cx.tx, () => cx.tx.query<{ est_cost: number }>(`select est_cost from quote_costings where quote_id = $1`, [a.quoteId])))[0]?.est_cost ?? 0 };
    if (c.verdict === "BLOCKED") throw new AppError("BLOCKED_RULE", "안전·필수 제조조건을 위반한 견적은 승인할 수 없습니다 (우회 불가). 사양을 바꿔 다시 계산하세요.");
    if (q.supply_amount <= 0) throw stateError("견적 금액이 없습니다.");
    if (q.supply_amount < c.floor_price && cx.actor.role !== "ceo") throw new AppError("FORBIDDEN", "하한 마진보다 낮은 가격입니다. 대표자 승인이 필요합니다.", { needsCeo: true });
    if (!q.ship_date || !q.valid_until) throw stateError("출하 예정일과 유효기간을 정해주세요.");
    if (q.valid_until < cx.today) throw stateError("유효기간이 이미 지났습니다. 유효기간을 수정하세요.");
    // 계산 후 승인이 늦어 출하 가능일이 이미 지난 견적을 보내지 않는다 (받자마자 발주할 수 없는 견적이 됨 · D-37)
    if (shipDatePassed(q.ship_date, cx.today)) throw stateError(STALE_DRAFT_MESSAGE, { shipPassed: true, shipDate: q.ship_date });
    await updateVersioned(cx.tx, "quotes", a.quoteId, a.expectedVersion, { status: "APPROVED", approved_by: cx.actor.memberId, approved_at: cx.now });
    await cx.audit("quote", a.quoteId, { status: "DRAFT" }, { status: "APPROVED", supply: q.supply_amount, belowFloor: q.supply_amount < c.floor_price }, q.case_no);
    await cx.emit({ type: "QUOTE_APPROVED", entityType: "quote", entityId: a.quoteId, caseNo: q.case_no, customerId: q.customer_id, payload: { supply: q.supply_amount, estCost: c.est_cost, verdict: c.verdict, belowFloor: q.supply_amount < c.floor_price, rfqId: q.rfq_id } });
    if (a.send) await sendQuote(cx, q);
    return { status: a.send ? "SENT" : "APPROVED" };
});

export const sendApprovedQuote = command({
  name: "quote.send",
  roles: ["office", "ceo"],
  args: v.obj({ quoteId: v.id("quo_"), expectedVersion: v.int({ min: 1 }), hypothesisAck: v.dflt(v.bool(), false) }),
}).run(async (cx, a) => {
    const q = await quoteRow(cx.tx, a.quoteId);
    if (q.version !== a.expectedVersion) throw new AppError("VERSION_CONFLICT", "다른 사용자가 먼저 수정했습니다. 새로고침 후 다시 시도해주세요.");
    if (q.status !== "APPROVED") throw stateError("승인된 견적만 발송할 수 있습니다.");
    if (shipDatePassed(q.ship_date, cx.today)) throw stateError(STALE_DRAFT_MESSAGE, { shipPassed: true, shipDate: q.ship_date });
    await assertSendable(cx, a.quoteId, a.hypothesisAck);
    await sendQuote(cx, q);
    return { status: "SENT" };
});

/** 유효기간이 지난 발송 견적을 만료 처리하고 true 반환 */
async function expireIfNeeded(cx: Cx, q: { id: string; status: string; valid_until: string | null; rfq_id: string; case_no: string; customer_id: string }): Promise<boolean> {
  if ((q.status === "SENT" || q.status === "ACCEPTED") && q.valid_until && q.valid_until < cx.today) {
    await cx.tx.query(`update quotes set status = 'EXPIRED', version = version + 1, updated_at = now() where id = $1`, [q.id]);
    await cx.tx.query(`update rfqs set status = 'EXPIRED', version = version + 1, updated_at = now() where id = $1 and status = 'QUOTED'`, [q.rfq_id]);
    await cx.emit({ type: "QUOTE_EXPIRED", entityType: "quote", entityId: q.id, caseNo: q.case_no, customerId: q.customer_id });
    return true;
  }
  return false;
}


/**
 * 수락·발주 직전 확인 (거래처가 누르는 경우 포함):
 *  ① 요청이 종료(회신 불가·철회·만료)되지 않았는가 ② 이 요청의 최신 견적인가
 *  ③ 승인 당시 판정이 BLOCK이 아니었는가 ④ 지금의 제조조건으로도 안전·필수 조건을 위반하지 않는가
 *  ⑤ 견적의 출하 가능일이 아직 지나지 않았는가
 * 원가 계산표·제조조건은 거래처 권한으로 보이지 않으므로 서버가 내부 권한으로 확인한다 (대상은 이미 확인된 견적 1건).
 */
async function assertOrderable(cx: Cx, q: { id: string; rfq_id: string; revision: number; ship_date: string | null }) {
  const rfq = await one<{ status: string }>(cx.tx, `select status from rfqs where id = $1`, [q.rfq_id], "견적 요청");
  if (["DECLINED", "WITHDRAWN", "EXPIRED"].includes(rfq.status)) throw stateError("종료된 견적 요청입니다. 새로 요청해주세요.");
  // ⑤ 출하 가능일이 지난 견적 — 지난 날짜를 약속 출하일로 만들지 않는다 (src/lib/shared/quoteDates.ts)
  if (shipDatePassed(q.ship_date, cx.today)) throw stateError(SHIP_PASSED_MESSAGE, { shipPassed: true, shipDate: q.ship_date });
  await elevated(cx.tx, async () => {
    const latest = (await cx.tx.query<{ revision: number }>(`select max(revision)::int as revision from quotes where rfq_id = $1`, [q.rfq_id]))[0]?.revision ?? q.revision;
    if (latest !== q.revision) throw stateError("더 최근 견적이 있습니다. 최신 견적으로 진행해주세요.");
    const c = (await cx.tx.query<{ verdict: string }>(`select verdict from quote_costings where quote_id = $1`, [q.id]))[0];
    if (!c || c.verdict === "BLOCKED") throw new AppError("BLOCKED_RULE", "제조 불가 판정 견적은 발주할 수 없습니다.");
    const lines = await cx.tx.query<RfqLineRow>(`select rl.* from rfq_lines rl join quote_lines ql on ql.rfq_line_id = rl.id where ql.quote_id = $1`, [q.id]);
    const cfg = await activeConfig(cx.tx);
    const mats = materialMap(await loadMaterials(cx.tx));
    const blocks = checkLines(lines.map((l, i) => lineSpecOf(l, `L${i + 1}`)), cfg, mats).filter((v) => v.severity === "BLOCK");
    if (blocks.length) throw new AppError("BLOCKED_RULE", `제조조건이 바뀌어 이 견적으로는 제작할 수 없습니다 (${blocks[0].message}). 재견적이 필요합니다.`);
  });
}

export const acceptQuote = command({
  name: "quote.accept",
  roles: ["customer", "office", "ceo"],
  args: v.obj({ quoteId: v.id("quo_"), expectedVersion: v.int({ min: 1 }) }),
}).run(async (cx, a) => {
    const q = await quoteRow(cx.tx, a.quoteId);
    if (await expireIfNeeded(cx, q)) return { status: "EXPIRED", expired: true };
    if (q.status !== "SENT") throw stateError(q.status === "ACCEPTED" ? "이미 수락한 견적입니다." : "수락할 수 있는 견적이 아닙니다.");
    await assertOrderable(cx, q);
    await updateVersioned(cx.tx, "quotes", a.quoteId, a.expectedVersion, { status: "ACCEPTED", decided_at: cx.now, decided_by: cx.actor.memberId });
    await cx.audit("quote", a.quoteId, { status: "SENT" }, { status: "ACCEPTED" }, q.case_no);
    await cx.emit({ type: "QUOTE_ACCEPTED", entityType: "quote", entityId: a.quoteId, caseNo: q.case_no, customerId: q.customer_id });
    return { status: "ACCEPTED", expired: false };
});

export const requestQuoteChange = command({
  name: "quote.requestChange",
  roles: ["customer", "office", "ceo"],
  args: v.obj({ quoteId: v.id("quo_"), expectedVersion: v.int({ min: 1 }), message: v.str({ min: 2, max: 2000, label: "변경 요청 내용" }) }),
}).run(async (cx, a) => {
    const q = await quoteRow(cx.tx, a.quoteId);
    if (!["SENT", "ACCEPTED", "EXPIRED"].includes(q.status)) throw stateError("발송된 견적에만 변경을 요청할 수 있습니다.");
    await updateVersioned(cx.tx, "quotes", a.quoteId, a.expectedVersion, { status: "CHANGE_REQUESTED", decided_at: cx.now, decided_by: cx.actor.memberId, decision_note: a.message });
    await cx.tx.query(`update rfqs set status = 'CHANGE_REQUESTED', version = version + 1, updated_at = now() where id = $1`, [q.rfq_id]);
    await cx.audit("quote", a.quoteId, { status: q.status }, { status: "CHANGE_REQUESTED", message: a.message }, q.case_no);
    // 거래처가 포털에서 누르든, 직원이 전화 내용을 대신 기록하든 같은 요청 — 담당자·새 회신 기한을 다시 정한다
    // (이전 기한이 그대로 남아 '기한 지남'으로 잡히거나 거래처 화면에 지난 회신 예정이 보이지 않게)
    await routeRequest(cx, "RFQ", q.rfq_id, { reason: "CUSTOMER_FOLLOWUP" });
    await cx.emit({ type: "QUOTE_CHANGE_REQUESTED", entityType: "quote", entityId: a.quoteId, caseNo: q.case_no, customerId: q.customer_id, payload: { message: a.message.slice(0, 200) } });
    return { status: "CHANGE_REQUESTED" };
});

export const rejectQuote = command({
  name: "quote.reject",
  roles: ["customer", "office", "ceo"],
  args: v.obj({ quoteId: v.id("quo_"), expectedVersion: v.int({ min: 1 }), reason: v.str({ min: 1, max: 500, label: "사유" }) }),
}).run(async (cx, a) => {
    const q = await quoteRow(cx.tx, a.quoteId);
    if (!["SENT", "ACCEPTED", "CHANGE_REQUESTED", "EXPIRED"].includes(q.status)) throw stateError("거절할 수 있는 견적이 아닙니다.");
    await updateVersioned(cx.tx, "quotes", a.quoteId, a.expectedVersion, { status: "REJECTED", decided_at: cx.now, decided_by: cx.actor.memberId, decision_note: a.reason });
    await cx.tx.query(`update rfqs set status = 'WITHDRAWN', decline_reason = $2, version = version + 1, updated_at = now() where id = $1`, [q.rfq_id, `견적 거절: ${a.reason}`]);
    await cx.audit("quote", a.quoteId, { status: q.status }, { status: "REJECTED", reason: a.reason }, q.case_no);
    await cx.emit({ type: "QUOTE_REJECTED", entityType: "quote", entityId: a.quoteId, caseNo: q.case_no, customerId: q.customer_id, payload: { reason: a.reason.slice(0, 200) } });
    return { status: "REJECTED" };
});

export const confirmOrder = command({
  name: "order.confirm",
  planning: "RESCHEDULE",
  roles: ["customer", "office", "ceo"],
  args: v.obj({ quoteId: v.id("quo_"), poNo: v.dflt(v.str({ max: 60, label: "발주 번호" }), ""), siteName: v.opt(v.str({ max: 120 })), shipTo: v.opt(v.str({ max: 200 })), note: v.dflt(v.str({ max: 1000 }), "") }),
}).run(async (cx, a) => {
    const q = await quoteRow(cx.tx, a.quoteId);
    if (await expireIfNeeded(cx, q)) throw stateError("견적 유효기간이 지났습니다. 재견적을 요청해주세요.", { expired: true });
    if (q.status === "ORDERED") {
      const existing = (await cx.tx.query<{ id: string }>(`select id from orders where quote_id = $1`, [q.id]))[0];
      return { orderId: existing?.id, caseNo: q.case_no, duplicate: true };
    }
    if (!["SENT", "ACCEPTED"].includes(q.status)) throw stateError("발송·수락된 견적만 발주할 수 있습니다.");
    await assertOrderable(cx, q);
    const rfq = await one<{ site_name: string; ship_to: string; status: string }>(cx.tx, `select site_name, ship_to, status from rfqs where id = $1 for update`, [q.rfq_id]);
    const prevOrder = (await cx.tx.query<{ id: string; status: string; version: number }>(`select id, status, version from orders where rfq_id = $1 and status <> 'CANCELLED' for update`, [q.rfq_id]))[0];
    const qlines = await cx.tx.query<{ id: string; rfq_line_id: string; line_no: number; description: string; qty: number; unit_price: number; amount: number }>(`select id, rfq_line_id, line_no, description, qty, unit_price, amount from quote_lines where quote_id = $1 order by line_no`, [q.id]);
    const rlines = await cx.tx.query<RfqLineRow>(`select * from rfq_lines where id = any($1)`, [qlines.map((l) => l.rfq_line_id)]);
    const totals = await one<{ supply_amount: number; vat: number; total: number }>(cx.tx, `select supply_amount, vat, total from quotes where id = $1`, [q.id]);
    let orderId: string;
    if (prevOrder) {
      // 주문 조건 변경(재견적 수락) → 같은 사건번호 주문을 바꾼다. 재단을 시작한 줄이 있으면 거부
      const started = await cx.tx.query(`select id from order_lines where order_id = $1 and (cut_qty > 0 or passed_qty > 0)`, [prevOrder.id]);
      if (started.length) throw stateError("이미 생산을 시작한 주문은 조건을 바꿀 수 없습니다. 담당자에게 문의해주세요.");
      orderId = prevOrder.id;
      // 생산계획·일정 표는 거래처 권한으로 보이지 않는다 → 계획 확인과 정리는 서버가 내부 권한으로 (대상은 이미 확인된 이 주문뿐)
      await elevated(cx.tx, async () => {
        const plans = await cx.tx.query<{ id: string }>(`select distinct p.id from cut_plans p join cut_plan_items i on i.cut_plan_id = p.id join order_lines ol on ol.id = i.order_line_id where ol.order_id = $1 and p.status in ('PLANNED','RELEASED')`, [orderId]);
        if (plans.length) throw stateError("이 주문이 포함된 생산계획이 있습니다. 생산 담당이 계획을 취소한 뒤 변경할 수 있습니다.");
        await cx.tx.query(`delete from production_jobs where order_id = $1`, [orderId]);
        // 취소된 계획·적재에 남은 줄 참조만 정리 (생산 실적이 없는 줄만 바꾸므로 생산 이력 손실 없음 · 변경 내역은 감사기록)
        await cx.tx.query(`delete from cut_plan_items where order_line_id in (select id from order_lines where order_id = $1)`, [orderId]);
        await cx.tx.query(`delete from furnace_load_items where order_line_id in (select id from order_lines where order_id = $1)`, [orderId]);
      });
      await cx.tx.query(`update quotes set status = 'SUPERSEDED', version = version + 1 where id = (select quote_id from orders where id = $1)`, [orderId]);
      await cx.tx.query(`delete from order_lines where order_id = $1`, [orderId]);
      await updateVersioned(cx.tx, "orders", orderId, prevOrder.version, { quote_id: q.id, status: "CONFIRMED", customer_stage: "ORDER_CONFIRMED", promised_date: q.ship_date, kpi_due_date: null, due_change_cause: null, due_prev: null, due_note: "", due_changed_at: null, supply_amount: totals.supply_amount, vat: totals.vat, total: totals.total, po_no: a.poNo || undefined });
      await cx.tx.query(`update orders set amend_count = amend_count + 1 where id = $1`, [orderId]);
    } else {
      orderId = newId("ord");
      await insertRow(cx.tx, "orders", {
        id: orderId,
        company_id: cx.actor.companyId,
        case_no: q.case_no,
        quote_id: q.id,
        rfq_id: q.rfq_id,
        customer_id: q.customer_id,
        po_no: a.poNo,
        status: "CONFIRMED",
        customer_stage: "ORDER_CONFIRMED",
        promised_date: q.ship_date,
        site_name: a.siteName ?? rfq.site_name,
        ship_to: a.shipTo ?? rfq.ship_to,
        supply_amount: totals.supply_amount,
        vat: totals.vat,
        total: totals.total,
        note: a.note,
        confirmed_at: cx.now,
        confirmed_by: cx.actor.memberId,
        data_class: cx.dataClass,
        created_at: cx.now,
        updated_at: cx.now,
      });
    }
    for (const ql of qlines) {
      const rl = rlines.find((x) => x.id === ql.rfq_line_id)!;
      await insertRow(cx.tx, "order_lines", {
        id: newId("orl"),
        company_id: cx.actor.companyId,
        order_id: orderId,
        customer_id: q.customer_id,
        quote_line_id: ql.id,
        rfq_line_id: rl.id,
        line_no: ql.line_no,
        description: ql.description,
        spec: lineSpecOf(rl, `L${ql.line_no}`),
        qty: ql.qty,
        unit_price: ql.unit_price,
        amount: ql.amount,
      });
    }
    await cx.tx.query(`update quotes set status = 'ORDERED', decided_at = coalesce(decided_at, $2), decided_by = coalesce(decided_by, $3), version = version + 1, updated_at = now() where id = $1`, [q.id, cx.now.toISOString(), cx.actor.memberId]);
    await cx.tx.query(`update rfqs set status = 'CONVERTED', version = version + 1, updated_at = now() where id = $1`, [q.rfq_id]);
    await cx.audit("order", orderId, prevOrder ? { amendedFrom: prevOrder.id } : null, { quoteId: q.id, supply: totals.supply_amount, poNo: a.poNo }, q.case_no);
    await cx.emit({ type: prevOrder ? "ORDER_AMENDED" : "ORDER_CONFIRMED", entityType: "order", entityId: orderId, caseNo: q.case_no, customerId: q.customer_id, payload: { quoteId: q.id, supply: totals.supply_amount, promisedDate: q.ship_date } });
    // 새 주문이 원판·설비를 나눠 쓰기 시작하면 다른 주문의 출하 예정일이 바뀔 수 있다 → 바로 다시 계산하고 담당자에게 알린다 (거래처에는 돌려주지 않는다)
    const again = () => rescheduleAll(cx, `${prevOrder ? "주문 변경" : "새 주문 확정"} ${q.case_no}`, orderId);
    const s = cx.actor.role === "customer" ? await elevated(cx.tx, again) : await again();
    return { orderId, caseNo: q.case_no, duplicate: false, ...(cx.actor.role === "customer" ? {} : { moved: s.impacts.filter((x) => x.caseNo !== q.case_no).length, late: s.late }) };
});

/** 과거 주문을 그대로 다시 요청 (간편 재주문) — 사양 복사 후 새 견적 요청 */
export const reorder = command({
  name: "order.reorder",
  roles: ["customer", "office", "ceo"],
  args: v.obj({ orderId: v.id("ord_"), clientKey: v.str({ min: 8, max: 80, pattern: /^[A-Za-z0-9_\-]+$/ }), requestedDate: v.opt(v.date("희망 출하일")), qtyScale: v.dflt(v.arr(v.obj({ lineNo: v.int({ min: 1 }), qty: v.int({ min: 0, max: 20000 }) }), { max: 60 }), []), siteName: v.opt(v.str({ max: 120 })) }),
}).run(async (cx, a) => {
    const o = await one<{ id: string; customer_id: string; case_no: string; site_name: string; ship_to: string }>(cx.tx, `select id, customer_id, case_no, site_name, ship_to from orders where id = $1`, [a.orderId], "주문");
    const lines = await cx.tx.query<{ line_no: number; note: string; spec: LineArgs & { key: string } }>(`select ol.line_no, ol.spec, rl.note from order_lines ol join rfq_lines rl on rl.id = ol.rfq_line_id where ol.order_id = $1 order by ol.line_no`, [a.orderId]);
    const picked = lines
      .map((l) => {
        const ch = (a.qtyScale as { lineNo: number; qty: number }[]).find((x) => x.lineNo === l.line_no);
        const qty = ch ? ch.qty : l.spec.qty;
        return { ...l.spec, qty, note: [`재주문(${o.case_no} ${l.line_no}번)`, l.note.replace(/^재주문\([^)]*\)(?: · )?/, "")].filter(Boolean).join(" · ").slice(0, 300) };
      })
      .filter((l) => l.qty > 0);
    if (!picked.length) throw stateError("재주문할 수량을 1장 이상 입력해주세요.");
    return submitRfq.run(cx, {
      customerId: o.customer_id,
      channel: cx.actor.role === "customer" ? "PORTAL" : "PHONE",
      siteName: a.siteName ?? o.site_name,
      shipTo: o.ship_to,
      requestedDate: a.requestedDate,
      targetPrice: undefined,
      includeDelivery: true,
      note: `${o.case_no} 재주문`,
      clientKey: a.clientKey,
      fileIds: [],
      sourceOrderId: o.id,
      sourceRfqId: undefined,
      lines: picked.map((l) => ({ label: l.label ?? "", kind: l.kind, plies: l.plies, interlayer: l.interlayer, widthMm: l.widthMm, heightMm: l.heightMm, qty: l.qty, edge: l.edge, holes: l.holes ?? [], notches: l.notches ?? 0, cutouts: l.cutouts ?? 0, rotationAllowed: l.rotationAllowed, note: l.note ?? "" })),
    });
});
