/**
 * 출력 문서 자료 — 견적서 · 거래명세서(출고증) · 작업지시서(재단도)
 *
 * - 거래처용(portal.doc*)은 거래처 DB 역할(열 제한 + 행 보안)로 읽는다: 자기 거래처의 발송된 견적·출발한 출하만.
 * - 회사 정보(사업자번호·주소·계좌)는 거래처 역할이 읽을 수 없으므로 서버가 내부 권한으로 '문서에 찍는 항목만' 골라 넣는다.
 * - 원가·마진·추천가·내부 메모·우선순위는 어느 문서에도 넣지 않는다. 생산 담당에게는 판매 금액도 보내지 않는다(출고증).
 * - 효력이 없거나 아직 보내지 않은 문서는 stamp로 표시한다 (출력물만 보고 유효한 견적으로 오해하지 않게).
 */
import { plainGlass, pliesName } from "@/lib/shared/glassName";
import { v } from "@/lib/shared/v";
import { AppError } from "@/lib/shared/errors";
import { missingCompanyInfo, pickCompanyInfo, type CompanyInfo } from "@/lib/shared/companyInfo";
import { shipDatePassed } from "@/lib/shared/quoteDates";
import type { LineSpec } from "@/lib/engine/types";
import { elevated } from "../context";
import { query, type Qx } from "../kernel";
import { activeConfig, glassNames } from "../domain/common";
import { priceOk } from "./redact";

export interface DocSupplier {
  name: string;
  bizNo: string;
  info: CompanyInfo;
  /** 내부 화면에만: 문서에 필요한데 비어 있는 항목 */
  missing: string[];
}
export interface DocStamp {
  tone: "bad" | "warn" | "ok" | "info";
  text: string;
}

async function supplier(qx: Qx): Promise<DocSupplier> {
  const c = (await elevated(qx.tx, () => qx.tx.query<{ name: string; biz_no: string; info: unknown }>(`select name, biz_no, info from companies where id = $1`, [qx.actor.companyId])))[0];
  const info = pickCompanyInfo(c?.info);
  return { name: c?.name ?? "", bizNo: c?.biz_no ?? "", info, missing: qx.actor.role === "customer" ? [] : missingCompanyInfo(c?.biz_no ?? "", info) };
}

// ─────────────── 견적서 ───────────────

function quoteStamp(q: { status: string; valid_until: string; ship_date: string }, today: string): DocStamp | null {
  switch (q.status) {
    case "DRAFT":
    case "APPROVED":
      return { tone: "bad", text: "발송 전 초안 — 거래처에 전달하지 마세요" };
    case "ORDERED":
      return { tone: "ok", text: "발주 확정된 견적" };
    case "CHANGE_REQUESTED":
      return { tone: "warn", text: "변경 요청 중 — 새 견적으로 대체 예정" };
    case "REJECTED":
      return { tone: "bad", text: "거절된 견적 — 효력 없음" };
    case "SUPERSEDED":
    case "VOID":
      return { tone: "bad", text: "이전 차수 — 효력 없음" };
    case "EXPIRED":
      return { tone: "bad", text: "유효기간 만료 — 효력 없음" };
  }
  if (q.valid_until < today) return { tone: "bad", text: "유효기간 만료 — 효력 없음" };
  if (shipDatePassed(q.ship_date, today)) return { tone: "warn", text: "출하 가능일 지남 — 새 견적이 필요합니다" };
  return null;
}

async function quoteDoc(qx: Qx, quoteId: string) {
  const q = (
    await qx.tx.query<{ id: string; rfq_id: string; case_no: string; status: string; revision: number; supply_amount: number; vat: number; total: number; valid_until: string; ship_date: string; terms: string; customer_note: string; sent_at: Date | string | null; created_at: Date | string; data_class: string; site_name: string; ship_to: string; include_delivery: boolean; customer_name: string; customer_biz_no: string; customer_phone: string; customer_address: string }>(
      `select q.id, q.rfq_id, q.case_no, q.status, q.revision, q.supply_amount, q.vat, q.total, q.valid_until, q.ship_date, q.terms, q.customer_note, q.sent_at, q.created_at, q.data_class,
              r.site_name, r.ship_to, r.include_delivery, c.name as customer_name, c.biz_no as customer_biz_no, c.phone as customer_phone, c.address as customer_address
         from quotes q join rfqs r on r.id = q.rfq_id join customers c on c.id = q.customer_id where q.id = $1`,
      [quoteId],
    )
  )[0];
  if (!q) throw new AppError("NOT_FOUND", "견적을 찾을 수 없습니다.");
  if (q.supply_amount <= 0) throw new AppError("STATE", "금액이 없는 견적(제조 불가·계산 전)은 견적서로 출력할 수 없습니다.");
  const names = await glassNames(qx.tx);
  const lines = await qx.tx.query<{ description: string; plies: { materialId: string }[] }>(
    `select ql.line_no, ql.description, ql.qty, ql.area_m2, ql.unit_price, ql.amount, rl.label, rl.kind, rl.plies, rl.interlayer, rl.width_mm, rl.height_mm, rl.edge, jsonb_array_length(rl.holes) as holes, rl.notches, rl.cutouts
       from quote_lines ql join rfq_lines rl on rl.id = ql.rfq_line_id where ql.quote_id = $1 order by ql.line_no`,
    [quoteId],
  );
  return { quote: q, lines: lines.map((l) => ({ ...l, description: plainGlass(l.description, names), glass: pliesName(l.plies, names) })), supplier: await supplier(qx), stamp: quoteStamp(q, qx.today), today: qx.today };
}

export const docQuote = query({ name: "doc.quote", roles: ["ceo", "office"], args: v.obj({ quoteId: v.id("quo_") }) }).run((qx, a) => quoteDoc(qx, a.quoteId));
export const portalDocQuote = query({ name: "portal.docQuote", roles: ["customer"], args: v.obj({ quoteId: v.id("quo_") }) }).run((qx, a) => quoteDoc(qx, a.quoteId));

// ─────────────── 거래명세서 · 출고증 ───────────────

async function statementDoc(qx: Qx, shipmentId: string) {
  const role = qx.actor.role;
  const withPrice = role === "customer" || priceOk(role);
  const s = (
    await qx.tx.query<{ id: string; order_id: string; shipment_no: string; status: string; planned_date: string | null; dispatched_at: Date | string | null; delivered_at: Date | string | null; vehicle: string; driver: string; received_by: string; lines: { orderLineId: string; qty: number }[]; data_class: string; case_no: string; po_no: string; site_name: string; ship_to: string; customer_name: string; customer_biz_no: string; customer_phone: string; customer_address: string }>(
      `select s.id, s.order_id, s.shipment_no, s.status, s.planned_date, s.dispatched_at, s.delivered_at, s.vehicle, s.driver, s.received_by, s.lines, s.data_class, o.case_no, o.po_no, o.site_name, o.ship_to,
              c.name as customer_name, c.biz_no as customer_biz_no, c.phone as customer_phone, c.address as customer_address
         from shipments s join orders o on o.id = s.order_id join customers c on c.id = s.customer_id where s.id = $1`,
      [shipmentId],
    )
  )[0];
  if (!s) throw new AppError("NOT_FOUND", "출하를 찾을 수 없습니다.");
  // 거래명세서는 실제로 나간 물건의 문서 — 거래처에는 출발한 뒤에만 보여준다
  if (role === "customer" && !["DISPATCHED", "DELIVERED"].includes(s.status)) throw new AppError("STATE", "출하가 출발하면 거래명세서를 볼 수 있습니다.");
  const all = await qx.tx.query<{ id: string; line_no: number; description: string; qty: number; unit_price: number }>(`select id, line_no, description, qty, unit_price from order_lines where order_id = $1 order by line_no`, [s.order_id]);
  const names = await glassNames(qx.tx);
  const lines = all.flatMap((l) => {
    const qty = s.lines.filter((x) => x.orderLineId === l.id).reduce((t, x) => t + x.qty, 0);
    if (!qty) return [];
    return [{ line_no: l.line_no, description: plainGlass(l.description, names), order_qty: l.qty, qty, ...(withPrice ? { unit_price: l.unit_price, amount: l.unit_price * qty } : {}) }];
  });
  const supply = withPrice ? lines.reduce((t, l) => t + (l.amount ?? 0), 0) : null;
  const invoice = withPrice ? (await qx.tx.query<{ invoice_no: string; issued_on: string; due_on: string; supply_amount: number; total: number }>(`select invoice_no, issued_on, due_on, supply_amount, total from invoices where shipment_id = $1 and status <> 'VOID'`, [shipmentId]))[0] ?? null : null;
  const { lines: _raw, ...ship } = s;
  void _raw;
  const stamp: DocStamp | null =
    s.status === "CANCELLED" ? { tone: "bad", text: "취소된 출하 — 효력 없음" } : s.status === "PLANNED" ? { tone: "warn", text: "출발 전 (출하 예정) — 수량이 바뀔 수 있습니다" } : s.status === "DELIVERED" ? { tone: "ok", text: "인수 완료" } : null;
  // 부가세 계산은 청구서 발행(invoice.issue)과 같은 식 — 같은 출하의 거래명세서와 청구서 금액이 달라지지 않게
  const vat = supply === null ? null : Math.round(supply * 0.1);
  return { shipment: ship, lines, withPrice, supply, vat, total: supply === null ? null : supply + vat!, invoice, supplier: await supplier(qx), stamp, today: qx.today };
}

export const docStatement = query({ name: "doc.statement", roles: ["ceo", "office", "production"], args: v.obj({ shipmentId: v.id("shp_") }) }).run((qx, a) => statementDoc(qx, a.shipmentId));
export const portalDocStatement = query({ name: "portal.docStatement", roles: ["customer"], args: v.obj({ shipmentId: v.id("shp_") }) }).run((qx, a) => statementDoc(qx, a.shipmentId));

// ─────────────── 작업지시서 (재단도 · 조각표 · 강화로 적재) ───────────────

export const docWorksheet = query({ name: "doc.worksheet", roles: ["ceo", "office", "production"], args: v.obj({ planId: v.id("cpl_") }) }).run(async (qx, a) => {
  const tx = qx.tx;
  const p = (
    await tx.query<{ id: string; plan_no: string; material_id: string; status: string; layout: { kind: string; stockId: string; w: number; h: number; trim?: number; shortage?: boolean; placements: { ref: string; x: number; y: number; w: number; h: number; rotated?: boolean }[]; reusable?: { x: number; y: number; w: number; h: number }[] }[]; metrics: { pieces: number; newSheets: number; remnantsUsed: number; shortageSheets: number; sheetsBySku: Record<string, number> }; planned_date: string | null; data_class: string; released_at: Date | string | null; cut_at: Date | string | null; created_at: Date | string; version: number }>(
      `select id, plan_no, material_id, status, layout, metrics, planned_date, data_class, released_at, cut_at, created_at, version from cut_plans where id = $1`,
      [a.planId],
    )
  )[0];
  if (!p) throw new AppError("NOT_FOUND", "생산계획을 찾을 수 없습니다.");
  const items = await tx.query<{ order_line_id: string; pieces: number; line_no: number; description: string; spec: LineSpec; order_id: string; case_no: string; site_name: string; customer_name: string; promised_date: string | null; note: string }>(
    `select i.order_line_id, i.pieces, ol.line_no, ol.description, ol.spec, o.id as order_id, o.case_no, o.site_name, o.promised_date, c.name as customer_name, rl.note
       from cut_plan_items i join order_lines ol on ol.id = i.order_line_id join rfq_lines rl on rl.id = ol.rfq_line_id join orders o on o.id = ol.order_id join customers c on c.id = o.customer_id where i.cut_plan_id = $1 order by o.promised_date nulls last, o.case_no, ol.line_no`,
    [a.planId],
  );
  const loads = await tx.query(`select load_no, process, thickness_mm, coated, status, planned_date, layout, cycle_sec from furnace_loads where cut_plan_id = $1 and status <> 'CANCELLED' order by load_no`, [a.planId]);
  const remIds = p.layout.filter((s) => s.kind === "REMNANT").map((s) => s.stockId);
  const remnants = remIds.length ? await tx.query<{ id: string; location: string }>(`select id, location from remnants where id = any($1)`, [remIds]) : [];
  const cfg = await activeConfig(tx);
  // cut_plan_items.pieces는 '완제품 장수'다. 접합은 한 장에 여러 판을 자르므로 실제 재단 조각 수는 배치도에서 센다 (종이에 완제품 수를 조각으로 적으면 덜 자르게 된다)
  const cutPieces = new Map<string, number>();
  for (const s of p.layout) for (const x of s.placements) cutPieces.set(x.ref, (cutPieces.get(x.ref) ?? 0) + 1);
  const stamp: DocStamp | null =
    p.status === "CANCELLED" ? { tone: "bad", text: "취소된 계획 — 작업 금지" } : p.status === "PLANNED" ? { tone: "warn", text: "작업 지시 전 — 확정되지 않은 계획" } : p.status === "CUT" ? { tone: "ok", text: "재단 완료된 계획" } : null;
  return {
    plan: p,
    items: items.map(({ spec, pieces, ...it }) => ({ ...it, units: pieces, cutPieces: cutPieces.get(it.order_line_id) ?? 0, widthMm: spec.widthMm, heightMm: spec.heightMm, kind: spec.kind, edge: spec.edge, holes: spec.holes.length, notches: spec.notches, cutouts: spec.cutouts, processes: [...new Set(spec.plies.filter((x) => x.materialId === p.material_id).map((x) => x.process))] })),
    loads,
    remnants: Object.fromEntries(remnants.map((r) => [r.id, r.location])),
    conditions: { version: cfg.version, status: cfg.status, kerfMm: cfg.cutting.kerfMm, trimMm: cfg.cutting.trimMm, allowanceMm: cfg.cutting.cutAllowanceMm, bedWidthMm: cfg.furnace.bedWidthMm, bedLengthMm: cfg.furnace.bedLengthMm },
    supplierName: (await supplier(qx)).name,
    stamp,
    today: qx.today,
  };
});
