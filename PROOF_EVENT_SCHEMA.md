# PROOF_EVENT_SCHEMA — 증거 기록 구조

Proof Event는 사람이 따로 입력하지 않는다. 업무 명령이 남기는 업무 이벤트(`domain_events`, 추가만 가능)를 읽어 자동으로 만들고(`syncEvidence`), 결과가 생기면 같은 증거에 결과를 채운다. 명령마다 내부 직원 요청 뒤에 동기화되고, 매일 00:10(KST) 점검에서도 한 번 더 반영한다.

## 표: `proof_events`

| 열 | 의미 |
|---|---|
| `id` | `prf_…` |
| `event_type` | QUOTE_DECISION · NESTING_PLAN · QUALITY_REWORK · COST_VARIANCE · RUSH_REPLAN |
| `case_no` | 사건번호 (HB-YYMM-NNNN, 원판 배치는 계획번호) — 원 기록 추적 키 |
| `trigger` | 무엇이 판단을 일으켰나 |
| `decision` | 무엇을 정했나 (수치 포함) |
| `decision_method` | RULE / OPTIMIZATION / STATISTICAL / HUMAN 조합 — AI 모델 아님 |
| `why` | 근거 (엔진 판단 이유·검사 불량 유형 등) |
| `human_approval` | 승인한 사람 (자동이면 "시스템") |
| `action` | 실행한 일 |
| `result` | 결과 (결과가 생기기 전에는 비어 있음) |
| `kpi` | 관련 수치(JSON) — 비교 기준이 계산값이면 `comparisonClass: "SIMULATION"` |
| `data_source` | 원천 표 |
| `evidence_class` | 아래 분류 |
| `status` | OPEN(결과 대기) · RESULT_CONFIRMED · CANCELLED |
| `source_event_seq` | 원 업무 이벤트 번호 |
| `entity_type` · `entity_id` | 판단 대상 (quote·cut_plan·inspection·order …) — v5.0 entityId |
| `command_id` | 원 업무 이벤트를 만든 명령의 요청 번호(멱등키) — 감사 기록 `audit_log.idem_key`와 같은 값 · v5.0 commandId (008 이전 기록은 비어 있음) |
| `correlation_id` | 연결 ID = 사건번호(원판 배치는 계획번호) — 요청 → 견적 → 주문 → 출하를 한 줄로 · v5.0 correlationId |
| `outcome` | 결과 판정: PENDING(대기) · SUCCESS · PARTIAL(계획과 차이) · FAILURE · RECORDED(성공·실패가 아닌 사실 기록) · CANCELLED |
| `result_event_seq` | 결과를 채운 업무 이벤트 번호 (결과는 항상 생성 이벤트보다 뒤) |
| `created_at` · `result_confirmed_at` · `user_id` | |

업무 이벤트(`domain_events`)에도 `command`(명령 이름)·`command_id`(요청 번호)를 남긴다. 거래처 요청 자동 계산은 `auto-intake:…`, 매일 점검은 `cron-…` 요청 번호를 쓴다.

## 분류 (`evidence_class`)

| 값 | 뜻 | 실증 성과로 사용 |
|---|---|---|
| LIVE_VERIFIED | 운영 데이터 + 결과 확인 | 가능 (Baseline·표본 조건 충족 시) |
| LIVE | 운영 데이터 · 결과 대기 | 결과 확인 후 |
| DEMO | 데모 배포 가상 데이터 | **불가** |
| PRACTICE | 연습 모드 기록 | 불가 |
| TEST / MIGRATED / SIMULATION / REPLAY_TEST | 시험·이관·계산·재현시험 | 각각 따로 표시, 실측과 합치지 않음 |
| CANCELLED | 주문 취소로 무효 | 불가 |

## 유형별 생성 · 결과 규칙

| 유형 | 생성 이벤트 | 결과 이벤트 | 결과 내용 | 결과 판정(outcome) |
|---|---|---|---|---|
| QUOTE_DECISION | QUOTE_SENT | ORDER_CONFIRMED · QUOTE_REJECTED · QUOTE_EXPIRED | 수주 금액 / 거절 사유 / 만료 | 수주 SUCCESS · 거절·만료 FAILURE |
| NESTING_PLAN | PLAN_BUILT | CUT_DONE | 실제 소비 원판 · 추가 원판 · 생성 잔재 (계획·일반 방식 계산값과 함께) | 계획대로 SUCCESS · 추가 원판 사용 PARTIAL |
| QUALITY_REWORK | DEFECT_FOUND | 같은 주문 재작업이 모두 종료된 REWORK_CLOSED | 완료·취소 수량 · 실제 비용(예상 대비) | 모두 완료 SUCCESS · 일부 취소 PARTIAL |
| COST_VARIANCE | ORDER_CLOSED | CLOSEOUT_RECOMPUTED(갱신) | 예상 vs 실제 원가 · 미기록 항목 수 | RECORDED (사실 기록) |
| RUSH_REPLAN | PRIORITY_CHANGED | 그 주문의 전량 출하(SHIPMENT_DISPATCHED, 주문 상태 SHIPPED) | 전량 출하일 vs 약속 출하일 | 약속일 안 SUCCESS · 지남 FAILURE |
| (취소) | ORDER_CANCELLED | — | 그 사건의 결과 대기 증거를 CANCELLED로 | CANCELLED |

## 내보내기

실증·성과 화면 → Proof Event → CSV (모든 열 · 엑셀 한글 · 수식 주입 방지).
