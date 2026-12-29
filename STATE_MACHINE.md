# STATE_MACHINE — 상태와 전이

상태는 **서버 명령으로만** 바뀐다. 각 명령은 현재 상태를 확인하고(허용되지 않으면 `STATE` 오류), 예상 버전(`expectedVersion`)이 다르면 `VERSION_CONFLICT`로 거부한다 — 두 기기가 같은 기록을 동시에 바꿔도 덮어쓰지 않는다. 같은 요청 번호로 다시 보내면 한 번만 처리하고 같은 응답을 돌려준다.

"수주"와 "매출·입금", "추천 노출"과 "채택", "계획"과 "실적"은 서로 다른 상태로 관리한다.

## 사건 흐름 (같은 사건번호 HB-YYMM-NNNN)

```
견적 요청 rfqs        SUBMITTED ─(자동 계산·담당 배정)→ IN_REVIEW ─(견적 발송)→ QUOTED ─(발주 확정)→ CONVERTED
                       │  └ CHANGE_REQUESTED(거래처 변경 요청) → IN_REVIEW
                       └ DECLINED(제조 불가 회신) · WITHDRAWN(거래처 철회·견적 거절) · EXPIRED(견적 만료)
견적 quotes           DRAFT ─(승인)→ APPROVED ─(발송)→ SENT ─(거래처 수락)→ ACCEPTED ─(발주)→ ORDERED
                       └ CHANGE_REQUESTED · REJECTED · EXPIRED(유효기간) · SUPERSEDED(재견적) · VOID
주문 orders           CONFIRMED ─(생산계획)→ SCHEDULED ─(재단 시작)→ IN_PRODUCTION ─(전량 합격)→ READY_TO_SHIP
                       ─(일부 출하)→ PARTIALLY_SHIPPED ─(전량 출하)→ SHIPPED ─(전량 인수 → 원가 정산)→ CLOSED
                       └ ON_HOLD(보류 ↔ 이전 상태로 복귀) · CANCELLED(취소 ↔ 복구)
```

주문 상태(CONFIRMED~SHIPPED)는 사람이 직접 고르지 않는다. 계획·실적·검사·출하 기록에서 **서버가 다시 계산**한다 (`recomputeOrder` · 수량 모델 `src/lib/engine/lineQty.ts`). 재작업(재제작)이 열려 있으면 그만큼 출하 가능 수량이 줄어든다. 거래처 화면에는 같은 계산에서 나온 단순한 진행 단계(`customer_stage`)만 보인다.

## 표별 전이

| 대상 | 전이 | 명령 | 조건·검증 |
|---|---|---|---|
| 견적 요청 | 접수 → 검토 | `rfq.submit` → 자동 계산·배정(`intake.assign`) | 담당자·회신 기한(업무시간) 자동 지정 |
| | 검토 → 제조 불가 회신 | `rfq.decline` | 제조 불가(BLOCK) 판정은 승인할 수 없음 |
| | 변경·철회 | `rfq.update` · `rfq.withdraw` · `quote.requestChange` | 발주로 바뀐 요청은 변경 불가 |
| 견적 | 계산·조정 | `quote.compute` · `quote.adjust` | 하한가 미만 조정은 대표 승인 대상 |
| | 승인·발송 | `quote.approve` · `quote.send` | BLOCK 판정이면 거부 · 승인 시점 계산 스냅샷 저장 |
| | 수락·거절 | `quote.accept` · `quote.reject` | 유효기간 지난 견적은 수락 불가 |
| | 만료 | 매일 점검(`/api/cron/daily`) | 업무 이벤트 `QUOTE_EXPIRED` |
| 주문 | 발주 확정 | `order.confirm` · `order.reorder` | 같은 견적으로 두 번 확정 불가 |
| | 보류·취소·복구 | `order.hold` · `order.cancel` · `order.restore` · 거래처 `order.requestCancel` | 출하된 수량이 있으면 취소 불가 |
| | 우선순위 | `order.setPriority` | 전체 일정 재계산 · 영향 받는 주문 수 기록 |
| 재단 계획 `cut_plans` | PLANNED → RELEASED → CUT | `plan.build` → `plan.release` → `plan.cutDone` | 원판 예약 → 실제 소비 · 잔재 생성 |
| | → CANCELLED | `plan.cancel` | 재단 완료 후 취소 불가 · 예약 해제 |
| 강화로 적재 `furnace_loads` | PLANNED → DONE | `load.done` | 재질이 다른 적재 거부 · 재단된 판 수를 넘을 수 없음 |
| 공정 실적 `production_results` | ACTIVE → SUPERSEDED | `result.record` · `result.correct` | 정정은 원 기록을 지우지 않고 대체 기록 · 공정별 상한(앞 공정 양품 수) |
| 검사 `inspections` | ACTIVE → SUPERSEDED | `inspection.record` · `inspection.correct` | 불합격 → 재작업 자동 생성 |
| 재작업 `rework_orders` | OPEN → IN_PROGRESS → DONE / CANCELLED | `rework.update` | 모두 끝나면 품질 증거에 결과 |
| 출하 `shipments` | PLANNED → DISPATCHED → DELIVERED / CANCELLED | `shipment.create` → `shipment.dispatch` → 거래처·직원 `shipment.deliver` · `shipment.cancel` | 합격 수량 − 출하 수량까지만 · 실제 운송비 기록 |
| 청구 `invoices` | ISSUED → PARTIALLY_PAID → PAID / VOID | `invoice.issue` · `payment.record` · `invoice.void` | 출하 단위 청구 · 입금이 있으면 취소 불가 |
| 입금 `payments` | ACTIVE → VOID | `payment.record` · `payment.void` | 청구 금액 초과 입금 거부 |
| 원가 정산 `order_closeouts` | (주문 종료 시 생성 · 재계산) | 전량 인수 시 자동 · `closeout.recompute` | 예상(견적 스냅샷) vs 실제(LOT 단가·실적·운송비) |
| 원가 보정 `calibration_proposals` | PROPOSED → APPLIED / DISMISSED | `calibration.propose` · `calibration.decide` | 정산 표본 5건 이상 · 대표 승인 |
| 문의 `inquiries` | OPEN → ANSWERED → CLOSED | `inquiry.create` · `inquiry.reply` | 담당자·회신 기한 |
| 원판 `sheet_lots` / 잔재 `remnants` | AVAILABLE → RESERVED → CONSUMED / SCRAPPED | 계획·재단·`remnant.scrap` | 예약·소비는 재고 이동으로 기록 |
| 제조조건 `factory_configs` | HYPOTHESIS / CONFIRMED (새 버전) | `config.factory` | 공장 확인 전에는 가설 표시 |
| 자료 이관 `import_batches` | DONE → REVERTED | `import.commit` · `import.revert` | 이관 뒤 업무에 쓰인 행이 있으면 되돌리기 거부 |
| Proof Event `proof_events` | OPEN → RESULT_CONFIRMED / CANCELLED · 결과 판정 `outcome` | 업무 이벤트에서 자동 (`PROOF_EVENT_SCHEMA.md`) | 결과는 생성 이벤트보다 뒤의 이벤트로만 |
| AX 코치 `coach_missions` | SHOWN → ADOPTED → VERIFIED · EXPIRED · DISMISSED / 결과 `result_status` PENDING → SUCCESS·FAILURE·NO_RESULT (또는 NOT_APPLICABLE) | `coach.refresh` · `coach.adopt` · `coach.dismiss` · 업무 이벤트 | 실행은 본인 계정의 정해진 업무 이벤트로만 · 결과는 실행 뒤 14일 안 (`AX_COACH_PLAN.md`) |

## 허용 값 (DB 제약에서 자동 생성)

DB의 check 제약이 허용하지 않는 값은 저장 자체가 거부된다 (`npm run docs:gen`).

<!-- GEN:enums -->
| 표.열 | 허용 값 (DB 제약) |
|---|---|
| `ai_action_log.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `ai_action_log.outcome` | `OK` · `NO_DATA` · `ERROR` |
| `calibration_proposals.status` | `PROPOSED` · `APPLIED` · `DISMISSED` |
| `coach_missions.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `coach_missions.result_status` | `PENDING` · `SUCCESS` · `FAILURE` · `NO_RESULT` · `NOT_APPLICABLE` |
| `coach_missions.status` | `SHOWN` · `ADOPTED` · `VERIFIED` · `EXPIRED` · `DISMISSED` |
| `companies.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `cost_params.base_source` | `DEMO_DEFAULT` · `MANUAL` · `COST_TABLE` |
| `cost_params.source` | `DEMO_DEFAULT` · `MANUAL` · `COST_TABLE` · `CALIBRATION` |
| `crm_activities.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `crm_activities.kind` | `CALL` · `VISIT` · `EMAIL` · `MEETING` · `NOTE` · `FOLLOWUP` |
| `customers.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `customers.status` | `ACTIVE` · `PROSPECT` · `INACTIVE` |
| `cut_plans.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `cut_plans.status` | `PLANNED` · `RELEASED` · `CUT` · `CANCELLED` |
| `domain_events.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `equipment.config_status` | `HYPOTHESIS` · `CONFIRMED` |
| `factory_configs.status` | `HYPOTHESIS` · `CONFIRMED` |
| `file_access_log.via` | `SESSION` · `LINK` · `LINK_ISSUED` |
| `files.visibility` | `CUSTOMER` · `INTERNAL` · `CEO` |
| `furnace_loads.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `furnace_loads.status` | `PLANNED` · `DONE` · `CANCELLED` |
| `import_batches.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `import_batches.kind` | `CUSTOMERS` · `SHEET_STOCK` · `REMNANTS` |
| `import_batches.status` | `DONE` · `REVERTED` |
| `improvement_actions.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `improvement_actions.status` | `ACTIVE` · `KEPT` · `STOPPED` · `VOID` |
| `inquiries.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `inquiries.status` | `OPEN` · `ANSWERED` · `CLOSED` |
| `inspections.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `inspections.status` | `ACTIVE` · `SUPERSEDED` · `VOID` |
| `inventory_moves.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `inventory_moves.kind` | `RECEIPT` · `RESERVE` · `RELEASE` · `CONSUME` · `ADJUST` |
| `invoices.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `invoices.status` | `ISSUED` · `PARTIALLY_PAID` · `PAID` · `VOID` |
| `kpi_baselines.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `members.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `members.role` | `ceo` · `office` · `production` · `customer` |
| `notifications.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `order_closeouts.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `orders.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `orders.status` | `CONFIRMED` · `SCHEDULED` · `IN_PRODUCTION` · `READY_TO_SHIP` · `PARTIALLY_SHIPPED` · `SHIPPED` · `CLOSED` · `ON_HOLD` · `CANCELLED` |
| `payments.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `payments.status` | `ACTIVE` · `VOID` |
| `production_jobs.status` | `PLANNED` · `IN_PROGRESS` · `DONE` · `CANCELLED` |
| `production_results.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `production_results.status` | `ACTIVE` · `SUPERSEDED` · `VOID` |
| `proof_events.evidence_class` | `LIVE_VERIFIED` · `LIVE` · `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `SIMULATION` · `REPLAY_TEST` · `CANCELLED` · `UNKNOWN` |
| `proof_events.outcome` | `PENDING` · `SUCCESS` · `PARTIAL` · `FAILURE` · `RECORDED` · `CANCELLED` |
| `proof_events.status` | `OPEN` · `RESULT_CONFIRMED` · `CANCELLED` |
| `quote_costings.verdict` | `RECOMMEND` · `CONDITIONAL` · `REVIEW` · `BLOCKED` |
| `quotes.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `quotes.status` | `DRAFT` · `APPROVED` · `SENT` · `ACCEPTED` · `ORDERED` · `CHANGE_REQUESTED` · `REJECTED` · `EXPIRED` · `SUPERSEDED` · `VOID` |
| `remnants.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `remnants.status` | `AVAILABLE` · `RESERVED` · `CONSUMED` · `SCRAPPED` |
| `rework_orders.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `rework_orders.decision` | `REMAKE` · `REPAIR` · `SCRAP` |
| `rework_orders.status` | `OPEN` · `IN_PROGRESS` · `DONE` · `CANCELLED` |
| `rfq_lines.kind` | `TEMPERED` · `HEAT_STRENGTHENED` · `LAMINATED` |
| `rfqs.channel` | `PORTAL` · `PHONE` · `EMAIL` · `KAKAO` · `VISIT` · `FAX` |
| `rfqs.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `rfqs.status` | `SUBMITTED` · `IN_REVIEW` · `QUOTED` · `CHANGE_REQUESTED` · `CONVERTED` · `DECLINED` · `WITHDRAWN` · `EXPIRED` |
| `sheet_lots.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `sheet_lots.price_source` | `ENTERED` · `SKU_DEFAULT` · `IMPORT` |
| `sheet_orders.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `sheet_orders.status` | `ORDERED` · `RECEIVED` · `CANCELLED` |
| `sheet_skus.price_status` | `HYPOTHESIS` · `CONFIRMED` |
| `shipments.data_class` | `DEMO` · `TEST` · `PRACTICE` · `MIGRATED` · `LIVE` |
| `shipments.status` | `PLANNED` · `DISPATCHED` · `DELIVERED` · `CANCELLED` |
<!-- /GEN:enums -->
