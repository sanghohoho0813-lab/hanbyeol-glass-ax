# DATA_DICTIONARY — 데이터 사전

모든 업무 표에 `company_id`(회사 범위 행 정책)가 있고, 대부분 `data_class`(LIVE · DEMO · PRACTICE · TEST · MIGRATED)로 실제 기록과 데모·연습·이관 기록을 구분한다. 금액은 원(정수), 치수는 mm, 날짜는 서울 기준 `YYYY-MM-DD`, 시각은 `timestamptz`.

## 표 묶음

| 묶음 | 표 | 설명 |
|---|---|---|
| 회사·계정 | `companies` · `members` · `counters` · `sessions` | 회사 설정(견적 유효기간·회신 기한·파일럿 조건 등은 `companies.settings`) · 계정(역할·거래처 연결) · 사건번호 등 일련번호 |
| 거래처 | `customers` · `customer_contacts` · `crm_activities` · `inquiries` · `inquiry_messages` | 거래처·담당자 · 연락 기록 · 문의(담당자·회신 기한) |
| 기준 정보 | `materials` · `sheet_skus` · `factory_configs` · `cost_params` · `equipment` · `equipment_events` | 재질 · 원판 규격(매입 단가) · 제조조건(가설/확인 버전) · 원가 설정(출처: 데모 기본값/수기/원가표/보정) · 설비 |
| 재고 | `sheet_lots` · `inventory_moves` · `remnants` | 원판 입고 LOT(단가) · 재고 이동(입고·예약·소비·조정) · 잔재 |
| 견적·수주 | `rfqs` · `rfq_lines` · `quotes` · `quote_lines` · `quote_costings` · `orders` · `order_lines` | 견적 요청(사건번호) · 견적(개정·스냅샷) · 견적 원가 계산(대표 전용 열) · 주문 · 주문 줄(공정별 수량·재질별 진행 `progress`) |
| 생산 | `cut_plans` · `cut_plan_items` · `furnace_loads` · `furnace_load_items` · `production_jobs` · `production_results` | 재단 계획(배치·일반 방식 비교) · 강화로 적재 · 작업 일정 · 공정 실적(정정은 대체 기록) |
| 품질 | `inspections` · `rework_orders` | 검사(합격·불합격·불량 유형·원인) · 재작업(재제작) |
| 출하·매출 | `shipments` · `invoices` · `payments` · `order_closeouts` · `calibration_proposals` | 출하(부분 출하·운송비) · 청구 · 입금 · 원가 정산(예상 vs 실제) · 원가 보정 제안 |
| 실증·코치 | `domain_events` · `proof_events` · `coach_missions` · `kpi_baselines` | 업무 이벤트(추가만 · 명령 이름·요청 번호) · Proof Event(대상·연결 ID·결과 판정) · AX 코치 추천(노출→채택→실행→결과) · KPI Baseline |
| 운영 | `audit_log` · `command_log` · `files` · `file_access_log` · `import_batches` · `error_log` · `system_meta` · `schema_migrations` | 감사 기록(추가만) · 요청 번호별 처리 결과(멱등) · 첨부(공개 범위) · 내려받기 기록 · 자료 이관 묶음(되돌리기) · 오류 기록 |

## 열 (자동 생성)

아래는 마이그레이션을 실제로 적용한 DB에서 읽은 열 목록이다 (`npm run docs:gen`). 허용 값(상태 등)은 `STATE_MACHINE.md`.

<!-- GEN:tables -->
표 53개 · 열 720개 (마이그레이션 21개 적용 결과)

### `companies`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text | ✓ |  |
| `name` | text |  |  |
| `biz_no` | text |  | ''::text |
| `info` | jsonb |  | '{}'::jsonb |
| `settings` | jsonb |  | '{}'::jsonb |
| `data_class` | text |  | 'LIVE'::text |
| `created_at` | timestamp with time zone |  | now() |
| `updated_at` | timestamp with time zone |  | now() |

### `customers`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `customer_id` | text | ✓ |  |
| `code` | text |  |  |
| `name` | text |  |  |
| `segment` | text |  | 'ETC'::text |
| `biz_no` | text |  | ''::text |
| `phone` | text |  | ''::text |
| `email` | text |  | ''::text |
| `address` | text |  | ''::text |
| `region` | text |  | ''::text |
| `grade` | text |  | 'B'::text |
| `status` | text |  | 'ACTIVE'::text |
| `payment_terms_days` | integer |  | 30 |
| `owner_member_id` | text | ✓ |  |
| `note` | text |  | ''::text |
| `data_class` | text |  | 'LIVE'::text |
| `version` | integer |  | 1 |
| `created_at` | timestamp with time zone |  | now() |
| `updated_at` | timestamp with time zone |  | now() |
| `late_fee_pct` | double precision | ✓ |  |

### `customer_contacts`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `customer_id` | text |  |  |
| `name` | text |  |  |
| `phone` | text |  | ''::text |
| `email` | text |  | ''::text |
| `position` | text |  | ''::text |
| `created_at` | timestamp with time zone |  | now() |

### `members`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `email` | text |  |  |
| `name` | text |  |  |
| `title` | text |  | ''::text |
| `role` | text |  |  |
| `customer_id` | text | ✓ |  |
| `password_hash` | text |  |  |
| `active` | boolean |  | true |
| `must_change_password` | boolean |  | false |
| `failed_logins` | integer |  | 0 |
| `locked_until` | timestamp with time zone | ✓ |  |
| `last_login_at` | timestamp with time zone | ✓ |  |
| `data_class` | text |  | 'LIVE'::text |
| `version` | integer |  | 1 |
| `created_at` | timestamp with time zone |  | now() |
| `updated_at` | timestamp with time zone |  | now() |
| `ui_prefs` | jsonb |  | '{}'::jsonb |

### `counters`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `company_id` | text |  |  |
| `key` | text |  |  |
| `value` | integer |  | 0 |

### `materials`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `code` | text |  |  |
| `name` | text |  |  |
| `base` | text |  |  |
| `thickness_mm` | integer |  |  |
| `coated` | boolean |  | false |
| `active` | boolean |  | true |

### `sheet_skus`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `material_id` | text |  |  |
| `width_mm` | integer |  |  |
| `height_mm` | integer |  |  |
| `unit_cost` | integer |  |  |
| `active` | boolean |  | true |
| `price_status` | text |  | 'HYPOTHESIS'::text |

### `factory_configs`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `version_no` | integer |  |  |
| `status` | text |  |  |
| `config` | jsonb |  |  |
| `active` | boolean |  | false |
| `note` | text |  | ''::text |
| `created_by` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |

### `cost_params`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `version_no` | integer |  |  |
| `source` | text |  |  |
| `params` | jsonb |  |  |
| `active` | boolean |  | false |
| `note` | text |  | ''::text |
| `created_by` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |
| `base_source` | text | ✓ |  |

### `equipment`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `code` | text |  |  |
| `name` | text |  |  |
| `stage` | text |  |  |
| `spec` | jsonb |  | '{}'::jsonb |
| `status` | text |  | 'ACTIVE'::text |
| `config_status` | text |  | 'HYPOTHESIS'::text |
| `external_ref` | text |  | ''::text |
| `created_at` | timestamp with time zone |  | now() |

### `equipment_events`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `equipment_id` | text |  |  |
| `at` | timestamp with time zone |  |  |
| `kind` | text |  |  |
| `payload` | jsonb |  | '{}'::jsonb |
| `source` | text |  | 'MANUAL'::text |

### `sheet_lots`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `sku_id` | text |  |  |
| `lot_no` | text |  |  |
| `supplier` | text |  | ''::text |
| `received_on` | text |  |  |
| `qty_received` | integer |  |  |
| `unit_cost` | integer |  |  |
| `data_class` | text |  | 'LIVE'::text |
| `created_by` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |
| `price_source` | text |  | 'ENTERED'::text |
| `sheet_order_id` | text | ✓ |  |
| `cancelled_at` | timestamp with time zone | ✓ |  |
| `cancel_reason` | text |  | ''::text |

### `inventory_moves`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `sku_id` | text |  |  |
| `lot_id` | text | ✓ |  |
| `kind` | text |  |  |
| `d_on_hand` | integer |  |  |
| `d_reserved` | integer |  |  |
| `ref_type` | text |  | ''::text |
| `ref_id` | text |  | ''::text |
| `note` | text |  | ''::text |
| `data_class` | text |  | 'LIVE'::text |
| `created_by` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |

### `remnants`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `material_id` | text |  |  |
| `width_mm` | integer |  |  |
| `height_mm` | integer |  |  |
| `status` | text |  | 'AVAILABLE'::text |
| `source_plan_id` | text | ✓ |  |
| `reserved_plan_id` | text | ✓ |  |
| `location` | text |  | ''::text |
| `data_class` | text |  | 'LIVE'::text |
| `version` | integer |  | 1 |
| `created_at` | timestamp with time zone |  | now() |
| `updated_at` | timestamp with time zone |  | now() |

### `rfqs`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `case_no` | text |  |  |
| `customer_id` | text |  |  |
| `channel` | text |  |  |
| `status` | text |  |  |
| `site_name` | text |  | ''::text |
| `ship_to` | text |  | ''::text |
| `requested_date` | text | ✓ |  |
| `target_price` | integer | ✓ |  |
| `raw_price` | jsonb |  | '{}'::jsonb |
| `include_delivery` | boolean |  | true |
| `note` | text |  | ''::text |
| `decline_reason` | text |  | ''::text |
| `submitted_by` | text | ✓ |  |
| `client_key` | text | ✓ |  |
| `source_order_id` | text | ✓ |  |
| `assignee_member_id` | text | ✓ |  |
| `data_class` | text |  | 'LIVE'::text |
| `version` | integer |  | 1 |
| `created_at` | timestamp with time zone |  | now() |
| `updated_at` | timestamp with time zone |  | now() |
| `reply_due_at` | timestamp with time zone | ✓ |  |
| `offered_fix` | jsonb | ✓ |  |
| `source_rfq_id` | text | ✓ |  |

### `rfq_lines`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `rfq_id` | text |  |  |
| `customer_id` | text |  |  |
| `line_no` | integer |  |  |
| `label` | text |  | ''::text |
| `kind` | text |  |  |
| `plies` | jsonb |  |  |
| `interlayer` | text | ✓ |  |
| `width_mm` | integer |  |  |
| `height_mm` | integer |  |  |
| `qty` | integer |  |  |
| `edge` | text |  |  |
| `holes` | jsonb |  | '[]'::jsonb |
| `notches` | integer |  | 0 |
| `cutouts` | integer |  | 0 |
| `rotation_allowed` | boolean |  | true |
| `note` | text |  | ''::text |

### `quotes`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `rfq_id` | text |  |  |
| `case_no` | text |  |  |
| `customer_id` | text |  |  |
| `revision` | integer |  |  |
| `status` | text |  |  |
| `valid_until` | text | ✓ |  |
| `ship_date` | text | ✓ |  |
| `supply_amount` | integer |  | 0 |
| `vat` | integer |  | 0 |
| `total` | integer |  | 0 |
| `terms` | text |  | ''::text |
| `customer_note` | text |  | ''::text |
| `basis` | text |  | 'STANDALONE'::text |
| `created_by` | text | ✓ |  |
| `approved_by` | text | ✓ |  |
| `approved_at` | timestamp with time zone | ✓ |  |
| `sent_at` | timestamp with time zone | ✓ |  |
| `decided_at` | timestamp with time zone | ✓ |  |
| `decided_by` | text | ✓ |  |
| `decision_note` | text |  | ''::text |
| `data_class` | text |  | 'LIVE'::text |
| `version` | integer |  | 1 |
| `created_at` | timestamp with time zone |  | now() |
| `updated_at` | timestamp with time zone |  | now() |

### `quote_lines`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `quote_id` | text |  |  |
| `customer_id` | text |  |  |
| `rfq_line_id` | text |  |  |
| `line_no` | integer |  |  |
| `description` | text |  |  |
| `qty` | integer |  |  |
| `area_m2` | double precision |  |  |
| `unit_price` | integer |  |  |
| `amount` | integer |  |  |

### `quote_costings`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `quote_id` | text |  |  |
| `engine_version` | text |  |  |
| `input_digest` | text |  |  |
| `factory_config_version` | integer |  |  |
| `cost_params_version` | integer |  |  |
| `input` | jsonb |  |  |
| `result` | jsonb |  |  |
| `verdict` | text |  |  |
| `est_cost` | integer |  |  |
| `est_margin_rate` | double precision |  |  |
| `recommended_price` | integer |  |  |
| `floor_price` | integer |  |  |
| `override` | jsonb | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |

### `orders`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `case_no` | text |  |  |
| `quote_id` | text |  |  |
| `rfq_id` | text |  |  |
| `customer_id` | text |  |  |
| `po_no` | text |  | ''::text |
| `status` | text |  |  |
| `customer_stage` | text |  | 'ORDER_CONFIRMED'::text |
| `priority` | integer |  | 5 |
| `promised_date` | text | ✓ |  |
| `planned_ship_date` | text | ✓ |  |
| `site_name` | text |  | ''::text |
| `ship_to` | text |  | ''::text |
| `supply_amount` | integer |  |  |
| `vat` | integer |  |  |
| `total` | integer |  |  |
| `note` | text |  | ''::text |
| `confirmed_at` | timestamp with time zone |  | now() |
| `confirmed_by` | text | ✓ |  |
| `hold_reason` | text |  | ''::text |
| `status_before_hold` | text | ✓ |  |
| `cancel_reason` | text |  | ''::text |
| `cancelled_at` | timestamp with time zone | ✓ |  |
| `cancelled_by` | text | ✓ |  |
| `status_before_cancel` | text | ✓ |  |
| `cancel_requested` | boolean |  | false |
| `amend_count` | integer |  | 0 |
| `closed_at` | timestamp with time zone | ✓ |  |
| `data_class` | text |  | 'LIVE'::text |
| `version` | integer |  | 1 |
| `created_at` | timestamp with time zone |  | now() |
| `updated_at` | timestamp with time zone |  | now() |
| `kpi_due_date` | text | ✓ |  |
| `due_change_cause` | text | ✓ |  |
| `due_prev` | text | ✓ |  |
| `due_note` | text |  | ''::text |
| `due_changed_at` | timestamp with time zone | ✓ |  |
| `ship_unknown` | boolean |  | false |

### `order_lines`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `order_id` | text |  |  |
| `customer_id` | text |  |  |
| `quote_line_id` | text |  |  |
| `rfq_line_id` | text |  |  |
| `line_no` | integer |  |  |
| `description` | text |  |  |
| `spec` | jsonb |  |  |
| `qty` | integer |  |  |
| `unit_price` | integer |  |  |
| `amount` | integer |  |  |
| `cut_qty` | integer |  | 0 |
| `tempered_qty` | integer |  | 0 |
| `laminated_qty` | integer |  | 0 |
| `passed_qty` | integer |  | 0 |
| `failed_qty` | integer |  | 0 |
| `shipped_qty` | integer |  | 0 |
| `progress` | jsonb |  | '{}'::jsonb |

### `cut_plans`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `plan_no` | text |  |  |
| `material_id` | text |  |  |
| `status` | text |  |  |
| `algorithm` | text |  |  |
| `engine_version` | text |  |  |
| `layout` | jsonb |  |  |
| `metrics` | jsonb |  |  |
| `baseline_metrics` | jsonb | ✓ |  |
| `order_ids` | jsonb |  | '[]'::jsonb |
| `planned_date` | text | ✓ |  |
| `data_class` | text |  | 'LIVE'::text |
| `created_by` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |
| `released_at` | timestamp with time zone | ✓ |  |
| `cut_at` | timestamp with time zone | ✓ |  |
| `cancelled_at` | timestamp with time zone | ✓ |  |
| `version` | integer |  | 1 |
| `cost_metrics` | jsonb |  | '{}'::jsonb |

### `cut_plan_items`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `cut_plan_id` | text |  |  |
| `company_id` | text |  |  |
| `order_line_id` | text |  |  |
| `pieces` | integer |  |  |

### `furnace_loads`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `load_no` | text |  |  |
| `cut_plan_id` | text | ✓ |  |
| `process` | text |  |  |
| `thickness_mm` | integer |  |  |
| `coated` | boolean |  |  |
| `status` | text |  |  |
| `planned_date` | text | ✓ |  |
| `layout` | jsonb |  |  |
| `utilization` | double precision |  |  |
| `cycle_sec` | integer |  |  |
| `data_class` | text |  | 'LIVE'::text |
| `created_at` | timestamp with time zone |  | now() |
| `done_at` | timestamp with time zone | ✓ |  |
| `version` | integer |  | 1 |

### `furnace_load_items`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `load_id` | text |  |  |
| `company_id` | text |  |  |
| `order_line_id` | text |  |  |
| `pieces` | integer |  |  |

### `production_jobs`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `order_id` | text |  |  |
| `stage` | text |  |  |
| `seq` | integer |  |  |
| `planned_start` | text | ✓ |  |
| `planned_end` | text | ✓ |  |
| `work_sec` | integer |  |  |
| `status` | text |  | 'PLANNED'::text |
| `updated_at` | timestamp with time zone |  | now() |

### `production_results`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `order_id` | text |  |  |
| `stage` | text |  |  |
| `lines` | jsonb |  |  |
| `sheets_used` | jsonb |  | '[]'::jsonb |
| `remnants_used` | jsonb |  | '[]'::jsonb |
| `remnants_created` | jsonb |  | '[]'::jsonb |
| `work_minutes` | integer |  | 0 |
| `cut_plan_id` | text | ✓ |  |
| `status` | text |  | 'ACTIVE'::text |
| `corrects_id` | text | ✓ |  |
| `correction_reason` | text |  | ''::text |
| `note` | text |  | ''::text |
| `data_class` | text |  | 'LIVE'::text |
| `recorded_by` | text | ✓ |  |
| `recorded_at` | timestamp with time zone |  | now() |

### `inspections`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `order_id` | text |  |  |
| `lines` | jsonb |  |  |
| `status` | text |  | 'ACTIVE'::text |
| `corrects_id` | text | ✓ |  |
| `correction_reason` | text |  | ''::text |
| `note` | text |  | ''::text |
| `data_class` | text |  | 'LIVE'::text |
| `inspector` | text | ✓ |  |
| `inspected_at` | timestamp with time zone |  | now() |

### `rework_orders`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `order_id` | text |  |  |
| `order_line_id` | text |  |  |
| `inspection_id` | text | ✓ |  |
| `qty` | integer |  |  |
| `defect_type` | text |  |  |
| `cause` | text |  |  |
| `decision` | text |  | 'REMAKE'::text |
| `est_cost` | integer |  | 0 |
| `actual_cost` | integer | ✓ |  |
| `due_impact_days` | integer |  | 0 |
| `status` | text |  | 'OPEN'::text |
| `data_class` | text |  | 'LIVE'::text |
| `created_by` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |
| `closed_at` | timestamp with time zone | ✓ |  |
| `version` | integer |  | 1 |

### `shipments`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `order_id` | text |  |  |
| `customer_id` | text |  |  |
| `shipment_no` | text |  |  |
| `status` | text |  |  |
| `planned_date` | text | ✓ |  |
| `dispatched_at` | timestamp with time zone | ✓ |  |
| `delivered_at` | timestamp with time zone | ✓ |  |
| `vehicle` | text |  | ''::text |
| `driver` | text |  | ''::text |
| `lines` | jsonb |  |  |
| `delivery_cost` | integer | ✓ |  |
| `received_by` | text |  | ''::text |
| `note` | text |  | ''::text |
| `data_class` | text |  | 'LIVE'::text |
| `version` | integer |  | 1 |
| `created_at` | timestamp with time zone |  | now() |

### `invoices`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `order_id` | text |  |  |
| `customer_id` | text |  |  |
| `shipment_id` | text | ✓ |  |
| `invoice_no` | text |  |  |
| `issued_on` | text |  |  |
| `due_on` | text |  |  |
| `supply_amount` | integer |  |  |
| `vat` | integer |  |  |
| `total` | integer |  |  |
| `status` | text |  |  |
| `void_reason` | text |  | ''::text |
| `data_class` | text |  | 'LIVE'::text |
| `version` | integer |  | 1 |
| `created_at` | timestamp with time zone |  | now() |

### `payments`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `invoice_id` | text |  |  |
| `customer_id` | text |  |  |
| `amount` | integer |  |  |
| `paid_on` | text |  |  |
| `method` | text |  | 'TRANSFER'::text |
| `note` | text |  | ''::text |
| `status` | text |  | 'ACTIVE'::text |
| `void_reason` | text |  | ''::text |
| `data_class` | text |  | 'LIVE'::text |
| `created_by` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |

### `order_closeouts`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `order_id` | text |  |  |
| `company_id` | text |  |  |
| `est` | jsonb |  |  |
| `actual` | jsonb |  |  |
| `variance` | jsonb |  |  |
| `est_cost` | integer |  |  |
| `actual_cost` | integer |  |  |
| `data_class` | text |  | 'LIVE'::text |
| `computed_at` | timestamp with time zone |  | now() |
| `recomputed` | integer |  | 0 |

### `calibration_proposals`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `factor` | text |  |  |
| `sample_n` | integer |  |  |
| `ratio_mean` | double precision |  |  |
| `ratio_sd` | double precision |  |  |
| `current_value` | double precision |  |  |
| `proposed_value` | double precision |  |  |
| `status` | text |  | 'PROPOSED'::text |
| `applied_version` | integer | ✓ |  |
| `decided_by` | text | ✓ |  |
| `decided_at` | timestamp with time zone | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |

### `inquiries`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `customer_id` | text |  |  |
| `case_no` | text | ✓ |  |
| `subject` | text |  |  |
| `status` | text |  | 'OPEN'::text |
| `created_by` | text | ✓ |  |
| `data_class` | text |  | 'LIVE'::text |
| `version` | integer |  | 1 |
| `created_at` | timestamp with time zone |  | now() |
| `updated_at` | timestamp with time zone |  | now() |
| `assignee_member_id` | text | ✓ |  |
| `reply_due_at` | timestamp with time zone | ✓ |  |

### `inquiry_messages`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `inquiry_id` | text |  |  |
| `customer_id` | text |  |  |
| `author_member_id` | text | ✓ |  |
| `author_side` | text |  |  |
| `body` | text |  |  |
| `created_at` | timestamp with time zone |  | now() |

### `crm_activities`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `customer_id` | text |  |  |
| `kind` | text |  |  |
| `summary` | text |  |  |
| `due_on` | text | ✓ |  |
| `done_at` | timestamp with time zone | ✓ |  |
| `owner_member_id` | text | ✓ |  |
| `case_no` | text | ✓ |  |
| `data_class` | text |  | 'LIVE'::text |
| `created_by` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |
| `version` | integer |  | 1 |

### `files`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `customer_id` | text | ✓ |  |
| `owner_type` | text |  |  |
| `owner_id` | text |  |  |
| `name` | text |  |  |
| `mime` | text |  |  |
| `size` | integer |  |  |
| `sha256` | text |  |  |
| `data` | bytea |  |  |
| `internal_only` | boolean |  | false |
| `uploaded_by` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |
| `deleted_at` | timestamp with time zone | ✓ |  |
| `deleted_by` | text | ✓ |  |
| `visibility` | text |  | 'CUSTOMER'::text |

### `domain_events`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `seq` | bigint |  |  |
| `company_id` | text |  |  |
| `type` | text |  |  |
| `case_no` | text | ✓ |  |
| `entity_type` | text |  |  |
| `entity_id` | text |  |  |
| `actor_member_id` | text | ✓ |  |
| `actor_role` | text | ✓ |  |
| `customer_id` | text | ✓ |  |
| `payload` | jsonb |  | '{}'::jsonb |
| `data_class` | text |  | 'LIVE'::text |
| `created_at` | timestamp with time zone |  | now() |
| `command` | text | ✓ |  |
| `command_id` | text | ✓ |  |

### `proof_events`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `event_type` | text |  |  |
| `case_no` | text | ✓ |  |
| `trigger` | text |  |  |
| `decision` | text |  |  |
| `decision_method` | text |  |  |
| `why` | text |  |  |
| `human_approval` | text |  | ''::text |
| `action` | text |  |  |
| `result` | text |  | ''::text |
| `kpi` | jsonb |  | '{}'::jsonb |
| `data_source` | text |  |  |
| `user_id` | text | ✓ |  |
| `evidence_class` | text |  |  |
| `status` | text |  | 'OPEN'::text |
| `source_event_seq` | bigint | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |
| `result_confirmed_at` | timestamp with time zone | ✓ |  |
| `entity_type` | text | ✓ |  |
| `entity_id` | text | ✓ |  |
| `command_id` | text | ✓ |  |
| `correlation_id` | text | ✓ |  |
| `outcome` | text |  | 'PENDING'::text |
| `result_event_seq` | bigint | ✓ |  |

### `coach_missions`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `member_id` | text |  |  |
| `day` | text |  |  |
| `kind` | text |  |  |
| `target_type` | text |  |  |
| `target_id` | text |  |  |
| `case_no` | text | ✓ |  |
| `title` | text |  |  |
| `reason` | text |  |  |
| `expected_effect` | text |  |  |
| `route` | text |  |  |
| `verify_event` | text |  |  |
| `status` | text |  | 'SHOWN'::text |
| `shown_at` | timestamp with time zone |  | now() |
| `adopted_at` | timestamp with time zone | ✓ |  |
| `verified_at` | timestamp with time zone | ✓ |  |
| `verify_event_seq` | bigint | ✓ |  |
| `dismissed_reason` | text |  | ''::text |
| `data_class` | text |  | 'LIVE'::text |
| `result_status` | text | ✓ |  |
| `result_at` | timestamp with time zone | ✓ |  |
| `result_note` | text |  | ''::text |
| `result_event_seq` | bigint | ✓ |  |

### `kpi_baselines`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `kpi_key` | text |  |  |
| `period_from` | text |  |  |
| `period_to` | text |  |  |
| `value` | double precision |  |  |
| `sample_n` | integer |  |  |
| `method` | text |  |  |
| `source` | text |  |  |
| `data_class` | text |  | 'LIVE'::text |
| `recorded_by` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |
| `scope` | text |  | 'ALL'::text |

### `import_batches`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `kind` | text |  |  |
| `file_name` | text |  | ''::text |
| `status` | text |  | 'DONE'::text |
| `rows_total` | integer |  |  |
| `rows_created` | integer |  |  |
| `rows_skipped` | integer |  |  |
| `entity_ids` | jsonb |  | '[]'::jsonb |
| `report` | jsonb |  | '{}'::jsonb |
| `data_class` | text |  | 'LIVE'::text |
| `created_by` | text | ✓ |  |
| `created_at` | timestamp with time zone |  | now() |
| `reverted_by` | text | ✓ |  |
| `reverted_at` | timestamp with time zone | ✓ |  |
| `revert_reason` | text |  | ''::text |
| `version` | integer |  | 1 |
| `content_hash` | text | ✓ |  |

### `file_access_log`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `seq` | bigint |  |  |
| `company_id` | text |  |  |
| `file_id` | text |  |  |
| `member_id` | text | ✓ |  |
| `actor_role` | text |  |  |
| `via` | text |  |  |
| `at` | timestamp with time zone |  | now() |

### `evidence_processed`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `company_id` | text |  |  |
| `seq` | bigint |  |  |
| `processed_at` | timestamp with time zone |  | now() |

### `ai_action_log`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `seq` | bigint |  |  |
| `company_id` | text |  |  |
| `member_id` | text | ✓ |  |
| `actor_role` | text |  |  |
| `action_id` | text |  |  |
| `target_id` | text | ✓ |  |
| `mode` | text |  |  |
| `outcome` | text |  |  |
| `data_class` | text |  | 'LIVE'::text |
| `at` | timestamp with time zone |  | now() |
| `run_id` | text | ✓ |  |
| `chosen` | text | ✓ |  |
| `chosen_at` | timestamp with time zone | ✓ |  |

### `improvement_actions`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `cause` | text |  |  |
| `defect_type` | text | ✓ |  |
| `title` | text |  |  |
| `detail` | text |  | ''::text |
| `started_on` | text |  |  |
| `ended_on` | text | ✓ |  |
| `status` | text |  | 'ACTIVE'::text |
| `decision_note` | text |  | ''::text |
| `owner_member_id` | text | ✓ |  |
| `decided_by` | text | ✓ |  |
| `decided_at` | timestamp with time zone | ✓ |  |
| `data_class` | text |  | 'LIVE'::text |
| `created_by` | text | ✓ |  |
| `version` | integer |  | 1 |
| `created_at` | timestamp with time zone |  | now() |
| `updated_at` | timestamp with time zone |  | now() |

### `sheet_orders`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `sku_id` | text |  |  |
| `supplier` | text |  | ''::text |
| `qty` | integer |  |  |
| `received_qty` | integer |  | 0 |
| `ordered_on` | text |  |  |
| `expected_on` | text |  |  |
| `status` | text |  | 'ORDERED'::text |
| `note` | text |  | ''::text |
| `data_class` | text |  | 'LIVE'::text |
| `created_by` | text | ✓ |  |
| `version` | integer |  | 1 |
| `created_at` | timestamp with time zone |  | now() |
| `updated_at` | timestamp with time zone |  | now() |

### `notifications`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `id` | text |  |  |
| `company_id` | text |  |  |
| `audience` | text |  |  |
| `customer_id` | text | ✓ |  |
| `kind` | text |  |  |
| `title` | text |  |  |
| `body` | text |  | ''::text |
| `href` | text |  |  |
| `case_no` | text | ✓ |  |
| `assignee_member_id` | text | ✓ |  |
| `actor_member_id` | text | ✓ |  |
| `urgent` | boolean |  | false |
| `data_class` | text |  | 'LIVE'::text |
| `created_at` | timestamp with time zone |  | now() |

### `notification_reads`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `company_id` | text |  |  |
| `member_id` | text |  |  |
| `notification_id` | text |  |  |
| `read_at` | timestamp with time zone |  | now() |

### `audit_log`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `seq` | bigint |  |  |
| `company_id` | text |  |  |
| `at` | timestamp with time zone |  | now() |
| `actor_member_id` | text | ✓ |  |
| `actor_role` | text | ✓ |  |
| `command` | text |  |  |
| `entity_type` | text |  |  |
| `entity_id` | text |  |  |
| `case_no` | text | ✓ |  |
| `before` | jsonb | ✓ |  |
| `after` | jsonb | ✓ |  |
| `request_id` | text | ✓ |  |
| `idem_key` | text | ✓ |  |

### `command_log`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `company_id` | text |  |  |
| `idem_key` | text |  |  |
| `member_id` | text |  |  |
| `command` | text |  |  |
| `request_hash` | text |  |  |
| `response` | jsonb |  |  |
| `created_at` | timestamp with time zone |  | now() |

### `error_log`

| 열 | 형식 | 비어도 됨 | 기본값 |
|---|---|:-:|---|
| `seq` | bigint |  |  |
| `company_id` | text | ✓ |  |
| `at` | timestamp with time zone |  | now() |
| `source` | text |  |  |
| `message` | text |  |  |
| `detail` | jsonb |  | '{}'::jsonb |
<!-- /GEN:tables -->
