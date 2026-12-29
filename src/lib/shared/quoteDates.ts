/**
 * 견적 날짜 판정 (서버·화면 공통 · 날짜는 한국 날짜 문자열 YYYY-MM-DD 비교)
 * - 유효기간이 지났으면 만료 (기존 규칙)
 * - 출하 가능일이 이미 지났으면, 그 견적으로는 발주할 수 없다: 지난 날짜를 약속 출하일로 저장하면
 *   주문이 생기는 순간부터 지연이고 거래처에 지킬 수 없는 날짜를 약속하게 된다 → 새 출하일로 다시 견적 (변경 요청)
 */
export function shipDatePassed(shipDate: string | null | undefined, today: string): boolean {
  return !!shipDate && shipDate < today;
}

export const STALE_DRAFT_MESSAGE = "계산된 출하 가능일이 이미 지났습니다. '다시 계산'으로 지금 일정의 출하일을 계산한 뒤 승인·발송하세요.";

export const SHIP_PASSED_MESSAGE = "견적의 출하 가능일이 이미 지났습니다. 지금 생산 일정으로 새 출하일을 받아야 발주할 수 있습니다. '새 출하일 요청'(변경 요청)을 눌러주세요.";

/** 한국 날짜 문자열 사이 일수 (to − from) — 유효기간 남은 날 표시용 (서버의 오늘 날짜를 넘겨 받는다 · 기기 시계 사용 안 함) */
export function daysBetween(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10));
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

/** 유효기간 남은 날 표시 — 0일이면 '오늘까지', 지났으면 null (만료는 따로 표시) */
export function validLeftLabel(validUntil: string | null | undefined, today: string): { days: number; label: string; urgent: boolean } | null {
  if (!validUntil) return null;
  const d = daysBetween(today, validUntil);
  if (d < 0) return null;
  return { days: d, label: d === 0 ? "오늘까지" : `D-${d}`, urgent: d <= 3 };
}

/**
 * 거래처 화면의 출하 예정일 안내 — 지난 날짜를 '출하 예정일'로 계속 보여 주지 않는다.
 * 내부의 '지금 기준 예상'은 담당자가 확인하기 전 값이라 거래처에 보내지 않고, 확인 중이라고만 알린다.
 */
export function shipOutlook(o: { status: string; customer_stage: string; promised_date: string | null; planned_ship_date: string | null }, today: string): { kind: "CANCELLED" | "DONE" | "PAST" | "LATER" | "OK"; date: string | null } {
  const date = o.planned_ship_date ?? o.promised_date;
  if (o.status === "CANCELLED") return { kind: "CANCELLED", date: null };
  if (["SHIPPED", "CLOSED"].includes(o.status) || o.customer_stage === "DELIVERED") return { kind: "DONE", date };
  if (date && date < today) return { kind: "PAST", date };
  if (o.planned_ship_date && o.promised_date && o.planned_ship_date > o.promised_date) return { kind: "LATER", date };
  return { kind: "OK", date };
}
