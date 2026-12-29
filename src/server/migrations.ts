/**
 * 운영 DB 스키마 (Postgres · Supabase / 로컬·테스트는 PGlite) — 앱이 처음 DB에 연결할 때 자동 적용 (적용 이력: schema_migrations)
 * `npm run db:sql` → supabase/migrations/ 용 SQL 출력 (단위 테스트로 일치 확인)
 *
 * 보안 설계 (DECISIONS D-07):
 * - 모든 표에 RLS를 켠다. 정책은 비특권 역할 `hb_app` 에만 둔다 → Supabase 공개 API(anon/authenticated)는 정책이 없어 0행.
 * - 일반 요청은 트랜잭션마다 `SET LOCAL ROLE hb_app` + app.company_id / app.role / app.customer_id / app.member_id 를 고정하고 실행한다.
 *   · 모든 표: 같은 회사(company_id) 행만
 *   · 거래처 역할: 자기 거래처(customer_id) 행만, 내부 전용 표(원가 계산 스냅샷·원가/제조조건 설정·배치·적재·재고·실적·감사 등)는 0행
 *   · 생산 담당: 견적 원가 스냅샷·청구·입금 표 0행 (판매가·마진은 서버 DTO에서도 제외)
 * - 로그인·최초 설정·마이그레이션·백업/복원 같은 시스템 경로만 소유자 권한으로 실행한다 (src/server/system.ts).
 * - audit_log 는 hb_app 에서 UPDATE/DELETE 권한을 회수 → 앱으로는 수정·삭제 불가 (추가만).
 * - 금액은 원 단위 integer(건당 21억 미만), 날짜(YYYY-MM-DD)는 text, 시각은 timestamptz.
 */
import type { Tx } from "./sql";

const DATE = (col: string, nullable = true) => `${col} text${nullable ? "" : " not null"} check (${col} is null or ${col} ~ '^\\d{4}-\\d{2}-\\d{2}$')`;
const DC = `data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE'))`;

/** 거래처 역할이 볼 수 있는 표 (customer_id 열로 범위 제한) */
export const CUSTOMER_SCOPED = ["customers", "customer_contacts", "rfqs", "rfq_lines", "quotes", "quote_lines", "orders", "order_lines", "shipments", "invoices", "payments", "inquiries", "inquiry_messages", "files", "notifications"];
/** 거래처 역할이 읽지 못하는 내부 전용 표 (쓰기는 표별 정책) */
export const INTERNAL_ONLY = [
  "quote_costings",
  "factory_configs",
  "cost_params",
  "sheet_skus",
  "sheet_lots",
  "inventory_moves",
  "remnants",
  "cut_plans",
  "cut_plan_items",
  "furnace_loads",
  "furnace_load_items",
  "production_jobs",
  "production_results",
  "inspections",
  "rework_orders",
  "order_closeouts",
  "calibration_proposals",
  "crm_activities",
  "equipment",
  "equipment_events",
  "proof_events",
  "coach_missions",
  "kpi_baselines",
  "import_batches",
  "file_access_log",
  "evidence_processed",
  "ai_action_log",
  "improvement_actions",
  "sheet_orders",
  "audit_log",
  "domain_events",
];
/** 생산 담당이 읽지 못하는 표 (판매 금액·마진) */
export const NO_PRODUCTION = ["quote_costings", "invoices", "payments", "cost_params"];
/** 거래처 명령이 추가(INSERT)할 수 있는 내부 전용 표 — 읽기는 불가 */
export const CUSTOMER_APPEND = ["audit_log", "domain_events"];

/** 014에서 생긴 base_source 채우기 — 이전 백업을 복원할 때도 같은 규칙을 쓴다 */
export const COST_BASE_BACKFILL = [
  `update cost_params set base_source = source where base_source is null and source <> 'CALIBRATION'`,
  `update cost_params c set base_source = coalesce((select p.source from cost_params p where p.company_id = c.company_id and p.version_no < c.version_no and p.source <> 'CALIBRATION' order by p.version_no desc limit 1), 'DEMO_DEFAULT') where c.base_source is null`,
];

export const MIGRATIONS: { name: string; sql: string }[] = [
  {
    name: "001_core",
    sql: `
create table if not exists system_meta (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
create table if not exists companies (
  id text primary key,
  company_id text generated always as (id) stored,
  name text not null,
  biz_no text not null default '',
  info jsonb not null default '{}'::jsonb,
  settings jsonb not null default '{}'::jsonb,
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists customers (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  customer_id text generated always as (id) stored,
  code text not null,
  name text not null,
  segment text not null default 'ETC' check (segment in ('WINDOW','CONSTRUCTION','INTERIOR','INSTALLER','DISTRIBUTOR','ETC')),
  biz_no text not null default '',
  phone text not null default '',
  email text not null default '',
  address text not null default '',
  region text not null default '',
  grade text not null default 'B',
  status text not null default 'ACTIVE' check (status in ('ACTIVE','PROSPECT','INACTIVE')),
  payment_terms_days integer not null default 30,
  owner_member_id text,
  note text not null default '',
  ${DC},
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, code)
);
create table if not exists customer_contacts (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  customer_id text not null references customers(id) on delete cascade,
  name text not null,
  phone text not null default '',
  email text not null default '',
  position text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists members (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  email text not null unique,
  name text not null,
  title text not null default '',
  role text not null check (role in ('ceo','office','production','customer')),
  customer_id text references customers(id),
  password_hash text not null,
  active boolean not null default true,
  must_change_password boolean not null default false,
  failed_logins integer not null default 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  ${DC},
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((role = 'customer') = (customer_id is not null))
);
create index if not exists members_company on members(company_id);
create table if not exists sessions (
  token_hash text primary key,
  member_id text not null references members(id) on delete cascade,
  company_id text not null references companies(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen_at timestamptz not null default now(),
  user_agent text not null default ''
);
create index if not exists sessions_member on sessions(member_id);
create table if not exists counters (
  company_id text not null references companies(id) on delete cascade,
  key text not null,
  value integer not null default 0,
  primary key (company_id, key)
);

create table if not exists materials (
  id text not null,
  company_id text not null references companies(id) on delete cascade,
  code text not null,
  name text not null,
  base text not null,
  thickness_mm integer not null check (thickness_mm > 0),
  coated boolean not null default false,
  active boolean not null default true,
  primary key (company_id, id)
);
create table if not exists sheet_skus (
  id text not null,
  company_id text not null references companies(id) on delete cascade,
  material_id text not null,
  width_mm integer not null check (width_mm > 0),
  height_mm integer not null check (height_mm > 0),
  unit_cost integer not null check (unit_cost >= 0),
  active boolean not null default true,
  primary key (company_id, id),
  foreign key (company_id, material_id) references materials(company_id, id)
);
create table if not exists factory_configs (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  version_no integer not null,
  status text not null check (status in ('HYPOTHESIS','CONFIRMED')),
  config jsonb not null,
  active boolean not null default false,
  note text not null default '',
  created_by text,
  created_at timestamptz not null default now(),
  unique (company_id, version_no)
);
create table if not exists cost_params (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  version_no integer not null,
  source text not null check (source in ('DEMO_DEFAULT','MANUAL','CALIBRATION')),
  params jsonb not null,
  active boolean not null default false,
  note text not null default '',
  created_by text,
  created_at timestamptz not null default now(),
  unique (company_id, version_no)
);
create table if not exists equipment (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  code text not null,
  name text not null,
  stage text not null,
  spec jsonb not null default '{}'::jsonb,
  status text not null default 'ACTIVE',
  config_status text not null default 'HYPOTHESIS' check (config_status in ('HYPOTHESIS','CONFIRMED')),
  external_ref text not null default '',
  created_at timestamptz not null default now()
);
create table if not exists equipment_events (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  equipment_id text not null references equipment(id) on delete cascade,
  at timestamptz not null,
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  source text not null default 'MANUAL'
);

create table if not exists sheet_lots (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  sku_id text not null,
  lot_no text not null,
  supplier text not null default '',
  ${DATE("received_on", false)},
  qty_received integer not null check (qty_received > 0),
  unit_cost integer not null check (unit_cost >= 0),
  ${DC},
  created_by text,
  created_at timestamptz not null default now(),
  unique (company_id, lot_no),
  foreign key (company_id, sku_id) references sheet_skus(company_id, id)
);
create table if not exists inventory_moves (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  sku_id text not null,
  lot_id text references sheet_lots(id),
  kind text not null check (kind in ('RECEIPT','RESERVE','RELEASE','CONSUME','ADJUST')),
  d_on_hand integer not null,
  d_reserved integer not null,
  ref_type text not null default '',
  ref_id text not null default '',
  note text not null default '',
  ${DC},
  created_by text,
  created_at timestamptz not null default now(),
  foreign key (company_id, sku_id) references sheet_skus(company_id, id)
);
create index if not exists inventory_moves_sku on inventory_moves(company_id, sku_id);
create table if not exists remnants (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  material_id text not null,
  width_mm integer not null check (width_mm > 0),
  height_mm integer not null check (height_mm > 0),
  status text not null default 'AVAILABLE' check (status in ('AVAILABLE','RESERVED','CONSUMED','SCRAPPED')),
  source_plan_id text,
  reserved_plan_id text,
  location text not null default '',
  ${DC},
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status <> 'RESERVED' or reserved_plan_id is not null),
  check (status <> 'AVAILABLE' or reserved_plan_id is null)
);
create index if not exists remnants_mat on remnants(company_id, material_id, status);

create table if not exists rfqs (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  case_no text not null,
  customer_id text not null references customers(id),
  channel text not null check (channel in ('PORTAL','PHONE','EMAIL','KAKAO','VISIT','FAX')),
  status text not null check (status in ('SUBMITTED','IN_REVIEW','QUOTED','CHANGE_REQUESTED','CONVERTED','DECLINED','WITHDRAWN','EXPIRED')),
  site_name text not null default '',
  ship_to text not null default '',
  ${DATE("requested_date")},
  target_price integer check (target_price is null or target_price > 0),
  raw_price jsonb not null default '{}'::jsonb,
  include_delivery boolean not null default true,
  note text not null default '',
  decline_reason text not null default '',
  submitted_by text references members(id),
  client_key text,
  source_order_id text,
  assignee_member_id text,
  ${DC},
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, case_no),
  unique (company_id, client_key)
);
create index if not exists rfqs_customer on rfqs(company_id, customer_id);
create table if not exists rfq_lines (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  rfq_id text not null references rfqs(id) on delete cascade,
  customer_id text not null references customers(id),
  line_no integer not null,
  label text not null default '',
  kind text not null check (kind in ('TEMPERED','HEAT_STRENGTHENED','LAMINATED')),
  plies jsonb not null,
  interlayer text,
  width_mm integer not null,
  height_mm integer not null,
  qty integer not null,
  edge text not null check (edge in ('SEAMED','FLAT_POLISH','PENCIL_POLISH')),
  holes jsonb not null default '[]'::jsonb,
  notches integer not null default 0,
  cutouts integer not null default 0,
  rotation_allowed boolean not null default true,
  note text not null default '',
  unique (rfq_id, line_no)
);

create table if not exists quotes (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  rfq_id text not null references rfqs(id),
  case_no text not null,
  customer_id text not null references customers(id),
  revision integer not null,
  status text not null check (status in ('DRAFT','APPROVED','SENT','ACCEPTED','ORDERED','CHANGE_REQUESTED','REJECTED','EXPIRED','SUPERSEDED','VOID')),
  ${DATE("valid_until")},
  ${DATE("ship_date")},
  supply_amount integer not null default 0,
  vat integer not null default 0,
  total integer not null default 0,
  terms text not null default '',
  customer_note text not null default '',
  basis text not null default 'STANDALONE',
  created_by text,
  approved_by text,
  approved_at timestamptz,
  sent_at timestamptz,
  decided_at timestamptz,
  decided_by text,
  decision_note text not null default '',
  ${DC},
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (rfq_id, revision)
);
create index if not exists quotes_customer on quotes(company_id, customer_id);
create table if not exists quote_lines (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  quote_id text not null references quotes(id) on delete cascade,
  customer_id text not null references customers(id),
  rfq_line_id text not null references rfq_lines(id),
  line_no integer not null,
  description text not null,
  qty integer not null,
  area_m2 double precision not null,
  unit_price integer not null,
  amount integer not null
);
create table if not exists quote_costings (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  quote_id text not null unique references quotes(id) on delete cascade,
  engine_version text not null,
  input_digest text not null,
  factory_config_version integer not null,
  cost_params_version integer not null,
  input jsonb not null,
  result jsonb not null,
  verdict text not null check (verdict in ('RECOMMEND','CONDITIONAL','REVIEW','BLOCKED')),
  est_cost integer not null,
  est_margin_rate double precision not null,
  recommended_price integer not null,
  floor_price integer not null,
  override jsonb,
  created_at timestamptz not null default now()
);

create table if not exists orders (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  case_no text not null,
  quote_id text not null unique references quotes(id),
  rfq_id text not null references rfqs(id),
  customer_id text not null references customers(id),
  po_no text not null default '',
  status text not null check (status in ('CONFIRMED','SCHEDULED','IN_PRODUCTION','READY_TO_SHIP','PARTIALLY_SHIPPED','SHIPPED','CLOSED','ON_HOLD','CANCELLED')),
  customer_stage text not null default 'ORDER_CONFIRMED',
  priority integer not null default 5,
  ${DATE("promised_date")},
  ${DATE("planned_ship_date")},
  site_name text not null default '',
  ship_to text not null default '',
  supply_amount integer not null,
  vat integer not null,
  total integer not null,
  note text not null default '',
  confirmed_at timestamptz not null default now(),
  confirmed_by text,
  hold_reason text not null default '',
  status_before_hold text,
  cancel_reason text not null default '',
  cancelled_at timestamptz,
  cancelled_by text,
  status_before_cancel text,
  cancel_requested boolean not null default false,
  amend_count integer not null default 0,
  closed_at timestamptz,
  ${DC},
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, case_no)
);
create index if not exists orders_customer on orders(company_id, customer_id);
create index if not exists orders_status on orders(company_id, status);
create table if not exists order_lines (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  order_id text not null references orders(id) on delete cascade,
  customer_id text not null references customers(id),
  quote_line_id text not null references quote_lines(id),
  rfq_line_id text not null references rfq_lines(id),
  line_no integer not null,
  description text not null,
  spec jsonb not null,
  qty integer not null check (qty > 0),
  unit_price integer not null,
  amount integer not null,
  cut_qty integer not null default 0,
  tempered_qty integer not null default 0,
  laminated_qty integer not null default 0,
  passed_qty integer not null default 0,
  failed_qty integer not null default 0,
  shipped_qty integer not null default 0,
  unique (order_id, line_no),
  check (shipped_qty <= passed_qty)
);

create table if not exists cut_plans (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  plan_no text not null,
  material_id text not null,
  status text not null check (status in ('PLANNED','RELEASED','CUT','CANCELLED')),
  algorithm text not null,
  engine_version text not null,
  layout jsonb not null,
  metrics jsonb not null,
  baseline_metrics jsonb,
  order_ids jsonb not null default '[]'::jsonb,
  ${DATE("planned_date")},
  ${DC},
  created_by text,
  created_at timestamptz not null default now(),
  released_at timestamptz,
  cut_at timestamptz,
  cancelled_at timestamptz,
  version integer not null default 1,
  unique (company_id, plan_no)
);
create table if not exists cut_plan_items (
  cut_plan_id text not null references cut_plans(id) on delete cascade,
  company_id text not null references companies(id) on delete cascade,
  order_line_id text not null references order_lines(id),
  pieces integer not null,
  primary key (cut_plan_id, order_line_id)
);
create table if not exists furnace_loads (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  load_no text not null,
  cut_plan_id text references cut_plans(id),
  process text not null check (process in ('TEMPER','HS')),
  thickness_mm integer not null,
  coated boolean not null,
  status text not null check (status in ('PLANNED','DONE','CANCELLED')),
  ${DATE("planned_date")},
  layout jsonb not null,
  utilization double precision not null,
  cycle_sec integer not null,
  ${DC},
  created_at timestamptz not null default now(),
  done_at timestamptz,
  version integer not null default 1,
  unique (company_id, load_no)
);
create table if not exists furnace_load_items (
  load_id text not null references furnace_loads(id) on delete cascade,
  company_id text not null references companies(id) on delete cascade,
  order_line_id text not null references order_lines(id),
  pieces integer not null,
  primary key (load_id, order_line_id)
);
create table if not exists production_jobs (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  order_id text not null references orders(id) on delete cascade,
  stage text not null,
  seq integer not null,
  ${DATE("planned_start")},
  ${DATE("planned_end")},
  work_sec integer not null,
  status text not null default 'PLANNED' check (status in ('PLANNED','IN_PROGRESS','DONE','CANCELLED')),
  updated_at timestamptz not null default now(),
  unique (order_id, stage)
);
create table if not exists production_results (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  order_id text not null references orders(id),
  stage text not null,
  lines jsonb not null,
  sheets_used jsonb not null default '[]'::jsonb,
  remnants_used jsonb not null default '[]'::jsonb,
  remnants_created jsonb not null default '[]'::jsonb,
  work_minutes integer not null default 0,
  cut_plan_id text,
  status text not null default 'ACTIVE' check (status in ('ACTIVE','SUPERSEDED','VOID')),
  corrects_id text references production_results(id),
  correction_reason text not null default '',
  note text not null default '',
  ${DC},
  recorded_by text,
  recorded_at timestamptz not null default now()
);
create index if not exists production_results_order on production_results(company_id, order_id);
create table if not exists inspections (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  order_id text not null references orders(id),
  lines jsonb not null,
  status text not null default 'ACTIVE' check (status in ('ACTIVE','SUPERSEDED','VOID')),
  corrects_id text references inspections(id),
  correction_reason text not null default '',
  note text not null default '',
  ${DC},
  inspector text,
  inspected_at timestamptz not null default now()
);
create table if not exists rework_orders (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  order_id text not null references orders(id),
  order_line_id text not null references order_lines(id),
  inspection_id text references inspections(id),
  qty integer not null check (qty > 0),
  defect_type text not null,
  cause text not null,
  decision text not null default 'REMAKE' check (decision in ('REMAKE','REPAIR','SCRAP')),
  est_cost integer not null default 0,
  actual_cost integer,
  due_impact_days integer not null default 0,
  status text not null default 'OPEN' check (status in ('OPEN','IN_PROGRESS','DONE','CANCELLED')),
  ${DC},
  created_by text,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  version integer not null default 1
);

create table if not exists shipments (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  order_id text not null references orders(id),
  customer_id text not null references customers(id),
  shipment_no text not null,
  status text not null check (status in ('PLANNED','DISPATCHED','DELIVERED','CANCELLED')),
  ${DATE("planned_date")},
  dispatched_at timestamptz,
  delivered_at timestamptz,
  vehicle text not null default '',
  driver text not null default '',
  lines jsonb not null,
  delivery_cost integer,
  received_by text not null default '',
  note text not null default '',
  ${DC},
  version integer not null default 1,
  created_at timestamptz not null default now(),
  unique (company_id, shipment_no)
);
create table if not exists invoices (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  order_id text not null references orders(id),
  customer_id text not null references customers(id),
  shipment_id text references shipments(id),
  invoice_no text not null,
  ${DATE("issued_on", false)},
  ${DATE("due_on", false)},
  supply_amount integer not null,
  vat integer not null,
  total integer not null,
  status text not null check (status in ('ISSUED','PARTIALLY_PAID','PAID','VOID')),
  void_reason text not null default '',
  ${DC},
  version integer not null default 1,
  created_at timestamptz not null default now(),
  unique (company_id, invoice_no)
);
create table if not exists payments (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  invoice_id text not null references invoices(id),
  customer_id text not null references customers(id),
  amount integer not null check (amount > 0),
  ${DATE("paid_on", false)},
  method text not null default 'TRANSFER',
  note text not null default '',
  status text not null default 'ACTIVE' check (status in ('ACTIVE','VOID')),
  void_reason text not null default '',
  ${DC},
  created_by text,
  created_at timestamptz not null default now()
);
create table if not exists order_closeouts (
  order_id text primary key references orders(id) on delete cascade,
  company_id text not null references companies(id) on delete cascade,
  est jsonb not null,
  actual jsonb not null,
  variance jsonb not null,
  est_cost integer not null,
  actual_cost integer not null,
  ${DC},
  computed_at timestamptz not null default now(),
  recomputed integer not null default 0
);
create table if not exists calibration_proposals (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  factor text not null,
  sample_n integer not null,
  ratio_mean double precision not null,
  ratio_sd double precision not null,
  current_value double precision not null,
  proposed_value double precision not null,
  status text not null default 'PROPOSED' check (status in ('PROPOSED','APPLIED','DISMISSED')),
  applied_version integer,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists inquiries (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  customer_id text not null references customers(id),
  case_no text,
  subject text not null,
  status text not null default 'OPEN' check (status in ('OPEN','ANSWERED','CLOSED')),
  created_by text,
  ${DC},
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists inquiry_messages (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  inquiry_id text not null references inquiries(id) on delete cascade,
  customer_id text not null references customers(id),
  author_member_id text,
  author_side text not null check (author_side in ('CUSTOMER','STAFF')),
  body text not null,
  created_at timestamptz not null default now()
);
create table if not exists crm_activities (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  customer_id text not null references customers(id),
  kind text not null check (kind in ('CALL','VISIT','EMAIL','MEETING','NOTE','FOLLOWUP')),
  summary text not null,
  ${DATE("due_on")},
  done_at timestamptz,
  owner_member_id text,
  case_no text,
  ${DC},
  created_by text,
  created_at timestamptz not null default now(),
  version integer not null default 1
);

create table if not exists files (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  customer_id text references customers(id),
  owner_type text not null check (owner_type in ('RFQ','ORDER','INSPECTION','INQUIRY','SHIPMENT')),
  owner_id text not null,
  name text not null,
  mime text not null,
  size integer not null check (size > 0),
  sha256 text not null,
  data bytea not null,
  internal_only boolean not null default false,
  uploaded_by text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by text
);
create index if not exists files_owner on files(company_id, owner_type, owner_id);

create table if not exists domain_events (
  seq bigint generated always as identity primary key,
  company_id text not null references companies(id) on delete cascade,
  type text not null,
  case_no text,
  entity_type text not null,
  entity_id text not null,
  actor_member_id text,
  actor_role text,
  customer_id text,
  payload jsonb not null default '{}'::jsonb,
  ${DC},
  created_at timestamptz not null default now()
);
create index if not exists domain_events_type on domain_events(company_id, type, created_at);
create index if not exists domain_events_case on domain_events(company_id, case_no);
create table if not exists proof_events (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  event_type text not null,
  case_no text,
  trigger text not null,
  decision text not null,
  decision_method text not null,
  why text not null,
  human_approval text not null default '',
  action text not null,
  result text not null default '',
  kpi jsonb not null default '{}'::jsonb,
  data_source text not null,
  user_id text,
  evidence_class text not null check (evidence_class in ('LIVE_VERIFIED','LIVE','DEMO','TEST','PRACTICE','MIGRATED','SIMULATION','REPLAY_TEST','CANCELLED','UNKNOWN')),
  status text not null default 'OPEN' check (status in ('OPEN','RESULT_CONFIRMED','CANCELLED')),
  source_event_seq bigint,
  created_at timestamptz not null default now(),
  result_confirmed_at timestamptz
);
create table if not exists coach_missions (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  member_id text not null references members(id) on delete cascade,
  ${DATE("day", false)},
  kind text not null,
  target_type text not null,
  target_id text not null,
  case_no text,
  title text not null,
  reason text not null,
  expected_effect text not null,
  route text not null,
  verify_event text not null,
  status text not null default 'SHOWN' check (status in ('SHOWN','ADOPTED','VERIFIED','EXPIRED','DISMISSED')),
  shown_at timestamptz not null default now(),
  adopted_at timestamptz,
  verified_at timestamptz,
  verify_event_seq bigint,
  dismissed_reason text not null default '',
  ${DC},
  unique (member_id, day, kind, target_id)
);
create table if not exists kpi_baselines (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  kpi_key text not null,
  ${DATE("period_from", false)},
  ${DATE("period_to", false)},
  value double precision not null,
  sample_n integer not null,
  method text not null,
  source text not null,
  ${DC},
  recorded_by text,
  created_at timestamptz not null default now()
);

create table if not exists audit_log (
  seq bigint generated always as identity primary key,
  company_id text not null references companies(id) on delete cascade,
  at timestamptz not null default now(),
  actor_member_id text,
  actor_role text,
  command text not null,
  entity_type text not null,
  entity_id text not null,
  case_no text,
  before jsonb,
  after jsonb,
  request_id text,
  idem_key text
);
create index if not exists audit_entity on audit_log(company_id, entity_type, entity_id);
create table if not exists command_log (
  company_id text not null references companies(id) on delete cascade,
  idem_key text not null,
  member_id text not null,
  command text not null,
  request_hash text not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  primary key (company_id, idem_key)
);
create table if not exists error_log (
  seq bigint generated always as identity primary key,
  company_id text,
  at timestamptz not null default now(),
  source text not null,
  message text not null,
  detail jsonb not null default '{}'::jsonb
)
`,
  },
  {
    // 원가 설정 출처에 '실제 원가표 확인(COST_TABLE)' 추가 — 수기 수정(MANUAL)과 구분
    name: "002_cost_source",
    sql: `
alter table cost_params drop constraint if exists cost_params_source_check;
alter table cost_params add constraint cost_params_source_check check (source in ('DEMO_DEFAULT','MANUAL','COST_TABLE','CALIBRATION'))
`,
  },
  {
    // v5.0 고객 요청 자동 배정: 담당자·회신 기한 (요청·문의)
    name: "003_request_routing",
    sql: `
alter table rfqs add column if not exists reply_due_at timestamptz;
alter table inquiries add column if not exists assignee_member_id text;
alter table inquiries add column if not exists reply_due_at timestamptz;
create index if not exists rfqs_assignee on rfqs(company_id, assignee_member_id, status);
create index if not exists inquiries_assignee on inquiries(company_id, assignee_member_id, status)
`,
  },
  {
    // v5.0 운영 자료 이관: 묶음 기록(무엇을 언제 누가 넣었는지 · 되돌리기)
    name: "004_import_batches",
    sql: `
create table if not exists import_batches (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  kind text not null check (kind in ('CUSTOMERS','SHEET_STOCK','REMNANTS')),
  file_name text not null default '',
  status text not null default 'DONE' check (status in ('DONE','REVERTED')),
  rows_total integer not null check (rows_total >= 0),
  rows_created integer not null check (rows_created >= 0),
  rows_skipped integer not null check (rows_skipped >= 0),
  entity_ids jsonb not null default '[]'::jsonb,
  report jsonb not null default '{}'::jsonb,
  ${DC},
  created_by text,
  created_at timestamptz not null default now(),
  reverted_by text,
  reverted_at timestamptz,
  revert_reason text not null default '',
  version integer not null default 1
);
create index if not exists import_batches_company on import_batches(company_id, created_at)
`,
  },
  {
    // 영업·생산 역할 원가 차단: 생산계획의 원가 지표를 별도 열(대표 전용)로 분리
    name: "005_plan_cost_metrics",
    sql: `
alter table cut_plans add column if not exists cost_metrics jsonb not null default '{}'::jsonb;
update cut_plans set cost_metrics = jsonb_build_object('newSheetCost', coalesce(metrics->'newSheetCost', '0'::jsonb), 'baselineNewSheetCost', coalesce(baseline_metrics->'newSheetCost', 'null'::jsonb)), metrics = metrics - 'newSheetCost', baseline_metrics = case when baseline_metrics is null then null else baseline_metrics - 'newSheetCost' end where metrics ? 'newSheetCost';
update cut_plans set layout = (select coalesce(jsonb_agg(e - 'unitCost'), '[]'::jsonb) from jsonb_array_elements(layout) e) where jsonb_typeof(layout) = 'array' and exists (select 1 from jsonb_array_elements(layout) e where e ? 'unitCost');
update production_results set sheets_used = (select coalesce(jsonb_agg(case when jsonb_typeof(u->'lots') = 'array' then jsonb_set(u, '{lots}', coalesce((select jsonb_agg(l - 'unitCost') from jsonb_array_elements(u->'lots') l), '[]'::jsonb)) else u end), '[]'::jsonb) from jsonb_array_elements(sheets_used) u) where jsonb_typeof(sheets_used) = 'array' and sheets_used::text like '%unitCost%';
update quote_costings set override = override - 'marginRate' where override is not null and jsonb_typeof(override) = 'object' and override ? 'marginRate'
`,
  },
  {
    // 첨부 공개 범위(거래처 공유 · 내부 · 대표 전용) + 내려받기 기록(누가·언제·어떤 경로로)
    name: "006_file_access",
    sql: `
alter table files add column if not exists visibility text not null default 'CUSTOMER';
alter table files drop constraint if exists files_visibility_check;
alter table files add constraint files_visibility_check check (visibility in ('CUSTOMER','INTERNAL','CEO'));
update files set visibility = 'INTERNAL' where internal_only and visibility = 'CUSTOMER';
create table if not exists file_access_log (
  seq bigint generated always as identity primary key,
  company_id text not null references companies(id) on delete cascade,
  file_id text not null,
  member_id text,
  actor_role text not null,
  via text not null check (via in ('SESSION','LINK','LINK_ISSUED')),
  at timestamptz not null default now()
);
create index if not exists file_access_file on file_access_log(company_id, file_id, at)
`,
  },
  {
    // 주문 줄 재질별 진행 수량 (접합 유리의 서로 다른 판 재질 · 공정별 불량 구분) — lineQty 계산 결과 저장
    name: "007_line_progress",
    sql: `
alter table order_lines add column if not exists progress jsonb not null default '{}'::jsonb;
alter table order_lines drop constraint if exists order_lines_qty_nonneg;
alter table order_lines add constraint order_lines_qty_nonneg check (cut_qty >= 0 and tempered_qty >= 0 and laminated_qty >= 0 and passed_qty >= 0 and failed_qty >= 0 and shipped_qty >= 0 and shipped_qty <= qty)
`,
  },
  {
    // v5.0 §7 추적성: 업무 이벤트에 명령 이름·요청 번호, Proof Event에 대상·명령·연결 ID·결과 판정,
    // AX 코치 추천에 결과 단계(노출 → 채택 → 실행 → 결과)
    name: "008_proof_trace",
    sql: `
alter table domain_events add column if not exists command text;
alter table domain_events add column if not exists command_id text;
alter table proof_events add column if not exists entity_type text;
alter table proof_events add column if not exists entity_id text;
alter table proof_events add column if not exists command_id text;
alter table proof_events add column if not exists correlation_id text;
alter table proof_events add column if not exists outcome text not null default 'PENDING';
alter table proof_events add column if not exists result_event_seq bigint;
alter table proof_events drop constraint if exists proof_events_outcome_check;
alter table proof_events add constraint proof_events_outcome_check check (outcome in ('PENDING','SUCCESS','PARTIAL','FAILURE','RECORDED','CANCELLED'));
update proof_events p set entity_type = e.entity_type, entity_id = e.entity_id from domain_events e where e.seq = p.source_event_seq and p.entity_id is null;
update proof_events set correlation_id = case_no where correlation_id is null;
update proof_events set outcome = case
  when evidence_class = 'CANCELLED' then 'CANCELLED'
  when status = 'OPEN' then 'PENDING'
  when event_type = 'QUOTE_DECISION' then case when coalesce((kpi->>'won')::boolean, false) then 'SUCCESS' else 'FAILURE' end
  when event_type = 'NESTING_PLAN' then case when coalesce((kpi->>'extraSheets')::numeric, 0) > 0 then 'PARTIAL' else 'SUCCESS' end
  else 'RECORDED' end
where outcome = 'PENDING';
alter table coach_missions add column if not exists result_status text;
alter table coach_missions drop constraint if exists coach_missions_result_check;
alter table coach_missions add constraint coach_missions_result_check check (result_status is null or result_status in ('PENDING','SUCCESS','FAILURE','NO_RESULT','NOT_APPLICABLE'));
alter table coach_missions add column if not exists result_at timestamptz;
alter table coach_missions add column if not exists result_note text not null default '';
alter table coach_missions add column if not exists result_event_seq bigint;
create index if not exists proof_events_corr on proof_events(company_id, correlation_id)
`,
  },
  {
    // 독립 검토 반영:
    // ① 업무 이벤트 → 실증 반영을 행 단위로 기록 (동시 처리에서 늦게 커밋된 이벤트가 건너뛰어지지 않게)
    // ② 원판 단가 확인 상태(가설/확인) · LOT 단가 출처 — 운영에서 데모 기준 단가가 실적처럼 쓰이지 않게
    // ③ KPI Baseline 비교 범위(재질·접수 경로) · 자료 이관 파일 지문(같은 파일 다시 올리기 방지)
    // ④ 008 결과 판정 보정 (품질·재작업 부분 · 결과 추적 도입 전 실행된 추천)
    name: "009_review_fixes",
    sql: `
create table if not exists evidence_processed (
  company_id text not null references companies(id) on delete cascade,
  seq bigint not null,
  processed_at timestamptz not null default now(),
  primary key (company_id, seq)
);
insert into evidence_processed (company_id, seq, processed_at)
  select e.company_id, e.seq, now() - interval '1 day' from domain_events e join counters c on c.company_id = e.company_id and c.key = 'proof:last_seq' where e.seq <= c.value
  on conflict do nothing;
alter table sheet_skus add column if not exists price_status text not null default 'HYPOTHESIS';
alter table sheet_skus drop constraint if exists sheet_skus_price_status_check;
alter table sheet_skus add constraint sheet_skus_price_status_check check (price_status in ('HYPOTHESIS','CONFIRMED'));
alter table sheet_lots add column if not exists price_source text not null default 'ENTERED';
alter table sheet_lots drop constraint if exists sheet_lots_price_source_check;
alter table sheet_lots add constraint sheet_lots_price_source_check check (price_source in ('ENTERED','SKU_DEFAULT','IMPORT'));
update sheet_lots l set price_source = 'SKU_DEFAULT' from sheet_skus s where s.id = l.sku_id and l.unit_cost = s.unit_cost and l.price_source = 'ENTERED';
alter table kpi_baselines add column if not exists scope text not null default 'ALL';
alter table import_batches add column if not exists content_hash text;
update proof_events set outcome = case when result like '%취소%' then 'PARTIAL' else 'SUCCESS' end where event_type = 'QUALITY_REWORK' and status = 'RESULT_CONFIRMED' and outcome = 'RECORDED';
update coach_missions set result_status = 'NOT_APPLICABLE', result_note = '결과 추적 도입 전에 실행된 추천' where status = 'VERIFIED' and (result_status is null or (result_status in ('PENDING','NO_RESULT') and verified_at < (select coalesce(min(applied_at), now()) from schema_migrations where name = '008_proof_trace')))
`,
  },
  {
    // v5.1: 사용자별 화면 설정(보기 방식 — 운영에서 기기·다시 로그인에도 유지) · AI 버튼 실행 기록(노출과 채택·업무 완료를 구분하기 위한 '실행' 기록)
    name: "010_v51_view_ai",
    sql: `
alter table members add column if not exists ui_prefs jsonb not null default '{}'::jsonb;
create table if not exists ai_action_log (
  seq bigint generated always as identity primary key,
  company_id text not null references companies(id) on delete cascade,
  member_id text,
  actor_role text not null,
  action_id text not null,
  target_id text,
  mode text not null,
  outcome text not null check (outcome in ('OK','NO_DATA','ERROR')),
  ${DC},
  at timestamptz not null default now()
);
create index if not exists ai_action_log_company on ai_action_log(company_id, action_id, at)
`,
  },
  {
    // 알림 센터: 업무 이벤트에서 만든 화면 안 알림 + 사용자별 읽음 (받는 범위 = audience · 행 정책은 extraPolicySql)
    name: "011_notifications",
    sql: `
create table if not exists notifications (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  audience text not null check (audience in ('BIZ','STAFF','CUSTOMER')),
  customer_id text references customers(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  href text not null,
  case_no text,
  assignee_member_id text,
  actor_member_id text,
  urgent boolean not null default false,
  ${DC},
  created_at timestamptz not null default now(),
  check ((audience = 'CUSTOMER') = (customer_id is not null))
);
create index if not exists notifications_recent on notifications(company_id, audience, created_at desc);
create index if not exists notifications_customer on notifications(customer_id, created_at desc) where customer_id is not null;
create table if not exists notification_reads (
  company_id text not null references companies(id) on delete cascade,
  member_id text not null references members(id) on delete cascade,
  notification_id text not null references notifications(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (member_id, notification_id)
);
create index if not exists notification_reads_ntf on notification_reads(notification_id)
`,
  },
  {
    // 기록이 쌓이면 통째로 읽게 되던 표 — 대량 데이터 측정(npm run perf)에서 확인한 뒤 추가. 데이터는 바꾸지 않는다
    name: "012_list_indexes",
    sql: `
create index if not exists crm_activities_customer_fk on crm_activities(customer_id);
create index if not exists customer_contacts_customer_fk on customer_contacts(customer_id);
create index if not exists cut_plan_items_order_line_fk on cut_plan_items(order_line_id);
create index if not exists equipment_events_equipment_fk on equipment_events(equipment_id);
create index if not exists files_customer_fk on files(customer_id);
create index if not exists furnace_load_items_order_line_fk on furnace_load_items(order_line_id);
create index if not exists furnace_loads_cut_plan_fk on furnace_loads(cut_plan_id);
create index if not exists inquiries_customer_fk on inquiries(customer_id);
create index if not exists inquiry_messages_customer_fk on inquiry_messages(customer_id);
create index if not exists inquiry_messages_inquiry_fk on inquiry_messages(inquiry_id);
create index if not exists inspections_corrects_fk on inspections(corrects_id);
create index if not exists inspections_order_fk on inspections(order_id);
create index if not exists inventory_moves_lot_fk on inventory_moves(lot_id);
create index if not exists inventory_moves_ref_fk on inventory_moves(ref_id);
create index if not exists invoices_customer_fk on invoices(customer_id);
create index if not exists invoices_order_fk on invoices(order_id);
create index if not exists invoices_shipment_fk on invoices(shipment_id);
create index if not exists members_customer_fk on members(customer_id);
create index if not exists order_lines_customer_fk on order_lines(customer_id);
create index if not exists order_lines_quote_line_fk on order_lines(quote_line_id);
create index if not exists order_lines_rfq_line_fk on order_lines(rfq_line_id);
create index if not exists orders_rfq_fk on orders(rfq_id);
create index if not exists payments_customer_fk on payments(customer_id);
create index if not exists payments_invoice_fk on payments(invoice_id);
create index if not exists production_results_corrects_fk on production_results(corrects_id);
create index if not exists proof_events_recent on proof_events(company_id, created_at desc);
create index if not exists quote_lines_customer_fk on quote_lines(customer_id);
create index if not exists quote_lines_quote_fk on quote_lines(quote_id);
create index if not exists quote_lines_rfq_line_fk on quote_lines(rfq_line_id);
create index if not exists rework_orders_inspection_fk on rework_orders(inspection_id);
create index if not exists rework_orders_order_fk on rework_orders(order_id);
create index if not exists rework_orders_order_line_fk on rework_orders(order_line_id);
create index if not exists rfq_lines_customer_fk on rfq_lines(customer_id);
create index if not exists rfqs_recent on rfqs(company_id, created_at desc);
create index if not exists shipments_customer_fk on shipments(customer_id);
create index if not exists shipments_order_fk on shipments(order_id)
`,
  },
  {
    // AI 버튼 사용 지표: 실행한 결과에서 사람이 무엇을 골랐는지 (다음 행동 이동·초안 복사·입력칸에 넣기) — 결과 본문은 여전히 저장하지 않는다
    name: "013_ai_choice",
    sql: `
alter table ai_action_log add column if not exists run_id text;
alter table ai_action_log add column if not exists chosen text check (chosen in ('NEXT','DRAFT_COPY','DRAFT_APPLY'));
alter table ai_action_log add column if not exists chosen_at timestamptz;
create unique index if not exists ai_action_log_run on ai_action_log(run_id) where run_id is not null
`,
  },
  {
    // 원가 설정의 바탕(base_source): 정산 보정·정책값 변경은 바탕을 바꾸지 않는다 — 가설(데모 기본값)에 보정만 얹은 설정이 '실제 원가표 반영'으로 보이던 결함
    name: "014_cost_base",
    sql: `
alter table cost_params add column if not exists base_source text check (base_source in ('DEMO_DEFAULT','MANUAL','COST_TABLE'));
${COST_BASE_BACKFILL.join(";\n")}
`,
  },
  {
    // 불량 원인별 개선 조치 — 전후 비교 결과는 저장하지 않고 검사 기록에서 계산한다
    name: "015_improvement_actions",
    sql: `
create table if not exists improvement_actions (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  cause text not null,
  defect_type text,
  title text not null,
  detail text not null default '',
  ${DATE("started_on", false)},
  ${DATE("ended_on")},
  status text not null default 'ACTIVE' check (status in ('ACTIVE','KEPT','STOPPED','VOID')),
  decision_note text not null default '',
  owner_member_id text,
  decided_by text,
  decided_at timestamptz,
  ${DC},
  created_by text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists improvement_actions_company on improvement_actions(company_id, started_on desc);
create index if not exists inspections_company_time on inspections(company_id, inspected_at desc)
`,
  },
  {
    // 거래처별 지체상금 조건 (하루 % · 비어 있으면 '모름' — 회사 공통값으로 추정하지 않는다)
    name: "016_late_fee",
    sql: `
alter table customers add column if not exists late_fee_pct double precision check (late_fee_pct is null or (late_fee_pct >= 0 and late_fee_pct <= 5))
`,
  },
  {
    // 출하일 재협의: 약속일을 바꿔도 처음 약속일을 잃지 않는다
    //  kpi_due_date     : 납기 준수율을 재는 날 (우리 사정으로 미뤘을 때만 처음 약속일 · 비어 있으면 promised_date) — 거래처에 보이지 않음
    //  due_change_cause : 누구 사정으로 바꿨는가 (US | CUSTOMER) — 거래처에 보이지 않음
    //  due_prev·due_note·due_changed_at : 거래처 화면에 보여 주는 이전 날짜와 안내문
    name: "017_due_change",
    sql: `
alter table orders add column if not exists kpi_due_date text;
alter table orders add column if not exists due_change_cause text check (due_change_cause is null or due_change_cause in ('US','CUSTOMER'));
alter table orders add column if not exists due_prev text;
alter table orders add column if not exists due_note text not null default '';
alter table orders add column if not exists due_changed_at timestamptz
`,
  },
  {
    // 원판 발주 — 언제 몇 장 들어오는지 (단가·금액은 적지 않는다 · 매입 단가는 입고 LOT에서 대표만)
    name: "018_sheet_orders",
    sql: `
create table if not exists sheet_orders (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  sku_id text not null,
  supplier text not null default '',
  qty integer not null check (qty > 0),
  received_qty integer not null default 0 check (received_qty >= 0),
  ${DATE("ordered_on", false)},
  ${DATE("expected_on", false)},
  status text not null default 'ORDERED' check (status in ('ORDERED','RECEIVED','CANCELLED')),
  note text not null default '',
  ${DC},
  created_by text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (company_id, sku_id) references sheet_skus(company_id, id)
);
create index if not exists sheet_orders_open on sheet_orders(company_id, status, expected_on);
alter table sheet_lots add column if not exists sheet_order_id text references sheet_orders(id);
create index if not exists sheet_lots_sheet_order on sheet_lots(sheet_order_id) where sheet_order_id is not null
`,
  },
  {
    // 잘못 적은 입고 취소 — LOT 기록은 남기고 재고는 반대 이동으로 되돌린다. 같은 LOT 번호로 다시 적을 수 있게 취소한 것은 중복에서 뺀다
    name: "019_receipt_cancel",
    sql: `
alter table sheet_lots add column if not exists cancelled_at timestamptz;
alter table sheet_lots add column if not exists cancel_reason text not null default '';
alter table sheet_lots drop constraint if exists sheet_lots_company_id_lot_no_key;
create unique index if not exists sheet_lots_lot_no_live on sheet_lots(company_id, lot_no) where cancelled_at is null
`,
  },
  {
    // 제작 불가 회신에 함께 보낸 대안 사양(거래처에 보이는 내용만) · 그 대안으로 다시 들어온 요청의 출처
    name: "020_offered_fix",
    sql: `
alter table rfqs add column if not exists offered_fix jsonb;
alter table rfqs add column if not exists source_rfq_id text;
create index if not exists rfqs_source_rfq on rfqs(source_rfq_id) where source_rfq_id is not null
`,
  },
  {
    // 맞는 원판 규격이 없어 출하일을 말할 수 없는 주문 — 거래처 화면이 약속일을 '예정일'로 계속 보여 주지 않게 (이유는 거래처에 주지 않는다)
    name: "021_ship_unknown",
    sql: `
alter table orders add column if not exists ship_unknown boolean not null default false
`,
  },
];

/** RLS·권한 — 마이그레이션이 끝날 때마다 다시 적용 (멱등) */
function securitySql(tables: string[]): string[] {
  const out: string[] = [];
  out.push(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'hb_app') then create role hb_app nologin; end if; end $$`);
  // 접속 사용자(테이블 소유자)가 요청마다 SET LOCAL ROLE hb_app 으로 내려갈 수 있어야 한다.
  // 슈퍼유저가 아닌 소유자(Supabase postgres 등)는 hb_app 구성원이 아니면 'permission denied to set role'.
  // (PG16: CREATE ROLE 만든 사람은 ADMIN 권한만 받고 SET 권한은 없음 → 항상 명시적으로 부여 · 이미 있으면 그대로)
  out.push(`do $$ begin execute format('grant hb_app to %I', current_user); exception when insufficient_privilege then raise exception 'hb_app 역할을 접속 사용자(%)에게 부여할 수 없습니다. DB 관리자 계정으로 "grant hb_app to %;" 를 실행한 뒤 다시 시작하세요.', current_user, current_user; end $$`);
  // 거래처 요청 전용 역할: 같은 행 정책 + 열 단위 읽기 권한(내부 열 제외) — 거래처 화면 조회가 열을 잘못 고르더라도 DB가 거부
  out.push(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'hb_customer') then create role hb_customer nologin; end if; end $$`);
  out.push(`do $$ begin execute format('grant hb_customer to %I', current_user); exception when insufficient_privilege then raise exception 'hb_customer 역할을 접속 사용자(%)에게 부여할 수 없습니다. DB 관리자 계정으로 "grant hb_customer to %;" 를 실행한 뒤 다시 시작하세요.', current_user, current_user; end $$`);
  // 영업(사무실)·생산 전용 역할: 같은 행 정책 + 원가 정보 차단(원가설정·원가 정산·보정·실증·기준값 표 권한 없음, 원판·LOT 단가·견적 원가 상세 열 권한 없음)
  // 원가가 필요한 계산(견적 엔진·정산·실증 동기화)은 서버가 범위 제한 내부 권한(elevated)으로 하고, 결과는 원가를 뺀 DTO로만 돌려준다.
  out.push(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'hb_staff') then create role hb_staff nologin; end if; end $$`);
  out.push(`do $$ begin execute format('grant hb_staff to %I', current_user); exception when insufficient_privilege then raise exception 'hb_staff 역할을 접속 사용자(%)에게 부여할 수 없습니다. DB 관리자 계정으로 "grant hb_staff to %;" 를 실행한 뒤 다시 시작하세요.', current_user, current_user; end $$`);
  out.push(`grant usage on schema public to hb_app, hb_staff, hb_customer`);
  for (const t of tables) {
    out.push(`alter table ${t} enable row level security`);
    out.push(`grant select, insert, update, delete on ${t} to hb_app`);
    out.push(`drop policy if exists hb_tenant on ${t}`);
    out.push(`create policy hb_tenant on ${t} as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true))`);
    out.push(`drop policy if exists hb_customer_scope on ${t}`);
    out.push(`drop policy if exists hb_internal_read on ${t}`);
    out.push(`drop policy if exists hb_internal_write on ${t}`);
    out.push(`drop policy if exists hb_internal_update on ${t}`);
    out.push(`drop policy if exists hb_internal_delete on ${t}`);
    out.push(`drop policy if exists hb_no_production on ${t}`);
    if (CUSTOMER_SCOPED.includes(t))
      out.push(
        `create policy hb_customer_scope on ${t} as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true))`,
      );
    if (INTERNAL_ONLY.includes(t)) {
      out.push(`create policy hb_internal_read on ${t} as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer')`);
      out.push(`create policy hb_internal_update on ${t} as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer')`);
      out.push(`create policy hb_internal_delete on ${t} as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer')`);
      if (!CUSTOMER_APPEND.includes(t)) out.push(`create policy hb_internal_write on ${t} as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer')`);
    }
    if (NO_PRODUCTION.includes(t)) out.push(`create policy hb_no_production on ${t} as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'production') with check (current_setting('app.role', true) <> 'production')`);
  }
  // 감사기록·업무 이벤트는 추가만 (수정·삭제 권한 회수)
  out.push(`revoke update, delete on audit_log from hb_app`);
  out.push(`revoke update, delete on domain_events from hb_app`);
  out.push(...staffGrantSql(tables));
  out.push(`grant usage, select on all sequences in schema public to hb_app, hb_staff, hb_customer`);
  out.push(...customerGrantSql(tables));
  // 비밀번호 해시·로그인 실패 기록은 앱 역할 누구도 읽지 않는다 (로그인·비밀번호 변경은 시스템 경로)
  out.push(`revoke select on members from hb_app`);
  out.push(`grant select (${MEMBER_READABLE.join(", ")}) on members to hb_app`);
  out.push(`revoke select on members from hb_staff`);
  out.push(`grant select (${MEMBER_READABLE.join(", ")}) on members to hb_staff`);
  // 시스템 표: 앱 역할은 접근 불가 (소유자 경로만)
  for (const t of ["system_meta", "sessions", "schema_migrations"]) {
    out.push(`alter table ${t} enable row level security`);
    out.push(`revoke all on ${t} from hb_app`);
    out.push(`revoke all on ${t} from hb_staff`);
    out.push(`revoke all on ${t} from hb_customer`);
  }
  return out;
}

/**
 * 영업(사무실)·생산 역할(hb_staff)이 읽을 수 없는 원가 정보
 * - 표 전체: 원가 설정·원가 정산·원가 보정 제안·실증 기록·KPI 기준값 (대표 전용 · 서버 계산은 elevated)
 * - 열: 원판·LOT 매입 단가, 견적 원가 상세(입력·계산 결과·예상 원가·마진율), 원재료 입력가, 재작업 비용, 생산계획 원가 지표, 업무 이벤트 상세(payload)
 * 원가 열을 새로 만들면 여기에 추가해야 한다 (테스트: tests/integration/staffCost.test.ts).
 */
// command_log: 요청 번호별 저장 응답(대표 명령의 원가 결과 포함) — 재전송 확인은 서버가 내부 권한으로만
export const STAFF_DENY_TABLES = ["cost_params", "order_closeouts", "calibration_proposals", "proof_events", "kpi_baselines", "file_access_log", "command_log", "evidence_processed", "ai_action_log"];
export const STAFF_HIDDEN_COLUMNS: Record<string, string[]> = {
  sheet_skus: ["unit_cost"],
  sheet_lots: ["unit_cost"],
  quote_costings: ["input", "result", "est_cost", "est_margin_rate"],
  rfqs: ["raw_price"],
  rework_orders: ["est_cost", "actual_cost"],
  cut_plans: ["cost_metrics"],
  domain_events: ["payload"],
};

function staffGrantSql(tables: string[]): string[] {
  const out: string[] = [];
  for (const t of tables) {
    out.push(`revoke all on ${t} from hb_staff`);
    if (STAFF_DENY_TABLES.includes(t)) continue;
    if (t === "audit_log") {
      out.push(`grant insert on audit_log to hb_staff`);
      continue;
    }
    const hidden = STAFF_HIDDEN_COLUMNS[t];
    if (hidden) {
      // 숨김 열을 뺀 나머지 열만 읽기 (열 목록은 실제 표에서 — 새 일반 열은 자동 포함, 원가 열은 위 목록에 추가)
      const deny = hidden.map((c) => `'${c}'`).join(",");
      out.push(`do $$ declare cols text; begin select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols from information_schema.columns where table_schema = 'public' and table_name = '${t}' and column_name not in (${deny}); execute format('grant select (%s) on ${t} to hb_staff', cols); end $$`);
      out.push(t === "domain_events" ? `grant insert on domain_events to hb_staff` : `grant insert, update, delete on ${t} to hb_staff`);
      continue;
    }
    out.push(`grant select, insert, update, delete on ${t} to hb_staff`);
  }
  return out;
}

/** 거래처 역할이 읽기만 할 수 있는 표 */
export const CUSTOMER_READ_ONLY = ["invoices", "payments", "notifications"];

/** 거래처 역할이 읽을 수 없는 열 (행은 자기 거래처 것이라도) */
export const CUSTOMER_HIDDEN_COLUMNS: Record<string, string[]> = {
  customers: ["grade", "owner_member_id", "note", "late_fee_pct"],
  orders: ["priority", "note", "hold_reason", "status_before_hold", "status_before_cancel", "confirmed_by", "cancelled_by", "kpi_due_date", "due_change_cause"],
  quotes: ["basis", "created_by", "approved_by"],
  rfqs: ["raw_price", "assignee_member_id"],
  inquiries: ["assignee_member_id"],
  shipments: ["delivery_cost"],
  payments: ["note", "created_by"],
  notifications: ["actor_member_id", "assignee_member_id"],
  members: ["password_hash", "failed_logins", "locked_until"],
  companies: ["biz_no", "info", "settings"],
};
const MEMBER_READABLE = ["id", "company_id", "email", "name", "title", "role", "customer_id", "active", "must_change_password", "last_login_at", "data_class", "version", "created_at", "updated_at"];
/** 표별 전체 열 (열 단위 권한을 만들 때 사용 — 표에 열을 추가하면 여기도 추가해야 거래처가 읽을 수 있다) */
const TABLE_COLUMNS: Record<string, string[]> = {
  customers: ["id", "company_id", "customer_id", "code", "name", "segment", "biz_no", "phone", "email", "address", "region", "grade", "status", "payment_terms_days", "owner_member_id", "note", "data_class", "version", "created_at", "updated_at", "late_fee_pct"],
  orders: ["id", "company_id", "case_no", "quote_id", "rfq_id", "customer_id", "po_no", "status", "customer_stage", "priority", "promised_date", "planned_ship_date", "ship_unknown", "site_name", "ship_to", "supply_amount", "vat", "total", "note", "confirmed_at", "confirmed_by", "hold_reason", "status_before_hold", "cancel_reason", "cancelled_at", "cancelled_by", "status_before_cancel", "cancel_requested", "amend_count", "closed_at", "data_class", "version", "created_at", "updated_at", "kpi_due_date", "due_change_cause", "due_prev", "due_note", "due_changed_at"],
  quotes: ["id", "company_id", "rfq_id", "case_no", "customer_id", "revision", "status", "valid_until", "ship_date", "supply_amount", "vat", "total", "terms", "customer_note", "basis", "created_by", "approved_by", "approved_at", "sent_at", "decided_at", "decided_by", "decision_note", "data_class", "version", "created_at", "updated_at"],
  rfqs: ["id", "company_id", "case_no", "customer_id", "channel", "status", "site_name", "ship_to", "requested_date", "target_price", "raw_price", "include_delivery", "note", "decline_reason", "submitted_by", "client_key", "source_order_id", "source_rfq_id", "offered_fix", "assignee_member_id", "reply_due_at", "data_class", "version", "created_at", "updated_at"],
  inquiries: ["id", "company_id", "customer_id", "case_no", "subject", "status", "created_by", "assignee_member_id", "reply_due_at", "data_class", "version", "created_at", "updated_at"],
  shipments: ["id", "company_id", "order_id", "customer_id", "shipment_no", "status", "planned_date", "dispatched_at", "delivered_at", "vehicle", "driver", "lines", "delivery_cost", "received_by", "note", "data_class", "version", "created_at"],
  payments: ["id", "company_id", "invoice_id", "customer_id", "amount", "paid_on", "method", "note", "status", "void_reason", "data_class", "created_by", "created_at"],
  members: ["id", "company_id", "email", "name", "title", "role", "customer_id", "password_hash", "active", "must_change_password", "failed_logins", "locked_until", "last_login_at", "data_class", "version", "created_at", "updated_at"],
  notifications: ["id", "company_id", "audience", "customer_id", "kind", "title", "body", "href", "case_no", "assignee_member_id", "actor_member_id", "urgent", "data_class", "created_at"],
  companies: ["id", "company_id", "name", "biz_no", "info", "settings", "data_class", "created_at", "updated_at"],
};

/**
 * 거래처 역할(hb_customer) 권한
 * - 내부 전용 표: 권한 없음 (감사·업무 이벤트는 추가만)
 * - 거래처 표: 숨김 열을 뺀 열만 읽기 + 쓰기(행 정책이 자기 거래처로 제한)
 * - 회사·재질: 읽기만 · 사용자: 읽기만(숨김 열 제외) · 번호 발급·명령 기록: 필요한 만큼
 */
function customerGrantSql(tables: string[]): string[] {
  const out: string[] = [];
  const readable = (t: string) => (TABLE_COLUMNS[t] ?? []).filter((c) => !(CUSTOMER_HIDDEN_COLUMNS[t] ?? []).includes(c));
  for (const t of tables) {
    out.push(`revoke all on ${t} from hb_customer`);
    if (INTERNAL_ONLY.includes(t)) {
      if (CUSTOMER_APPEND.includes(t)) out.push(`grant insert on ${t} to hb_customer`);
      continue;
    }
    if (t === "companies") {
      out.push(`grant select (${readable(t).join(", ")}) on companies to hb_customer`);
      continue;
    }
    if (t === "materials") {
      out.push(`grant select on materials to hb_customer`);
      continue;
    }
    if (t === "members") {
      out.push(`grant select (${readable(t).join(", ")}) on members to hb_customer`);
      continue;
    }
    if (t === "counters") {
      out.push(`grant select, insert, update on ${t} to hb_customer`);
      continue;
    }
    // 읽음 표시는 자기 것만 추가·조회 (행 정책 hb_notif_reads_own)
    if (t === "notification_reads") {
      out.push(`grant select, insert on notification_reads to hb_customer`);
      continue;
    }
    // 청구·입금은 거래처가 읽기만 (쓰기는 내부 명령)
    const write = CUSTOMER_READ_ONLY.includes(t) ? null : "insert, update, delete";
    if (CUSTOMER_HIDDEN_COLUMNS[t]) {
      out.push(`grant select (${readable(t).join(", ")}) on ${t} to hb_customer`);
      if (write) out.push(`grant ${write} on ${t} to hb_customer`);
      continue;
    }
    if (CUSTOMER_SCOPED.includes(t)) {
      out.push(`grant select${write ? `, ${write}` : ""} on ${t} to hb_customer`);
      continue;
    }
    // 그 밖의 표(장비 등)는 거래처에 권한 없음
  }
  out.push(`grant insert on error_log to hb_customer`);
  return out;
}

export const APP_TABLES = [
  "companies",
  "customers",
  "customer_contacts",
  "members",
  "counters",
  "materials",
  "sheet_skus",
  "factory_configs",
  "cost_params",
  "equipment",
  "equipment_events",
  "sheet_lots",
  "inventory_moves",
  "remnants",
  "rfqs",
  "rfq_lines",
  "quotes",
  "quote_lines",
  "quote_costings",
  "orders",
  "order_lines",
  "cut_plans",
  "cut_plan_items",
  "furnace_loads",
  "furnace_load_items",
  "production_jobs",
  "production_results",
  "inspections",
  "rework_orders",
  "shipments",
  "invoices",
  "payments",
  "order_closeouts",
  "calibration_proposals",
  "inquiries",
  "inquiry_messages",
  "crm_activities",
  "files",
  "domain_events",
  "proof_events",
  "coach_missions",
  "kpi_baselines",
  "import_batches",
  "file_access_log",
  "evidence_processed",
  "ai_action_log",
  "improvement_actions",
  "sheet_orders",
  "notifications",
  "notification_reads",
  "audit_log",
  "command_log",
  "error_log",
];

/** 정책(아래 SQL)을 바꾸면 이 값을 올린다 → 다음 시작 때 RLS·권한을 다시 적용 (표·열을 추가하는 마이그레이션은 값을 안 올려도 다시 적용된다) */
export const SECURITY_VERSION = "security_v15";

/** error_log는 별도 정책(추가만) */
const SECURED = APP_TABLES.filter((t) => t !== "error_log");

export function statements(sql: string): string[] {
  return sql
    .split(/;\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 표별 추가 정책: 사용자·명령기록·파일·견적 공개 범위 */
function extraPolicySql(): string[] {
  const SENT = `('SENT','ACCEPTED','ORDERED','CHANGE_REQUESTED','REJECTED','EXPIRED')`;
  return [
    // 알림: 생산 담당은 공용(STAFF)만 · 앱 역할은 만들거나 고칠 수 없다 (서버가 업무 이벤트에서만 만든다) · 읽음 표시는 본인 것만
    `drop policy if exists hb_notif_audience on notifications`,
    `create policy hb_notif_audience on notifications as restrictive for select to hb_app, hb_staff, hb_customer using (case current_setting('app.role', true) when 'production' then audience = 'STAFF' when 'customer' then audience = 'CUSTOMER' else true end)`,
    `revoke insert, update, delete on notifications from hb_app, hb_staff, hb_customer`,
    `drop policy if exists hb_notif_reads_own on notification_reads`,
    `create policy hb_notif_reads_own on notification_reads as restrictive for all to hb_app, hb_staff, hb_customer using (member_id = current_setting('app.member_id', true)) with check (member_id = current_setting('app.member_id', true))`,
    // 사용자: 거래처는 자기 거래처 사용자만, 사용자 추가는 대표만
    `drop policy if exists hb_member_scope on members`,
    `create policy hb_member_scope on members as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true))`,
    `drop policy if exists hb_member_write on members`,
    `create policy hb_member_write on members as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) = 'ceo' or (current_setting('app.role', true) = 'office' and role = 'customer'))`,
    // 사용자 수정: 대표는 전부, 사무실 직원은 거래처 계정만, 그 외는 자기 행만
    `drop policy if exists hb_member_update on members`,
    // 본인 행 수정(비밀번호·로그인 기록)은 시스템 경로만 — 앱 역할로 자기 역할을 바꿀 수 없게
    `create policy hb_member_update on members as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) = 'ceo' or (current_setting('app.role', true) = 'office' and role = 'customer')) with check (current_setting('app.role', true) = 'ceo' or (current_setting('app.role', true) = 'office' and role = 'customer'))`,
    // 명령 기록(중복 방지): 거래처는 자기 명령만
    `drop policy if exists hb_cmd_scope on command_log`,
    `create policy hb_cmd_scope on command_log as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or member_id = current_setting('app.member_id', true)) with check (current_setting('app.role', true) <> 'customer' or member_id = current_setting('app.member_id', true))`,
    // 파일 공개 범위: 거래처 = 거래처 공유(CUSTOMER)만 · 영업·생산 = 대표 전용(CEO) 제외 · 대표 = 전부 (읽기·수정·삭제 모두)
    `drop policy if exists hb_file_internal on files`,
    `create policy hb_file_internal on files as restrictive for all to hb_app, hb_staff, hb_customer using (case current_setting('app.role', true) when 'ceo' then true when 'customer' then visibility = 'CUSTOMER' and internal_only = false else visibility <> 'CEO' end) with check (case current_setting('app.role', true) when 'ceo' then true when 'customer' then visibility = 'CUSTOMER' and internal_only = false else visibility <> 'CEO' end)`,
    // 견적: 거래처는 발송된 견적만 (작성 중·승인 대기 견적과 그 줄은 0행)
    `drop policy if exists hb_quote_sent on quotes`,
    `create policy hb_quote_sent on quotes as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or status in ${SENT})`,
    `drop policy if exists hb_quote_line_sent on quote_lines`,
    `create policy hb_quote_line_sent on quote_lines as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or exists (select 1 from quotes q where q.id = quote_id and q.status in ${SENT}))`,
    // 오류 기록: 회사 구분 없이 시스템이 기록 — 앱 역할은 추가만
    `alter table error_log enable row level security`,
    `grant insert on error_log to hb_app, hb_staff`,
    `drop policy if exists hb_error_insert on error_log`,
    `create policy hb_error_insert on error_log as permissive for insert to hb_app, hb_staff, hb_customer with check (true)`,
  ];
}

export async function runMigrations(db: Tx & { transaction?: <R>(fn: (tx: Tx) => Promise<R>) => Promise<R> }) {
  const all = async (tx: Tx) => {
    await tx.query(`select pg_advisory_xact_lock(7240512)`);
    await tx.query(`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`);
    const done = new Set((await tx.query<{ name: string }>(`select name from schema_migrations`)).map((r) => r.name));
    let changed = false;
    for (const m of MIGRATIONS) {
      if (done.has(m.name)) continue;
      changed = true;
      for (const st of statements(m.sql)) await tx.query(st);
      await tx.query(`insert into schema_migrations (name) values ($1) on conflict (name) do nothing`, [m.name]);
    }
    // 보안 정책은 버전이 바뀌었거나 표 구조가 바뀐 때만 다시 적용 (서버리스 첫 요청마다 수백 문장을 돌리지 않게).
    // 구조가 바뀌면 반드시: 열 단위로 권한을 준 표는 새 열을 내부 역할이 읽지 못해, 쓰던 운영 DB에서만 화면이 막힌다
    if (changed || !done.has(SECURITY_VERSION)) {
      for (const st of [...securitySql(SECURED), ...extraPolicySql()]) await tx.query(st);
      await tx.query(`insert into schema_migrations (name) values ($1) on conflict (name) do nothing`, [SECURITY_VERSION]);
    }
  };
  if (db.transaction) await db.transaction(all);
  else await all(db);
}

/** Supabase SQL Editor에 붙여넣을 수 있는 전체 SQL (멱등) */
export function migrationSqlFile(): string {
  const parts = MIGRATIONS.map((m) => `-- ${m.name}\n${statements(m.sql).join(";\n\n")};\n`);
  parts.push(`-- security (RLS · hb_app role · 감사기록 추가 전용)\n${[...securitySql(SECURED), ...extraPolicySql()].join(";\n")};\n`);
  return parts.join("\n");
}
