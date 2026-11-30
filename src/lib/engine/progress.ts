/**
 * 주문 진행 단계 — 내부 상세 상태 ↔ 거래처가 보는 단계를 **한 함수**로 매핑 (SSOT)
 * 내부: 주문 상태 + 줄별 수량(재단·강화·접합·검사 합격/불합격·출하·인수) + 생산계획 유무
 * 거래처: 접수 → 견적 → 발주 확정 → 생산 준비 → 생산 중 → 품질 검사 → 출하 준비 → 출하 → 인수 완료
 */
export type OrderStatus = "CONFIRMED" | "SCHEDULED" | "IN_PRODUCTION" | "READY_TO_SHIP" | "PARTIALLY_SHIPPED" | "SHIPPED" | "CLOSED" | "ON_HOLD" | "CANCELLED";
export type CustomerStage = "ORDER_CONFIRMED" | "PREPARING" | "IN_PRODUCTION" | "INSPECTION" | "READY_TO_SHIP" | "SHIPPED" | "DELIVERED" | "ON_HOLD" | "CANCELLED";

export const CUSTOMER_STEPS: { stage: CustomerStage | "REQUEST" | "QUOTE"; label: string }[] = [
  { stage: "REQUEST", label: "견적 요청" },
  { stage: "QUOTE", label: "견적 확인" },
  { stage: "ORDER_CONFIRMED", label: "발주 확정" },
  { stage: "PREPARING", label: "생산 준비" },
  { stage: "IN_PRODUCTION", label: "생산 중" },
  { stage: "INSPECTION", label: "품질 검사" },
  { stage: "READY_TO_SHIP", label: "출하 준비" },
  { stage: "SHIPPED", label: "출하" },
  { stage: "DELIVERED", label: "인수 완료" },
];

export const CUSTOMER_STAGE_LABEL: Record<CustomerStage, string> = {
  ORDER_CONFIRMED: "발주 확정",
  PREPARING: "생산 준비",
  IN_PRODUCTION: "생산 중",
  INSPECTION: "품질 검사",
  READY_TO_SHIP: "출하 준비",
  SHIPPED: "출하",
  DELIVERED: "인수 완료",
  ON_HOLD: "일시 보류",
  CANCELLED: "주문 취소",
};

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  CONFIRMED: "발주 확정",
  SCHEDULED: "생산계획 수립",
  IN_PRODUCTION: "생산 중",
  READY_TO_SHIP: "출하 대기",
  PARTIALLY_SHIPPED: "부분 출하",
  SHIPPED: "출하 완료",
  CLOSED: "종료(원가 정산)",
  ON_HOLD: "보류",
  CANCELLED: "취소",
};

export interface LineProgress {
  qty: number;
  needsTemper: boolean;
  needsLaminate: boolean;
  cut: number;
  tempered: number;
  laminated: number;
  passed: number;
  failed: number;
  shipped: number;
  delivered: number;
  /** 재질별 재단 필요 수량 (lineQty 계산 결과 · 없으면 예전 방식) */
  needCutBy?: Record<string, number>;
}

export interface ProgressInput {
  status: OrderStatus;
  planned: boolean;
  lines: LineProgress[];
  openRework: number;
}

/** 검사 받을 수 있는 수량 = 마지막 필수 공정까지 끝난 수량 */
export function readyForInspection(l: LineProgress): number {
  return l.needsLaminate ? l.laminated : l.needsTemper ? l.tempered : l.cut;
}

/** 아직 재단해야 할 수량 (제품 단위) — 재질별 계산(lineQty)이 있으면 그중 최대, 없으면 주문수량 + 불량 − 재단 */
export function needCut(l: LineProgress, materialId?: string): number {
  if (l.needCutBy && Object.keys(l.needCutBy).length) return materialId !== undefined ? (l.needCutBy[materialId] ?? 0) : Math.max(0, ...Object.values(l.needCutBy));
  return Math.max(0, l.qty + l.failed - l.cut);
}

/** 수량으로 다시 계산한 내부 주문 상태 (보류·취소는 유지) */
export function deriveOrderStatus(p: ProgressInput): OrderStatus {
  if (p.status === "CANCELLED" || p.status === "ON_HOLD" || p.status === "CLOSED") return p.status;
  const total = p.lines.reduce((s, l) => s + l.qty, 0);
  const shipped = p.lines.reduce((s, l) => s + l.shipped, 0);
  const passed = p.lines.reduce((s, l) => s + Math.min(l.qty, l.passed), 0);
  const started = p.lines.some((l) => l.cut > 0 || l.tempered > 0 || l.passed > 0 || l.failed > 0);
  if (total > 0 && shipped >= total) return "SHIPPED";
  if (shipped > 0) return "PARTIALLY_SHIPPED";
  if (total > 0 && passed >= total) return "READY_TO_SHIP";
  if (started) return "IN_PRODUCTION";
  if (p.planned) return "SCHEDULED";
  return "CONFIRMED";
}

export function customerStage(p: ProgressInput): { stage: CustomerStage; note: string } {
  if (p.status === "CANCELLED") return { stage: "CANCELLED", note: "" };
  if (p.status === "ON_HOLD") return { stage: "ON_HOLD", note: "담당자가 확인 중입니다" };
  const total = p.lines.reduce((s, l) => s + l.qty, 0);
  const sum = (f: (l: LineProgress) => number) => p.lines.reduce((s, l) => s + f(l), 0);
  const delivered = sum((l) => l.delivered);
  const shipped = sum((l) => l.shipped);
  const passed = sum((l) => Math.min(l.qty, l.passed));
  const ready = sum((l) => Math.min(l.qty, readyForInspection(l)));
  const cut = sum((l) => l.cut);
  const rework = p.openRework > 0 ? `일부 ${p.openRework}장 재제작 중` : "";
  if (total > 0 && delivered >= total) return { stage: "DELIVERED", note: "" };
  if (shipped > 0) return { stage: "SHIPPED", note: shipped < total ? `${shipped}/${total}장 출하${rework ? ` · ${rework}` : ""}` : "" };
  if (total > 0 && passed >= total) return { stage: "READY_TO_SHIP", note: "" };
  if (passed > 0 || (total > 0 && ready >= total)) return { stage: "INSPECTION", note: [passed ? `${passed}/${total}장 합격` : "", rework].filter(Boolean).join(" · ") };
  if (cut > 0) return { stage: "IN_PRODUCTION", note: rework };
  if (p.planned) return { stage: "PREPARING", note: "" };
  return { stage: "ORDER_CONFIRMED", note: "" };
}

export function stepIndex(stage: CustomerStage): number {
  const i = CUSTOMER_STEPS.findIndex((s) => s.stage === stage);
  return i < 0 ? -1 : i;
}
