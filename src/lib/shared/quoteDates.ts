/**
 * 견적 날짜 판정 (서버·화면 공통 · 날짜는 한국 날짜 문자열 YYYY-MM-DD 비교)
 * - 유효기간이 지났으면 만료 (기존 규칙)
 * - 출하 가능일이 이미 지났으면, 그 견적으로는 발주할 수 없다: 지난 날짜를 약속 출하일로 저장하면
 *   주문이 생기는 순간부터 지연이고 거래처에 지킬 수 없는 날짜를 약속하게 된다 → 새 출하일로 다시 견적 (변경 요청)
 */
export function shipDatePassed(shipDate: string | null | undefined, today: string): boolean {
  return !!shipDate && shipDate < today;
}

export const SHIP_PASSED_MESSAGE = "견적의 출하 가능일이 이미 지났습니다. 지금 생산 일정으로 새 출하일을 받아야 발주할 수 있습니다. '새 출하일 요청'(변경 요청)을 눌러주세요.";
