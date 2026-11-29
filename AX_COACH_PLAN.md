# AX_COACH_PLAN — AX 코치

## 목적
사람이 매일 시스템을 열었을 때 "오늘 돈·납기에 영향이 큰 일"을 최대 3개만 고른다. 체크리스트를 늘리는 도구가 아니라 실제 업무 기록을 남기게 만드는 도구다.

## 규칙
1. 후보는 현재 업무 데이터에서 계산(점수 = 걸린 금액·경과 시간·긴급도). 역할별로 다르다.
2. 동시에 진행하는 미션은 사용자당 3개 이하. 대상이 사라지면(이미 처리됨) 다음 갱신 때 "만료".
3. **검증은 실제 업무 이벤트로만.** 화면을 열거나 "처리하러 가기"를 눌러도 완료가 아니다. 미션에 적힌 이벤트가 **본인 계정**으로 기록되면 "검증 완료", 다른 사람·거래처가 먼저 처리하면 "만료".
4. 사용자는 사유를 적고 "보류"할 수 있다 (기록에 남음).
5. 리포트: 사용자별 제안·시작·검증·만료·보류와 검증률 (대표는 전체, 직원은 본인).

## 미션 종류

| 종류 | 대상 역할 | 조건 | 검증 이벤트 |
|---|---|---|---|
| QUOTE_PENDING | 사무실 | 판단 대기 견적 (제조 가능) | QUOTE_SENT |
| QUOTE_BLOCKED_REPLY | 사무실 | 제조 불가 판정 견적 → 대안 사양과 함께 회신 | RFQ_DECLINED |
| APPROVE_BELOW_FLOOR | 대표 | 최저가 미만으로 조정된 견적 | QUOTE_APPROVED · QUOTE_SENT |
| QUOTE_FOLLOWUP | 사무실 | 발송 후 기준일(기본 3일) 지나도 미회신 | CRM_ACTIVITY_LOGGED · QUOTE_ACCEPTED · ORDER_CONFIRMED · QUOTE_REJECTED |
| INVOICE_MISSING | 사무실 | 출하했는데 청구 미발행 | INVOICE_ISSUED |
| OVERDUE | 사무실·대표 | 결제 기한 지난 미수 | PAYMENT_RECORDED · CRM_ACTIVITY_LOGGED |
| REORDER_DUE | 사무실 | 평균 재주문 주기 도래 (통계 추정) | CRM_ACTIVITY_LOGGED · RFQ_SUBMITTED |
| CALIBRATION | 대표 | 원가 보정 제안 대기 | CALIBRATION_DECIDED |
| PLAN_NEEDED | 생산 | 발주 확정 · 계획 전 주문 | PLAN_BUILT |
| LATE_RISK | 생산·대표 | 계획 출하일 > 약속일 | PRIORITY_CHANGED · PLAN_BUILT · RESULT_RECORDED · INSPECTION_RECORDED |
| CUT_PENDING | 생산 | 작업 지시된 계획의 재단 완료 미기록 | CUT_DONE |
| REWORK_OPEN | 생산 | 처리 대기 재작업 | REWORK_CLOSED · REWORK_UPDATED · PLAN_BUILT |

## 검증된 사실 (테스트)
- 3개 상한, 본인 이벤트로 검증, 다른 사람이 처리하면 만료, "시작"만으로는 검증 안 됨: `tests/integration/ops.test.ts`
- 제조 불가 견적에 발송 미션을 만들지 않음 (발견 후 수정)

## 아직 아닌 것
- 효과 측정: 미션 검증률과 KPI 변화의 관계는 LIVE 데이터가 쌓여야 볼 수 있다. 현재 데모의 검증률은 의미 없음.
- 알림(문자·푸시)은 없다. 앱을 열어야 보인다.
