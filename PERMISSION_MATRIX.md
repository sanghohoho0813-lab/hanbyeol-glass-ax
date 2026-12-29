# PERMISSION_MATRIX — 역할별 권한

권한은 **세 겹**으로 막는다. 화면에서 버튼을 숨기는 것은 편의일 뿐이고, 실제 차단은 서버와 DB가 한다.

1. **명령·조회 등록부** — 모든 쓰기(명령)·읽기(조회)는 이름으로 등록되고 허용 역할이 정해져 있다. 허용되지 않은 역할은 인자와 상관없이 서버가 `FORBIDDEN`으로 거부한다 (`tests/integration/close.test.ts` 역할×명령 전수).
2. **DB 역할** — 요청마다 `SET LOCAL ROLE`로 내려간다: 대표 `hb_app` · 사무실·생산 `hb_staff` · 거래처 `hb_customer`. 행 정책(RLS: 회사·거래처 범위)과 표·열 권한이 DB에서 적용된다.
3. **서버 정의 계산(`elevated`)** — 원가가 필요한 계산(견적 엔진·원가 정산·실증 동기화·KPI)은 서버가 범위를 제한한 내부 권한으로 하고, 결과는 원가를 뺀 형태로만 돌려준다 (`src/lib/engine/salesView.ts`, `src/server/queries/redact.ts`).

| 역할 | 할 수 있는 일 (요약) | 볼 수 없는 것 |
|---|---|---|
| 대표 | 모든 업무 · 원가·마진·보정 · 실증 · 설정 · 계정 | — |
| 사무실(영업) | 견적 판단·발송(판매가·하한가 대비 등급) · 거래처·문의 · 출하·청구·입금 · 월 마감 점검(원가 항목 제외) | 원판·LOT 매입 단가 · 견적 원가 상세·예상 원가·마진율 · 원가 설정 · 원가 정산 · 실증 기록 원문 |
| 생산 | 생산계획·재단·강화·접합 실적 · 검사·재작업 · 출하 | 위 원가 정보 + 판매 금액(견적 원가·청구·입금 행) |
| 거래처 | 자기 회사의 요청·견적·주문·출하·문의·공유 첨부 | 다른 거래처 · 내부 원가·마진 · 생산 전략 · 내부 메모·담당자 · 운송비 |

첨부파일은 공개 범위 3단계: **거래처 공유(CUSTOMER) · 내부(INTERNAL) · 대표 전용(CEO)** — 파일 행 정책으로 막고, 공유 링크(10분, HMAC 서명)는 거래처 공유 파일만 발급하며 사용할 때 발급자 권한을 다시 확인한다. 내려받기는 `file_access_log`에 남는다.

운영(live) 배포에서는 데모 로그인·초기화·시연 코스 API가 404이고, 설명(프레젠테이션)은 열리지 않는다. 화면 보기 PC+Mobile은 대표·사무실만 (`src/lib/shared/deviceViews.ts`).

아래 표는 코드에서 자동으로 만든다 (`npm run docs:gen` · 다르면 `tests/integration/docs.test.ts` 실패). ✓ = 허용 · · = 서버가 거부

## 명령 (쓰기)

<!-- GEN:commands -->
명령 78개

| 이름 | 대표 | 사무실(영업) | 생산 | 거래처 | 비고 |
|---|:-:|:-:|:-:|:-:|---|
| `ai.choose` | ✓ | ✓ | ✓ | ✓ |  |
| `calibration.decide` | ✓ | · | · | · |  |
| `calibration.propose` | ✓ | · | · | · |  |
| `closeout.recompute` | ✓ | · | · | · |  |
| `coach.adopt` | ✓ | ✓ | ✓ | · |  |
| `coach.dismiss` | ✓ | ✓ | ✓ | · |  |
| `coach.refresh` | ✓ | ✓ | ✓ | · |  |
| `company.info` | ✓ | · | · | · |  |
| `config.cost` | ✓ | · | · | · |  |
| `config.factory` | ✓ | · | · | · |  |
| `crm.complete` | ✓ | ✓ | · | · |  |
| `crm.log` | ✓ | ✓ | · | · |  |
| `customer.create` | ✓ | ✓ | · | · |  |
| `customer.update` | ✓ | ✓ | · | · |  |
| `evidence.sync` | ✓ | ✓ | ✓ | · |  |
| `file.delete` | ✓ | ✓ | ✓ | ✓ |  |
| `file.setVisibility` | ✓ | ✓ | ✓ | · |  |
| `import.commit` | ✓ | ✓ | · | · |  |
| `import.revert` | ✓ | ✓ | · | · |  |
| `improve.add` | ✓ | · | ✓ | · |  |
| `improve.decide` | ✓ | · | ✓ | · |  |
| `inquiry.create` | ✓ | ✓ | · | ✓ |  |
| `inquiry.reply` | ✓ | ✓ | · | ✓ |  |
| `inspection.correct` | ✓ | · | ✓ | · |  |
| `inspection.record` | ✓ | · | ✓ | · |  |
| `intake.assign` | ✓ | ✓ | · | · |  |
| `inventory.adjust` | ✓ | · | ✓ | · |  |
| `inventory.cancelReceipt` | ✓ | ✓ | ✓ | · |  |
| `inventory.receive` | ✓ | ✓ | ✓ | · |  |
| `invoice.issue` | ✓ | ✓ | · | · |  |
| `invoice.void` | ✓ | ✓ | · | · |  |
| `kpi.baseline` | ✓ | · | · | · |  |
| `load.done` | ✓ | · | ✓ | · |  |
| `member.create` | ✓ | ✓ | · | · |  |
| `member.resetPassword` | ✓ | ✓ | · | · |  |
| `member.update` | ✓ | ✓ | · | · |  |
| `notify.read` | ✓ | ✓ | ✓ | ✓ |  |
| `order.cancel` | ✓ | ✓ | · | · |  |
| `order.changeDue` | ✓ | ✓ | · | · |  |
| `order.confirm` | ✓ | ✓ | · | ✓ |  |
| `order.hold` | ✓ | ✓ | · | · |  |
| `order.reorder` | ✓ | ✓ | · | ✓ |  |
| `order.requestCancel` | · | · | · | ✓ |  |
| `order.restore` | ✓ | ✓ | · | · |  |
| `order.setPriority` | ✓ | ✓ | ✓ | · |  |
| `payment.record` | ✓ | ✓ | · | · |  |
| `payment.void` | ✓ | ✓ | · | · |  |
| `pilot.update` | ✓ | · | · | · |  |
| `plan.build` | ✓ | · | ✓ | · |  |
| `plan.cancel` | ✓ | · | ✓ | · |  |
| `plan.cutDone` | ✓ | · | ✓ | · |  |
| `plan.release` | ✓ | · | ✓ | · |  |
| `purchase.cancel` | ✓ | ✓ | ✓ | · |  |
| `purchase.order` | ✓ | ✓ | ✓ | · |  |
| `purchase.update` | ✓ | ✓ | ✓ | · |  |
| `quote.accept` | ✓ | ✓ | · | ✓ |  |
| `quote.adjust` | ✓ | ✓ | · | · |  |
| `quote.approve` | ✓ | ✓ | · | · |  |
| `quote.compute` | ✓ | ✓ | · | · |  |
| `quote.reject` | ✓ | ✓ | · | ✓ |  |
| `quote.requestChange` | ✓ | ✓ | · | ✓ |  |
| `quote.send` | ✓ | ✓ | · | · |  |
| `remnant.add` | ✓ | · | ✓ | · |  |
| `remnant.scrap` | ✓ | · | ✓ | · |  |
| `result.correct` | ✓ | · | ✓ | · |  |
| `result.record` | ✓ | · | ✓ | · |  |
| `rework.update` | ✓ | · | ✓ | · |  |
| `rfq.decline` | ✓ | ✓ | · | · |  |
| `rfq.submit` | ✓ | ✓ | · | ✓ |  |
| `rfq.update` | ✓ | ✓ | · | ✓ |  |
| `rfq.withdraw` | ✓ | ✓ | · | ✓ |  |
| `schedule.recompute` | ✓ | ✓ | ✓ | · |  |
| `settings.update` | ✓ | · | · | · |  |
| `shipment.cancel` | ✓ | ✓ | ✓ | · |  |
| `shipment.create` | ✓ | ✓ | ✓ | · |  |
| `shipment.deliver` | ✓ | ✓ | ✓ | ✓ |  |
| `shipment.dispatch` | ✓ | ✓ | ✓ | · |  |
| `sku.upsert` | ✓ | · | · | · |  |
<!-- /GEN:commands -->

## 조회 (읽기)

거래처 포털 조회(`portal.*`)는 거래처 전용이며, 내부 직원의 "고객 화면 미리보기"는 별도 경로(읽기 전용 · 같은 거래처 권한)로만 본다.

<!-- GEN:queries -->
조회 53개

| 이름 | 대표 | 사무실(영업) | 생산 | 거래처 | 비고 |
|---|:-:|:-:|:-:|:-:|---|
| `admin.overview` | ✓ | ✓ | · | · |  |
| `ai.run` | ✓ | ✓ | ✓ | ✓ |  |
| `audit.list` | ✓ | · | · | · |  |
| `ax.dashboard` | ✓ | ✓ | ✓ | · |  |
| `ax.notifications` | ✓ | ✓ | ✓ | · |  |
| `ax.search` | ✓ | ✓ | ✓ | · |  |
| `ax.shell` | ✓ | ✓ | ✓ | · |  |
| `close.check` | ✓ | ✓ | · | · |  |
| `coach.report` | ✓ | ✓ | ✓ | · |  |
| `coach.today` | ✓ | ✓ | ✓ | · |  |
| `customer.detail` | ✓ | ✓ | · | · |  |
| `customer.list` | ✓ | ✓ | · | · |  |
| `doc.quote` | ✓ | ✓ | · | · |  |
| `doc.statement` | ✓ | ✓ | ✓ | · |  |
| `doc.worksheet` | ✓ | ✓ | ✓ | · |  |
| `evidence.export` | ✓ | ✓ | ✓ | · |  |
| `evidence.kpis` | ✓ | ✓ | ✓ | · |  |
| `evidence.overview` | ✓ | ✓ | ✓ | · |  |
| `export.rows` | ✓ | ✓ | ✓ | · |  |
| `file.forOrder` | ✓ | ✓ | ✓ | · |  |
| `file.link` | ✓ | ✓ | ✓ | ✓ |  |
| `finance.overview` | ✓ | ✓ | ✓ | · |  |
| `form.options` | ✓ | ✓ | ✓ | ✓ |  |
| `glass.names` | ✓ | ✓ | ✓ | · |  |
| `import.list` | ✓ | ✓ | · | · |  |
| `import.preview` | ✓ | ✓ | · | · |  |
| `improve.list` | ✓ | ✓ | ✓ | · |  |
| `inquiry.list` | ✓ | ✓ | · | · |  |
| `inquiry.thread` | ✓ | ✓ | · | ✓ |  |
| `inventory.overview` | ✓ | ✓ | ✓ | · |  |
| `lab.compare` | ✓ | ✓ | ✓ | · |  |
| `material.needs` | ✓ | ✓ | ✓ | · |  |
| `order.detail` | ✓ | ✓ | ✓ | · |  |
| `plan.detail` | ✓ | ✓ | ✓ | · |  |
| `portal.account` | · | · | · | ✓ |  |
| `portal.docQuote` | · | · | · | ✓ |  |
| `portal.docStatement` | · | · | · | ✓ |  |
| `portal.history` | · | · | · | ✓ |  |
| `portal.home` | · | · | · | ✓ |  |
| `portal.inquiries` | · | · | · | ✓ |  |
| `portal.notifications` | · | · | · | ✓ |  |
| `portal.order` | · | · | · | ✓ |  |
| `portal.orderFiles` | · | · | · | ✓ |  |
| `portal.rfq` | · | · | · | ✓ |  |
| `portal.search` | · | · | · | ✓ |  |
| `prod.board` | ✓ | ✓ | ✓ | · |  |
| `profit.overview` | ✓ | · | · | · |  |
| `quality.overview` | ✓ | ✓ | ✓ | · |  |
| `rfq.detail` | ✓ | ✓ | ✓ | · |  |
| `rfq.list` | ✓ | ✓ | ✓ | · |  |
| `rfq.page` | ✓ | ✓ | ✓ | · |  |
| `schedule.rushPreview` | ✓ | ✓ | ✓ | · |  |
| `settings.get` | ✓ | ✓ | ✓ | · |  |
<!-- /GEN:queries -->

## DB 표 권한

<!-- GEN:db -->
| 표 | 대표 (hb_app) | 사무실·생산 (hb_staff) | 거래처 (hb_customer) |
|---|---|---|---|
| `companies` | 회사 행 전체 | 읽기·쓰기 | 회사 행 · 열 제외: biz_no, info, settings |
| `customers` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 · 열 제외: grade, owner_member_id, note, late_fee_pct |
| `customer_contacts` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 |
| `members` | 회사 행 전체 | 읽기·쓰기 | 회사 행 · 열 제외: password_hash, failed_logins, locked_until |
| `counters` | 회사 행 전체 | 읽기·쓰기 | 회사 행 |
| `materials` | 회사 행 전체 | 읽기·쓰기 | 회사 행 |
| `sheet_skus` | 회사 행 전체 | 읽기(열 제외: unit_cost) | **접근 불가** |
| `factory_configs` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `cost_params` | 회사 행 전체 | **접근 불가** · 생산 행 차단 | **접근 불가** |
| `equipment` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `equipment_events` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `sheet_lots` | 회사 행 전체 | 읽기(열 제외: unit_cost) | **접근 불가** |
| `inventory_moves` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `remnants` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `rfqs` | 회사 행 전체 | 읽기(열 제외: raw_price) | 자기 거래처 행만 · 열 제외: raw_price, assignee_member_id |
| `rfq_lines` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 |
| `quotes` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 · 열 제외: basis, created_by, approved_by |
| `quote_lines` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 |
| `quote_costings` | 회사 행 전체 | 읽기(열 제외: input, result, est_cost, est_margin_rate) · 생산 행 차단 | **접근 불가** |
| `orders` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 · 열 제외: priority, note, hold_reason, status_before_hold, status_before_cancel, confirmed_by, cancelled_by, kpi_due_date, due_change_cause |
| `order_lines` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 |
| `cut_plans` | 회사 행 전체 | 읽기(열 제외: cost_metrics) | **접근 불가** |
| `cut_plan_items` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `furnace_loads` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `furnace_load_items` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `production_jobs` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `production_results` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `inspections` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `rework_orders` | 회사 행 전체 | 읽기(열 제외: est_cost, actual_cost) | **접근 불가** |
| `shipments` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 · 열 제외: delivery_cost |
| `invoices` | 회사 행 전체 | 읽기·쓰기 · 생산 행 차단 | 자기 거래처 행만 |
| `payments` | 회사 행 전체 | 읽기·쓰기 · 생산 행 차단 | 자기 거래처 행만 · 열 제외: note, created_by |
| `order_closeouts` | 회사 행 전체 | **접근 불가** | **접근 불가** |
| `calibration_proposals` | 회사 행 전체 | **접근 불가** | **접근 불가** |
| `inquiries` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 · 열 제외: assignee_member_id |
| `inquiry_messages` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 |
| `crm_activities` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `files` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 |
| `domain_events` | 회사 행 전체 | 읽기(열 제외: payload) | 추가만 (읽기 불가) |
| `proof_events` | 회사 행 전체 | **접근 불가** | **접근 불가** |
| `coach_missions` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `kpi_baselines` | 회사 행 전체 | **접근 불가** | **접근 불가** |
| `import_batches` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `file_access_log` | 회사 행 전체 | **접근 불가** | **접근 불가** |
| `evidence_processed` | 회사 행 전체 | **접근 불가** | **접근 불가** |
| `ai_action_log` | 회사 행 전체 | **접근 불가** | **접근 불가** |
| `improvement_actions` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `sheet_orders` | 회사 행 전체 | 읽기·쓰기 | **접근 불가** |
| `notifications` | 회사 행 전체 | 읽기·쓰기 | 자기 거래처 행만 · 열 제외: actor_member_id, assignee_member_id |
| `notification_reads` | 회사 행 전체 | 읽기·쓰기 | 회사 행 |
| `audit_log` | 회사 행 전체 | 추가만 | 추가만 (읽기 불가) |
| `command_log` | 회사 행 전체 | **접근 불가** | 회사 행 |
<!-- /GEN:db -->
