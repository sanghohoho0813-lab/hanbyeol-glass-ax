# AX_COACH_PLAN — AX 코치

## 목적
사람이 매일 시스템을 열었을 때 "오늘 돈·납기에 영향이 큰 일"을 최대 3개만 고른다. 체크리스트를 늘리는 도구가 아니라 실제 업무 기록을 남기게 만드는 도구다.

## 규칙
1. 후보는 현재 업무 데이터에서 계산(점수 = 걸린 금액·경과 시간·긴급도). 역할별로 다르다.
2. 동시에 진행하는 미션은 사용자당 3개 이하. 대상이 사라지면(이미 처리됨) 다음 갱신 때 "만료".
3. **검증은 실제 업무 이벤트로만.** 화면을 열거나 "처리하러 가기"를 눌러도 완료가 아니다. 미션에 적힌 이벤트가 **본인 계정**으로 기록되면 "검증 완료", 다른 사람·거래처가 먼저 처리하면 "만료".
4. 사용자는 사유를 적고 "보류"할 수 있다 (기록에 남음).
5. **결과는 실행과 따로 센다 (v5.0 §7: 노출 → 채택 → 실행 → 결과).** 실행(검증 완료) 뒤에 생긴 결과 이벤트만 그 추천의 결과로 인정한다 — 같은 사건번호(연결 ID) 또는 같은 대상. 실행보다 먼저 생긴 이벤트는 결과가 아니다. 실행 뒤 14일 안에 결과가 없으면 "결과 없음". 결과 규칙이 없는 추천(문의 답변 등)은 "결과 판정 없음"으로 따로 센다. 단계끼리 더하지 않는다.
6. 리포트: 사용자별 제안·시작·검증·만료·보류와 검증률 + 추천 추적(노출·채택·실행·결과 성공/실패/대기/결과 없음/판정 없음) · 실행 7일·14일이 지난 추천 중 결과 확인 수 · 미완료 이유 (대표는 전체, 직원은 본인).

## 미션 종류

| 종류 | 대상 역할 | 조건 | 실행(검증) 이벤트 | 결과 (실행 뒤 14일 안) |
|---|---|---|---|---|
| QUOTE_PENDING | 사무실 | 판단 대기 견적 (제조 가능) | QUOTE_SENT | 같은 사건 수주 = 성공 · 거절·만료 = 실패 |
| QUOTE_BLOCKED_REPLY | 사무실 | 제조 불가 판정 견적 → 대안 사양과 함께 회신 | RFQ_DECLINED | 판정 없음 |
| APPROVE_BELOW_FLOOR | 대표 | 최저가 미만으로 조정된 견적 | QUOTE_APPROVED · QUOTE_SENT | 같은 사건 수주 = 성공 · 거절·만료 = 실패 |
| QUOTE_FOLLOWUP | 사무실 | 발송 후 기준일(기본 3일) 지나도 미회신 | CRM_ACTIVITY_LOGGED · QUOTE_ACCEPTED · ORDER_CONFIRMED · QUOTE_REJECTED | 같은 사건 수주 = 성공 · 거절·만료 = 실패 |
| INVOICE_MISSING | 사무실 | 출하했는데 청구 미발행 | INVOICE_ISSUED | 같은 사건 입금 = 성공 · 청구 취소 = 실패 |
| OVERDUE | 사무실·대표 | 결제 기한 지난 미수 | PAYMENT_RECORDED · CRM_ACTIVITY_LOGGED | 그 거래처 입금 = 성공 |
| REORDER_DUE | 사무실 | 평균 재주문 주기 도래 (통계 추정) | CRM_ACTIVITY_LOGGED · RFQ_SUBMITTED | 그 거래처 견적 요청 접수 = 성공 |
| CALIBRATION | 대표 | 원가 보정 제안 대기 | CALIBRATION_DECIDED | 판정 없음 |
| PLAN_NEEDED | 생산 | 발주 확정 · 계획 전 주문 | PLAN_BUILT | 전량 출하가 약속일 안 = 성공 · 지남 = 실패 |
| LATE_RISK | 생산·대표 | 계획 출하일 > 약속일 | PRIORITY_CHANGED · PLAN_BUILT · RESULT_RECORDED · INSPECTION_RECORDED | 전량 출하가 약속일 안 = 성공 · 지남 = 실패 |
| CUT_PENDING | 생산 | 작업 지시된 계획의 재단 완료 미기록 | CUT_DONE | 판정 없음 |
| REWORK_OPEN | 생산 | 처리 대기 재작업 | REWORK_CLOSED · REWORK_UPDATED · PLAN_BUILT | 판정 없음 |

결과 규칙: `src/lib/engine/pilot.ts` `RESULT_RULES` · 판정: `src/server/domain/evidence.ts` `resolveMissionResults`. 결과가 "성공"이어도 그 결과가 추천 때문이라는 뜻은 아니다 (인과 아님 — 회사 전체 변화와 구분).

## 검증된 사실 (테스트)
- 3개 상한, 본인 이벤트로 검증, 다른 사람이 처리하면 만료, "시작"만으로는 검증 안 됨: `tests/integration/ops.test.ts`
- 제조 불가 견적에 발송 미션을 만들지 않음 (발견 후 수정)
- 실행 뒤 수주 → 결과 성공, 거래처 거절 → 실패, 실행 전 이벤트는 결과 아님, 14일 지나면 결과 없음, 결과 규칙 없는 추천은 판정 없음: `tests/integration/trace.test.ts`

## 아직 아닌 것
- 효과 측정: 미션 검증률과 KPI 변화의 관계는 LIVE 데이터가 쌓여야 볼 수 있다. 현재 데모의 검증률은 의미 없음.
- 알림(문자·푸시)은 없다. 앱을 열어야 보인다.
