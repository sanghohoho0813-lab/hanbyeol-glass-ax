/**
 * 생산 담당 응답에서 판매가·원가·마진 제거 (서버 단계)
 * - 업무 이벤트 상세(payload): 허용한 키만 남긴다 (새 키가 생겨도 기본은 숨김)
 * - Proof Event 문장: 금액 표기를 가리고, 금액 중심 증거(견적 판단·원가 정산)는 보내지 않는다
 * 원천 표 자체는 DB 행 보안으로 막혀 있다 (quote_costings·invoices·payments·cost_params).
 */
const PRODUCTION_PAYLOAD_KEYS = new Set([
  "reason", "planNo", "shipmentNo", "status", "stage", "from", "to", "impacts", "verdict", "sheets", "baselineSheets", "remnantsUsed", "loads",
  "actualSheets", "plannedSheets", "extraSheets", "remnantsCreated", "decision", "qty", "failed", "rfqId", "orderId", "orders", "shortage",
  "utilization", "baselineUtilization", "materialId", "promisedDate", "lines", "orderStatus", "missing", "defects", "loadNo",
]);

export function redactPayload(role: string, payload: unknown): unknown {
  if (role !== "production" || !payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  return Object.fromEntries(Object.entries(payload as Record<string, unknown>).filter(([k]) => PRODUCTION_PAYLOAD_KEYS.has(k)));
}

export function redactEvents<T extends { payload?: unknown }>(role: string, events: T[]): T[] {
  if (role !== "production") return events;
  return events.map((e) => ({ ...e, payload: redactPayload(role, e.payload) }));
}

const MONEY = /-?[\d,]+(?:\.\d+)?\s*원|마진\s*-?[\d.]+\s*%|\(\s*-?[\d.]+%\s*\)/g;
const PRICE_TYPES = new Set(["QUOTE_DECISION", "COST_VARIANCE"]);
const KPI_MONEY = /cost|price|supply|margin|revenue|amount/i;

export function redactProofs<T extends { event_type: string; decision?: string; why?: string; result?: string | null; trigger?: string; kpi?: unknown }>(role: string, proofs: T[]): T[] {
  if (role !== "production") return proofs;
  return proofs
    .filter((p) => !PRICE_TYPES.has(p.event_type))
    .map((p) => ({
      ...p,
      decision: p.decision?.replace(MONEY, "(금액 비공개)"),
      why: p.why?.replace(MONEY, "(금액 비공개)"),
      result: p.result ? p.result.replace(MONEY, "(금액 비공개)") : p.result,
      trigger: p.trigger?.replace(MONEY, "(금액 비공개)"),
      kpi: p.kpi && typeof p.kpi === "object" ? Object.fromEntries(Object.entries(p.kpi as Record<string, unknown>).filter(([k]) => !KPI_MONEY.test(k))) : p.kpi,
    }));
}
