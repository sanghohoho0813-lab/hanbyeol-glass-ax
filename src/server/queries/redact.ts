/**
 * 역할별 응답에서 금액·원가 정보 제거 (서버 단계 — DB 권한 다음의 두 번째 차단)
 *
 * 역할별 범위
 * - 대표(ceo): 판매가 + 원가·마진·원재료 단가 전부
 * - 사무실(영업, office): 판매가·추천가·하한가·마진 '등급'까지 — 원가·마진율·원재료 단가 없음
 * - 생산(production): 판매가도 없음 (수량·공정·일정만)
 *
 * DB 단계: 영업·생산(hb_staff)은 원가 표(원가 설정·정산·보정·실증·기준값)와 원가 열(원판·LOT 단가, 견적 원가 상세, 재작업 비용,
 * 계획 원가 지표, 업무 이벤트 상세)을 읽을 수 없다. 이 파일은 서버가 범위 제한 내부 권한으로 읽은 것을 역할별로 줄여 보낸다.
 */
import type { KpiValue } from "@/lib/engine/kpi";
import type { Role } from "@/lib/shared/roles";
import { elevated } from "../context";
import type { Qx } from "../kernel";

/** 원가(원가·마진율·원재료 단가)를 볼 수 있는 역할 */
export const costOk = (role: string) => role === "ceo";
/** 판매가를 볼 수 있는 내부 역할 */
export const priceOk = (role: string) => role === "ceo" || role === "office";

/** SQL: 판매가 → 마진 등급 (원가 없이 추천가·하한가로) */
export function marginGradeSql(priceExpr: string, qc: string): string {
  return `case when ${qc}.recommended_price is null or ${priceExpr} is null then null when ${priceExpr} >= ${qc}.recommended_price then 'GOAL' when ${priceExpr} >= ${qc}.floor_price then 'ABOVE_FLOOR' else 'BELOW_FLOOR' end`;
}

const PRODUCTION_PAYLOAD_KEYS = new Set([
  "reason", "planNo", "shipmentNo", "status", "stage", "from", "to", "impacts", "verdict", "sheets", "baselineSheets", "remnantsUsed", "loads",
  "actualSheets", "plannedSheets", "extraSheets", "remnantsCreated", "decision", "qty", "failed", "rfqId", "orderId", "orders", "shortage", "due", "ship",
  "utilization", "baselineUtilization", "materialId", "promisedDate", "lines", "orderStatus", "missing", "defects", "loadNo",
]);
/** 영업에게서 빼는 원가 키 (판매가 키 supply·total·amount·recommended·floor는 남김) */
const COST_KEY = /cost|margin|variance|saving|unitCost|^est$|^actual$|sheetCost|basis/i;

export function redactPayload(role: string, payload: unknown): unknown {
  if (costOk(role) || !payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const entries = Object.entries(payload as Record<string, unknown>);
  if (role === "office") return Object.fromEntries(entries.filter(([k]) => !COST_KEY.test(k)));
  return Object.fromEntries(entries.filter(([k]) => PRODUCTION_PAYLOAD_KEYS.has(k)));
}

export function redactEvents<T extends { payload?: unknown }>(role: string, events: T[]): T[] {
  if (costOk(role)) return events;
  return events.map((e) => ({ ...e, payload: redactPayload(role, e.payload) }));
}

/**
 * 사건번호의 업무 이벤트 (처리 이력) — 상세(payload)는 영업·생산 DB 역할이 읽을 수 없으므로 서버가 읽고 역할별로 줄인다
 */
export async function caseEvents(qx: Qx, caseNo: string, opts: { orderId?: string } = {}) {
  const rows = await elevated(qx.tx, () =>
    qx.tx.query<{ seq: number; type: string; entity_type: string; actor_role: string; payload: unknown; created_at: string; actor_name: string | null }>(
      `select de.seq, de.type, de.entity_type, de.actor_role, de.payload, de.created_at, m.name as actor_name from domain_events de left join members m on m.id = de.actor_member_id
        where de.company_id = $3 and (de.case_no = $1 or ($2::text is not null and de.entity_id = $2)) order by de.seq`,
      [caseNo, opts.orderId ?? null, qx.actor.companyId],
    ),
  );
  return redactEvents(qx.actor.role, rows);
}

const MONEY = /-?[\d,]+(?:\.\d+)?\s*원|마진\s*-?[\d.]+\s*%|\(\s*-?[\d.]+%\s*\)/g;
export const PRICE_PROOF_TYPES = ["QUOTE_DECISION", "COST_VARIANCE"] as const;
const PRICE_TYPES = new Set<string>(PRICE_PROOF_TYPES);
const KPI_MONEY = /cost|price|supply|margin|revenue|amount/i;

/** Proof Event: 대표 외에는 금액 중심 증거(견적 판단·원가 정산)를 빼고 문장의 금액을 가린다 */
export function redactProofs<T extends { event_type: string; decision?: string; why?: string; result?: string | null; trigger?: string; kpi?: unknown }>(role: string, proofs: T[]): T[] {
  if (costOk(role)) return proofs;
  return proofs
    .filter((p) => !PRICE_TYPES.has(p.event_type))
    .map((p) => ({
      ...p,
      decision: p.decision?.replace(MONEY, "(금액 비공개)"),
      why: p.why?.replace(MONEY, "(금액 비공개)"),
      result: p.result ? p.result.replace(MONEY, "(금액 비공개)") : p.result,
      trigger: p.trigger?.replace(MONEY, "(금액 비공개)"),
      kpi: p.kpi && typeof p.kpi === "object" ? Object.fromEntries(Object.entries(p.kpi as Record<string, unknown>).filter(([k]) => !KPI_MONEY.test(k))) : p.kpi,
      // 요청 번호(멱등키)는 대표 화면에만 — 다른 사람의 요청 번호를 재전송 키로 쓰지 못하게
      ...("command_id" in p ? { command_id: null } : {}),
    }));
}

/** KPI: 원판 사용원가(KPI-1)는 원가 지표 → 대표 외에는 값·기준값·내역을 보내지 않는다 (표본 수·제외 건수는 보냄) */
export function redactKpis(role: Role | string, kpis: KpiValue[]): (KpiValue & { restricted?: boolean; baselineRecorded?: boolean })[] {
  if (costOk(role)) return kpis;
  return kpis.map((k) => (k.key === "KPI1_SHEET_COST_PER_M2" ? { ...k, value: null, delta: null, baseline: null, baselineRecorded: !!k.baseline, breakdown: [], restricted: true } : k));
}
