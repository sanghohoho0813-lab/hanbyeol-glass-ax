-- HANBYEOL GLASS AX — 전체 스키마 · 행 보안(RLS) · 역할(hb_app)
-- 생성: npm run db:sql (src/server/migrations.ts 기준, 직접 수정 금지)
-- 멱등: 여러 번 실행해도 안전 (create if not exists · drop policy if exists)

-- 001_core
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  received_on text not null check (received_on is null or received_on ~ '^\d{4}-\d{2}-\d{2}$'),
  qty_received integer not null check (qty_received > 0),
  unit_cost integer not null check (unit_cost >= 0),
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  requested_date text check (requested_date is null or requested_date ~ '^\d{4}-\d{2}-\d{2}$'),
  target_price integer check (target_price is null or target_price > 0),
  raw_price jsonb not null default '{}'::jsonb,
  include_delivery boolean not null default true,
  note text not null default '',
  decline_reason text not null default '',
  submitted_by text references members(id),
  client_key text,
  source_order_id text,
  assignee_member_id text,
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  valid_until text check (valid_until is null or valid_until ~ '^\d{4}-\d{2}-\d{2}$'),
  ship_date text check (ship_date is null or ship_date ~ '^\d{4}-\d{2}-\d{2}$'),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  promised_date text check (promised_date is null or promised_date ~ '^\d{4}-\d{2}-\d{2}$'),
  planned_ship_date text check (planned_ship_date is null or planned_ship_date ~ '^\d{4}-\d{2}-\d{2}$'),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  planned_date text check (planned_date is null or planned_date ~ '^\d{4}-\d{2}-\d{2}$'),
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  planned_date text check (planned_date is null or planned_date ~ '^\d{4}-\d{2}-\d{2}$'),
  layout jsonb not null,
  utilization double precision not null,
  cycle_sec integer not null,
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  planned_start text check (planned_start is null or planned_start ~ '^\d{4}-\d{2}-\d{2}$'),
  planned_end text check (planned_end is null or planned_end ~ '^\d{4}-\d{2}-\d{2}$'),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  planned_date text check (planned_date is null or planned_date ~ '^\d{4}-\d{2}-\d{2}$'),
  dispatched_at timestamptz,
  delivered_at timestamptz,
  vehicle text not null default '',
  driver text not null default '',
  lines jsonb not null,
  delivery_cost integer,
  received_by text not null default '',
  note text not null default '',
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  issued_on text not null check (issued_on is null or issued_on ~ '^\d{4}-\d{2}-\d{2}$'),
  due_on text not null check (due_on is null or due_on ~ '^\d{4}-\d{2}-\d{2}$'),
  supply_amount integer not null,
  vat integer not null,
  total integer not null,
  status text not null check (status in ('ISSUED','PARTIALLY_PAID','PAID','VOID')),
  void_reason text not null default '',
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  paid_on text not null check (paid_on is null or paid_on ~ '^\d{4}-\d{2}-\d{2}$'),
  method text not null default 'TRANSFER',
  note text not null default '',
  status text not null default 'ACTIVE' check (status in ('ACTIVE','VOID')),
  void_reason text not null default '',
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  due_on text check (due_on is null or due_on ~ '^\d{4}-\d{2}-\d{2}$'),
  done_at timestamptz,
  owner_member_id text,
  case_no text,
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
  day text not null check (day is null or day ~ '^\d{4}-\d{2}-\d{2}$'),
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
  unique (member_id, day, kind, target_id)
);

create table if not exists kpi_baselines (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  kpi_key text not null,
  period_from text not null check (period_from is null or period_from ~ '^\d{4}-\d{2}-\d{2}$'),
  period_to text not null check (period_to is null or period_to ~ '^\d{4}-\d{2}-\d{2}$'),
  value double precision not null,
  sample_n integer not null,
  method text not null,
  source text not null,
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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
);

-- 002_cost_source
alter table cost_params drop constraint if exists cost_params_source_check;

alter table cost_params add constraint cost_params_source_check check (source in ('DEMO_DEFAULT','MANUAL','COST_TABLE','CALIBRATION'));

-- 003_request_routing
alter table rfqs add column if not exists reply_due_at timestamptz;

alter table inquiries add column if not exists assignee_member_id text;

alter table inquiries add column if not exists reply_due_at timestamptz;

create index if not exists rfqs_assignee on rfqs(company_id, assignee_member_id, status);

create index if not exists inquiries_assignee on inquiries(company_id, assignee_member_id, status);

-- 004_import_batches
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
  created_by text,
  created_at timestamptz not null default now(),
  reverted_by text,
  reverted_at timestamptz,
  revert_reason text not null default '',
  version integer not null default 1
);

create index if not exists import_batches_company on import_batches(company_id, created_at);

-- 005_plan_cost_metrics
alter table cut_plans add column if not exists cost_metrics jsonb not null default '{}'::jsonb;

update cut_plans set cost_metrics = jsonb_build_object('newSheetCost', coalesce(metrics->'newSheetCost', '0'::jsonb), 'baselineNewSheetCost', coalesce(baseline_metrics->'newSheetCost', 'null'::jsonb)), metrics = metrics - 'newSheetCost', baseline_metrics = case when baseline_metrics is null then null else baseline_metrics - 'newSheetCost' end where metrics ? 'newSheetCost';

update cut_plans set layout = (select coalesce(jsonb_agg(e - 'unitCost'), '[]'::jsonb) from jsonb_array_elements(layout) e) where jsonb_typeof(layout) = 'array' and exists (select 1 from jsonb_array_elements(layout) e where e ? 'unitCost');

update production_results set sheets_used = (select coalesce(jsonb_agg(case when jsonb_typeof(u->'lots') = 'array' then jsonb_set(u, '{lots}', coalesce((select jsonb_agg(l - 'unitCost') from jsonb_array_elements(u->'lots') l), '[]'::jsonb)) else u end), '[]'::jsonb) from jsonb_array_elements(sheets_used) u) where jsonb_typeof(sheets_used) = 'array' and sheets_used::text like '%unitCost%';

update quote_costings set override = override - 'marginRate' where override is not null and jsonb_typeof(override) = 'object' and override ? 'marginRate';

-- 006_file_access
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

create index if not exists file_access_file on file_access_log(company_id, file_id, at);

-- 007_line_progress
alter table order_lines add column if not exists progress jsonb not null default '{}'::jsonb;

alter table order_lines drop constraint if exists order_lines_qty_nonneg;

alter table order_lines add constraint order_lines_qty_nonneg check (cut_qty >= 0 and tempered_qty >= 0 and laminated_qty >= 0 and passed_qty >= 0 and failed_qty >= 0 and shipped_qty >= 0 and shipped_qty <= qty);

-- 008_proof_trace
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

create index if not exists proof_events_corr on proof_events(company_id, correlation_id);

-- 009_review_fixes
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

update coach_missions set result_status = 'NOT_APPLICABLE', result_note = '결과 추적 도입 전에 실행된 추천' where status = 'VERIFIED' and (result_status is null or (result_status in ('PENDING','NO_RESULT') and verified_at < (select coalesce(min(applied_at), now()) from schema_migrations where name = '008_proof_trace')));

-- 010_v51_view_ai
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
  at timestamptz not null default now()
);

create index if not exists ai_action_log_company on ai_action_log(company_id, action_id, at);

-- 011_notifications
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
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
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

create index if not exists notification_reads_ntf on notification_reads(notification_id);

-- 012_list_indexes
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

create index if not exists shipments_order_fk on shipments(order_id);

-- 013_ai_choice
alter table ai_action_log add column if not exists run_id text;

alter table ai_action_log add column if not exists chosen text check (chosen in ('NEXT','DRAFT_COPY','DRAFT_APPLY'));

alter table ai_action_log add column if not exists chosen_at timestamptz;

create unique index if not exists ai_action_log_run on ai_action_log(run_id) where run_id is not null;

-- 014_cost_base
alter table cost_params add column if not exists base_source text check (base_source in ('DEMO_DEFAULT','MANUAL','COST_TABLE'));

update cost_params set base_source = source where base_source is null and source <> 'CALIBRATION';

update cost_params c set base_source = coalesce((select p.source from cost_params p where p.company_id = c.company_id and p.version_no < c.version_no and p.source <> 'CALIBRATION' order by p.version_no desc limit 1), 'DEMO_DEFAULT') where c.base_source is null;

-- 015_improvement_actions
create table if not exists improvement_actions (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  cause text not null,
  defect_type text,
  title text not null,
  detail text not null default '',
  started_on text not null check (started_on is null or started_on ~ '^\d{4}-\d{2}-\d{2}$'),
  ended_on text check (ended_on is null or ended_on ~ '^\d{4}-\d{2}-\d{2}$'),
  status text not null default 'ACTIVE' check (status in ('ACTIVE','KEPT','STOPPED','VOID')),
  decision_note text not null default '',
  owner_member_id text,
  decided_by text,
  decided_at timestamptz,
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
  created_by text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists improvement_actions_company on improvement_actions(company_id, started_on desc);

create index if not exists inspections_company_time on inspections(company_id, inspected_at desc);

-- 016_late_fee
alter table customers add column if not exists late_fee_pct double precision check (late_fee_pct is null or (late_fee_pct >= 0 and late_fee_pct <= 5));

-- 017_due_change
alter table orders add column if not exists kpi_due_date text;

alter table orders add column if not exists due_change_cause text check (due_change_cause is null or due_change_cause in ('US','CUSTOMER'));

alter table orders add column if not exists due_prev text;

alter table orders add column if not exists due_note text not null default '';

alter table orders add column if not exists due_changed_at timestamptz;

-- 018_sheet_orders
create table if not exists sheet_orders (
  id text primary key,
  company_id text not null references companies(id) on delete cascade,
  sku_id text not null,
  supplier text not null default '',
  qty integer not null check (qty > 0),
  received_qty integer not null default 0 check (received_qty >= 0),
  ordered_on text not null check (ordered_on is null or ordered_on ~ '^\d{4}-\d{2}-\d{2}$'),
  expected_on text not null check (expected_on is null or expected_on ~ '^\d{4}-\d{2}-\d{2}$'),
  status text not null default 'ORDERED' check (status in ('ORDERED','RECEIVED','CANCELLED')),
  note text not null default '',
  data_class text not null default 'LIVE' check (data_class in ('DEMO','TEST','PRACTICE','MIGRATED','LIVE')),
  created_by text,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (company_id, sku_id) references sheet_skus(company_id, id)
);

create index if not exists sheet_orders_open on sheet_orders(company_id, status, expected_on);

alter table sheet_lots add column if not exists sheet_order_id text references sheet_orders(id);

create index if not exists sheet_lots_sheet_order on sheet_lots(sheet_order_id) where sheet_order_id is not null;

-- 019_receipt_cancel
alter table sheet_lots add column if not exists cancelled_at timestamptz;

alter table sheet_lots add column if not exists cancel_reason text not null default '';

alter table sheet_lots drop constraint if exists sheet_lots_company_id_lot_no_key;

create unique index if not exists sheet_lots_lot_no_live on sheet_lots(company_id, lot_no) where cancelled_at is null;

-- 020_offered_fix
alter table rfqs add column if not exists offered_fix jsonb;

alter table rfqs add column if not exists source_rfq_id text;

create index if not exists rfqs_source_rfq on rfqs(source_rfq_id) where source_rfq_id is not null;

-- 021_ship_unknown
alter table orders add column if not exists ship_unknown boolean not null default false;

-- security (RLS · hb_app role · 감사기록 추가 전용)
do $$ begin if not exists (select 1 from pg_roles where rolname = 'hb_app') then create role hb_app nologin; end if; end $$;
do $$ begin execute format('grant hb_app to %I', current_user); exception when insufficient_privilege then raise exception 'hb_app 역할을 접속 사용자(%)에게 부여할 수 없습니다. DB 관리자 계정으로 "grant hb_app to %;" 를 실행한 뒤 다시 시작하세요.', current_user, current_user; end $$;
do $$ begin if not exists (select 1 from pg_roles where rolname = 'hb_customer') then create role hb_customer nologin; end if; end $$;
do $$ begin execute format('grant hb_customer to %I', current_user); exception when insufficient_privilege then raise exception 'hb_customer 역할을 접속 사용자(%)에게 부여할 수 없습니다. DB 관리자 계정으로 "grant hb_customer to %;" 를 실행한 뒤 다시 시작하세요.', current_user, current_user; end $$;
do $$ begin if not exists (select 1 from pg_roles where rolname = 'hb_staff') then create role hb_staff nologin; end if; end $$;
do $$ begin execute format('grant hb_staff to %I', current_user); exception when insufficient_privilege then raise exception 'hb_staff 역할을 접속 사용자(%)에게 부여할 수 없습니다. DB 관리자 계정으로 "grant hb_staff to %;" 를 실행한 뒤 다시 시작하세요.', current_user, current_user; end $$;
grant usage on schema public to hb_app, hb_staff, hb_customer;
alter table companies enable row level security;
grant select, insert, update, delete on companies to hb_app;
drop policy if exists hb_tenant on companies;
create policy hb_tenant on companies as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on companies;
drop policy if exists hb_internal_read on companies;
drop policy if exists hb_internal_write on companies;
drop policy if exists hb_internal_update on companies;
drop policy if exists hb_internal_delete on companies;
drop policy if exists hb_no_production on companies;
alter table customers enable row level security;
grant select, insert, update, delete on customers to hb_app;
drop policy if exists hb_tenant on customers;
create policy hb_tenant on customers as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on customers;
drop policy if exists hb_internal_read on customers;
drop policy if exists hb_internal_write on customers;
drop policy if exists hb_internal_update on customers;
drop policy if exists hb_internal_delete on customers;
drop policy if exists hb_no_production on customers;
create policy hb_customer_scope on customers as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table customer_contacts enable row level security;
grant select, insert, update, delete on customer_contacts to hb_app;
drop policy if exists hb_tenant on customer_contacts;
create policy hb_tenant on customer_contacts as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on customer_contacts;
drop policy if exists hb_internal_read on customer_contacts;
drop policy if exists hb_internal_write on customer_contacts;
drop policy if exists hb_internal_update on customer_contacts;
drop policy if exists hb_internal_delete on customer_contacts;
drop policy if exists hb_no_production on customer_contacts;
create policy hb_customer_scope on customer_contacts as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table members enable row level security;
grant select, insert, update, delete on members to hb_app;
drop policy if exists hb_tenant on members;
create policy hb_tenant on members as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on members;
drop policy if exists hb_internal_read on members;
drop policy if exists hb_internal_write on members;
drop policy if exists hb_internal_update on members;
drop policy if exists hb_internal_delete on members;
drop policy if exists hb_no_production on members;
alter table counters enable row level security;
grant select, insert, update, delete on counters to hb_app;
drop policy if exists hb_tenant on counters;
create policy hb_tenant on counters as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on counters;
drop policy if exists hb_internal_read on counters;
drop policy if exists hb_internal_write on counters;
drop policy if exists hb_internal_update on counters;
drop policy if exists hb_internal_delete on counters;
drop policy if exists hb_no_production on counters;
alter table materials enable row level security;
grant select, insert, update, delete on materials to hb_app;
drop policy if exists hb_tenant on materials;
create policy hb_tenant on materials as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on materials;
drop policy if exists hb_internal_read on materials;
drop policy if exists hb_internal_write on materials;
drop policy if exists hb_internal_update on materials;
drop policy if exists hb_internal_delete on materials;
drop policy if exists hb_no_production on materials;
alter table sheet_skus enable row level security;
grant select, insert, update, delete on sheet_skus to hb_app;
drop policy if exists hb_tenant on sheet_skus;
create policy hb_tenant on sheet_skus as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on sheet_skus;
drop policy if exists hb_internal_read on sheet_skus;
drop policy if exists hb_internal_write on sheet_skus;
drop policy if exists hb_internal_update on sheet_skus;
drop policy if exists hb_internal_delete on sheet_skus;
drop policy if exists hb_no_production on sheet_skus;
create policy hb_internal_read on sheet_skus as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on sheet_skus as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on sheet_skus as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on sheet_skus as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table factory_configs enable row level security;
grant select, insert, update, delete on factory_configs to hb_app;
drop policy if exists hb_tenant on factory_configs;
create policy hb_tenant on factory_configs as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on factory_configs;
drop policy if exists hb_internal_read on factory_configs;
drop policy if exists hb_internal_write on factory_configs;
drop policy if exists hb_internal_update on factory_configs;
drop policy if exists hb_internal_delete on factory_configs;
drop policy if exists hb_no_production on factory_configs;
create policy hb_internal_read on factory_configs as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on factory_configs as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on factory_configs as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on factory_configs as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table cost_params enable row level security;
grant select, insert, update, delete on cost_params to hb_app;
drop policy if exists hb_tenant on cost_params;
create policy hb_tenant on cost_params as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on cost_params;
drop policy if exists hb_internal_read on cost_params;
drop policy if exists hb_internal_write on cost_params;
drop policy if exists hb_internal_update on cost_params;
drop policy if exists hb_internal_delete on cost_params;
drop policy if exists hb_no_production on cost_params;
create policy hb_internal_read on cost_params as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on cost_params as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on cost_params as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on cost_params as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
create policy hb_no_production on cost_params as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'production') with check (current_setting('app.role', true) <> 'production');
alter table equipment enable row level security;
grant select, insert, update, delete on equipment to hb_app;
drop policy if exists hb_tenant on equipment;
create policy hb_tenant on equipment as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on equipment;
drop policy if exists hb_internal_read on equipment;
drop policy if exists hb_internal_write on equipment;
drop policy if exists hb_internal_update on equipment;
drop policy if exists hb_internal_delete on equipment;
drop policy if exists hb_no_production on equipment;
create policy hb_internal_read on equipment as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on equipment as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on equipment as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on equipment as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table equipment_events enable row level security;
grant select, insert, update, delete on equipment_events to hb_app;
drop policy if exists hb_tenant on equipment_events;
create policy hb_tenant on equipment_events as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on equipment_events;
drop policy if exists hb_internal_read on equipment_events;
drop policy if exists hb_internal_write on equipment_events;
drop policy if exists hb_internal_update on equipment_events;
drop policy if exists hb_internal_delete on equipment_events;
drop policy if exists hb_no_production on equipment_events;
create policy hb_internal_read on equipment_events as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on equipment_events as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on equipment_events as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on equipment_events as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table sheet_lots enable row level security;
grant select, insert, update, delete on sheet_lots to hb_app;
drop policy if exists hb_tenant on sheet_lots;
create policy hb_tenant on sheet_lots as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on sheet_lots;
drop policy if exists hb_internal_read on sheet_lots;
drop policy if exists hb_internal_write on sheet_lots;
drop policy if exists hb_internal_update on sheet_lots;
drop policy if exists hb_internal_delete on sheet_lots;
drop policy if exists hb_no_production on sheet_lots;
create policy hb_internal_read on sheet_lots as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on sheet_lots as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on sheet_lots as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on sheet_lots as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table inventory_moves enable row level security;
grant select, insert, update, delete on inventory_moves to hb_app;
drop policy if exists hb_tenant on inventory_moves;
create policy hb_tenant on inventory_moves as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on inventory_moves;
drop policy if exists hb_internal_read on inventory_moves;
drop policy if exists hb_internal_write on inventory_moves;
drop policy if exists hb_internal_update on inventory_moves;
drop policy if exists hb_internal_delete on inventory_moves;
drop policy if exists hb_no_production on inventory_moves;
create policy hb_internal_read on inventory_moves as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on inventory_moves as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on inventory_moves as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on inventory_moves as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table remnants enable row level security;
grant select, insert, update, delete on remnants to hb_app;
drop policy if exists hb_tenant on remnants;
create policy hb_tenant on remnants as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on remnants;
drop policy if exists hb_internal_read on remnants;
drop policy if exists hb_internal_write on remnants;
drop policy if exists hb_internal_update on remnants;
drop policy if exists hb_internal_delete on remnants;
drop policy if exists hb_no_production on remnants;
create policy hb_internal_read on remnants as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on remnants as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on remnants as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on remnants as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table rfqs enable row level security;
grant select, insert, update, delete on rfqs to hb_app;
drop policy if exists hb_tenant on rfqs;
create policy hb_tenant on rfqs as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on rfqs;
drop policy if exists hb_internal_read on rfqs;
drop policy if exists hb_internal_write on rfqs;
drop policy if exists hb_internal_update on rfqs;
drop policy if exists hb_internal_delete on rfqs;
drop policy if exists hb_no_production on rfqs;
create policy hb_customer_scope on rfqs as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table rfq_lines enable row level security;
grant select, insert, update, delete on rfq_lines to hb_app;
drop policy if exists hb_tenant on rfq_lines;
create policy hb_tenant on rfq_lines as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on rfq_lines;
drop policy if exists hb_internal_read on rfq_lines;
drop policy if exists hb_internal_write on rfq_lines;
drop policy if exists hb_internal_update on rfq_lines;
drop policy if exists hb_internal_delete on rfq_lines;
drop policy if exists hb_no_production on rfq_lines;
create policy hb_customer_scope on rfq_lines as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table quotes enable row level security;
grant select, insert, update, delete on quotes to hb_app;
drop policy if exists hb_tenant on quotes;
create policy hb_tenant on quotes as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on quotes;
drop policy if exists hb_internal_read on quotes;
drop policy if exists hb_internal_write on quotes;
drop policy if exists hb_internal_update on quotes;
drop policy if exists hb_internal_delete on quotes;
drop policy if exists hb_no_production on quotes;
create policy hb_customer_scope on quotes as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table quote_lines enable row level security;
grant select, insert, update, delete on quote_lines to hb_app;
drop policy if exists hb_tenant on quote_lines;
create policy hb_tenant on quote_lines as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on quote_lines;
drop policy if exists hb_internal_read on quote_lines;
drop policy if exists hb_internal_write on quote_lines;
drop policy if exists hb_internal_update on quote_lines;
drop policy if exists hb_internal_delete on quote_lines;
drop policy if exists hb_no_production on quote_lines;
create policy hb_customer_scope on quote_lines as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table quote_costings enable row level security;
grant select, insert, update, delete on quote_costings to hb_app;
drop policy if exists hb_tenant on quote_costings;
create policy hb_tenant on quote_costings as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on quote_costings;
drop policy if exists hb_internal_read on quote_costings;
drop policy if exists hb_internal_write on quote_costings;
drop policy if exists hb_internal_update on quote_costings;
drop policy if exists hb_internal_delete on quote_costings;
drop policy if exists hb_no_production on quote_costings;
create policy hb_internal_read on quote_costings as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on quote_costings as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on quote_costings as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on quote_costings as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
create policy hb_no_production on quote_costings as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'production') with check (current_setting('app.role', true) <> 'production');
alter table orders enable row level security;
grant select, insert, update, delete on orders to hb_app;
drop policy if exists hb_tenant on orders;
create policy hb_tenant on orders as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on orders;
drop policy if exists hb_internal_read on orders;
drop policy if exists hb_internal_write on orders;
drop policy if exists hb_internal_update on orders;
drop policy if exists hb_internal_delete on orders;
drop policy if exists hb_no_production on orders;
create policy hb_customer_scope on orders as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table order_lines enable row level security;
grant select, insert, update, delete on order_lines to hb_app;
drop policy if exists hb_tenant on order_lines;
create policy hb_tenant on order_lines as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on order_lines;
drop policy if exists hb_internal_read on order_lines;
drop policy if exists hb_internal_write on order_lines;
drop policy if exists hb_internal_update on order_lines;
drop policy if exists hb_internal_delete on order_lines;
drop policy if exists hb_no_production on order_lines;
create policy hb_customer_scope on order_lines as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table cut_plans enable row level security;
grant select, insert, update, delete on cut_plans to hb_app;
drop policy if exists hb_tenant on cut_plans;
create policy hb_tenant on cut_plans as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on cut_plans;
drop policy if exists hb_internal_read on cut_plans;
drop policy if exists hb_internal_write on cut_plans;
drop policy if exists hb_internal_update on cut_plans;
drop policy if exists hb_internal_delete on cut_plans;
drop policy if exists hb_no_production on cut_plans;
create policy hb_internal_read on cut_plans as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on cut_plans as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on cut_plans as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on cut_plans as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table cut_plan_items enable row level security;
grant select, insert, update, delete on cut_plan_items to hb_app;
drop policy if exists hb_tenant on cut_plan_items;
create policy hb_tenant on cut_plan_items as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on cut_plan_items;
drop policy if exists hb_internal_read on cut_plan_items;
drop policy if exists hb_internal_write on cut_plan_items;
drop policy if exists hb_internal_update on cut_plan_items;
drop policy if exists hb_internal_delete on cut_plan_items;
drop policy if exists hb_no_production on cut_plan_items;
create policy hb_internal_read on cut_plan_items as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on cut_plan_items as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on cut_plan_items as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on cut_plan_items as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table furnace_loads enable row level security;
grant select, insert, update, delete on furnace_loads to hb_app;
drop policy if exists hb_tenant on furnace_loads;
create policy hb_tenant on furnace_loads as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on furnace_loads;
drop policy if exists hb_internal_read on furnace_loads;
drop policy if exists hb_internal_write on furnace_loads;
drop policy if exists hb_internal_update on furnace_loads;
drop policy if exists hb_internal_delete on furnace_loads;
drop policy if exists hb_no_production on furnace_loads;
create policy hb_internal_read on furnace_loads as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on furnace_loads as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on furnace_loads as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on furnace_loads as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table furnace_load_items enable row level security;
grant select, insert, update, delete on furnace_load_items to hb_app;
drop policy if exists hb_tenant on furnace_load_items;
create policy hb_tenant on furnace_load_items as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on furnace_load_items;
drop policy if exists hb_internal_read on furnace_load_items;
drop policy if exists hb_internal_write on furnace_load_items;
drop policy if exists hb_internal_update on furnace_load_items;
drop policy if exists hb_internal_delete on furnace_load_items;
drop policy if exists hb_no_production on furnace_load_items;
create policy hb_internal_read on furnace_load_items as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on furnace_load_items as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on furnace_load_items as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on furnace_load_items as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table production_jobs enable row level security;
grant select, insert, update, delete on production_jobs to hb_app;
drop policy if exists hb_tenant on production_jobs;
create policy hb_tenant on production_jobs as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on production_jobs;
drop policy if exists hb_internal_read on production_jobs;
drop policy if exists hb_internal_write on production_jobs;
drop policy if exists hb_internal_update on production_jobs;
drop policy if exists hb_internal_delete on production_jobs;
drop policy if exists hb_no_production on production_jobs;
create policy hb_internal_read on production_jobs as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on production_jobs as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on production_jobs as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on production_jobs as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table production_results enable row level security;
grant select, insert, update, delete on production_results to hb_app;
drop policy if exists hb_tenant on production_results;
create policy hb_tenant on production_results as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on production_results;
drop policy if exists hb_internal_read on production_results;
drop policy if exists hb_internal_write on production_results;
drop policy if exists hb_internal_update on production_results;
drop policy if exists hb_internal_delete on production_results;
drop policy if exists hb_no_production on production_results;
create policy hb_internal_read on production_results as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on production_results as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on production_results as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on production_results as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table inspections enable row level security;
grant select, insert, update, delete on inspections to hb_app;
drop policy if exists hb_tenant on inspections;
create policy hb_tenant on inspections as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on inspections;
drop policy if exists hb_internal_read on inspections;
drop policy if exists hb_internal_write on inspections;
drop policy if exists hb_internal_update on inspections;
drop policy if exists hb_internal_delete on inspections;
drop policy if exists hb_no_production on inspections;
create policy hb_internal_read on inspections as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on inspections as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on inspections as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on inspections as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table rework_orders enable row level security;
grant select, insert, update, delete on rework_orders to hb_app;
drop policy if exists hb_tenant on rework_orders;
create policy hb_tenant on rework_orders as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on rework_orders;
drop policy if exists hb_internal_read on rework_orders;
drop policy if exists hb_internal_write on rework_orders;
drop policy if exists hb_internal_update on rework_orders;
drop policy if exists hb_internal_delete on rework_orders;
drop policy if exists hb_no_production on rework_orders;
create policy hb_internal_read on rework_orders as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on rework_orders as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on rework_orders as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on rework_orders as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table shipments enable row level security;
grant select, insert, update, delete on shipments to hb_app;
drop policy if exists hb_tenant on shipments;
create policy hb_tenant on shipments as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on shipments;
drop policy if exists hb_internal_read on shipments;
drop policy if exists hb_internal_write on shipments;
drop policy if exists hb_internal_update on shipments;
drop policy if exists hb_internal_delete on shipments;
drop policy if exists hb_no_production on shipments;
create policy hb_customer_scope on shipments as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table invoices enable row level security;
grant select, insert, update, delete on invoices to hb_app;
drop policy if exists hb_tenant on invoices;
create policy hb_tenant on invoices as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on invoices;
drop policy if exists hb_internal_read on invoices;
drop policy if exists hb_internal_write on invoices;
drop policy if exists hb_internal_update on invoices;
drop policy if exists hb_internal_delete on invoices;
drop policy if exists hb_no_production on invoices;
create policy hb_customer_scope on invoices as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
create policy hb_no_production on invoices as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'production') with check (current_setting('app.role', true) <> 'production');
alter table payments enable row level security;
grant select, insert, update, delete on payments to hb_app;
drop policy if exists hb_tenant on payments;
create policy hb_tenant on payments as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on payments;
drop policy if exists hb_internal_read on payments;
drop policy if exists hb_internal_write on payments;
drop policy if exists hb_internal_update on payments;
drop policy if exists hb_internal_delete on payments;
drop policy if exists hb_no_production on payments;
create policy hb_customer_scope on payments as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
create policy hb_no_production on payments as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'production') with check (current_setting('app.role', true) <> 'production');
alter table order_closeouts enable row level security;
grant select, insert, update, delete on order_closeouts to hb_app;
drop policy if exists hb_tenant on order_closeouts;
create policy hb_tenant on order_closeouts as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on order_closeouts;
drop policy if exists hb_internal_read on order_closeouts;
drop policy if exists hb_internal_write on order_closeouts;
drop policy if exists hb_internal_update on order_closeouts;
drop policy if exists hb_internal_delete on order_closeouts;
drop policy if exists hb_no_production on order_closeouts;
create policy hb_internal_read on order_closeouts as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on order_closeouts as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on order_closeouts as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on order_closeouts as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table calibration_proposals enable row level security;
grant select, insert, update, delete on calibration_proposals to hb_app;
drop policy if exists hb_tenant on calibration_proposals;
create policy hb_tenant on calibration_proposals as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on calibration_proposals;
drop policy if exists hb_internal_read on calibration_proposals;
drop policy if exists hb_internal_write on calibration_proposals;
drop policy if exists hb_internal_update on calibration_proposals;
drop policy if exists hb_internal_delete on calibration_proposals;
drop policy if exists hb_no_production on calibration_proposals;
create policy hb_internal_read on calibration_proposals as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on calibration_proposals as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on calibration_proposals as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on calibration_proposals as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table inquiries enable row level security;
grant select, insert, update, delete on inquiries to hb_app;
drop policy if exists hb_tenant on inquiries;
create policy hb_tenant on inquiries as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on inquiries;
drop policy if exists hb_internal_read on inquiries;
drop policy if exists hb_internal_write on inquiries;
drop policy if exists hb_internal_update on inquiries;
drop policy if exists hb_internal_delete on inquiries;
drop policy if exists hb_no_production on inquiries;
create policy hb_customer_scope on inquiries as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table inquiry_messages enable row level security;
grant select, insert, update, delete on inquiry_messages to hb_app;
drop policy if exists hb_tenant on inquiry_messages;
create policy hb_tenant on inquiry_messages as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on inquiry_messages;
drop policy if exists hb_internal_read on inquiry_messages;
drop policy if exists hb_internal_write on inquiry_messages;
drop policy if exists hb_internal_update on inquiry_messages;
drop policy if exists hb_internal_delete on inquiry_messages;
drop policy if exists hb_no_production on inquiry_messages;
create policy hb_customer_scope on inquiry_messages as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table crm_activities enable row level security;
grant select, insert, update, delete on crm_activities to hb_app;
drop policy if exists hb_tenant on crm_activities;
create policy hb_tenant on crm_activities as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on crm_activities;
drop policy if exists hb_internal_read on crm_activities;
drop policy if exists hb_internal_write on crm_activities;
drop policy if exists hb_internal_update on crm_activities;
drop policy if exists hb_internal_delete on crm_activities;
drop policy if exists hb_no_production on crm_activities;
create policy hb_internal_read on crm_activities as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on crm_activities as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on crm_activities as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on crm_activities as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table files enable row level security;
grant select, insert, update, delete on files to hb_app;
drop policy if exists hb_tenant on files;
create policy hb_tenant on files as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on files;
drop policy if exists hb_internal_read on files;
drop policy if exists hb_internal_write on files;
drop policy if exists hb_internal_update on files;
drop policy if exists hb_internal_delete on files;
drop policy if exists hb_no_production on files;
create policy hb_customer_scope on files as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table domain_events enable row level security;
grant select, insert, update, delete on domain_events to hb_app;
drop policy if exists hb_tenant on domain_events;
create policy hb_tenant on domain_events as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on domain_events;
drop policy if exists hb_internal_read on domain_events;
drop policy if exists hb_internal_write on domain_events;
drop policy if exists hb_internal_update on domain_events;
drop policy if exists hb_internal_delete on domain_events;
drop policy if exists hb_no_production on domain_events;
create policy hb_internal_read on domain_events as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on domain_events as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on domain_events as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
alter table proof_events enable row level security;
grant select, insert, update, delete on proof_events to hb_app;
drop policy if exists hb_tenant on proof_events;
create policy hb_tenant on proof_events as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on proof_events;
drop policy if exists hb_internal_read on proof_events;
drop policy if exists hb_internal_write on proof_events;
drop policy if exists hb_internal_update on proof_events;
drop policy if exists hb_internal_delete on proof_events;
drop policy if exists hb_no_production on proof_events;
create policy hb_internal_read on proof_events as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on proof_events as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on proof_events as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on proof_events as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table coach_missions enable row level security;
grant select, insert, update, delete on coach_missions to hb_app;
drop policy if exists hb_tenant on coach_missions;
create policy hb_tenant on coach_missions as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on coach_missions;
drop policy if exists hb_internal_read on coach_missions;
drop policy if exists hb_internal_write on coach_missions;
drop policy if exists hb_internal_update on coach_missions;
drop policy if exists hb_internal_delete on coach_missions;
drop policy if exists hb_no_production on coach_missions;
create policy hb_internal_read on coach_missions as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on coach_missions as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on coach_missions as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on coach_missions as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table kpi_baselines enable row level security;
grant select, insert, update, delete on kpi_baselines to hb_app;
drop policy if exists hb_tenant on kpi_baselines;
create policy hb_tenant on kpi_baselines as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on kpi_baselines;
drop policy if exists hb_internal_read on kpi_baselines;
drop policy if exists hb_internal_write on kpi_baselines;
drop policy if exists hb_internal_update on kpi_baselines;
drop policy if exists hb_internal_delete on kpi_baselines;
drop policy if exists hb_no_production on kpi_baselines;
create policy hb_internal_read on kpi_baselines as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on kpi_baselines as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on kpi_baselines as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on kpi_baselines as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table import_batches enable row level security;
grant select, insert, update, delete on import_batches to hb_app;
drop policy if exists hb_tenant on import_batches;
create policy hb_tenant on import_batches as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on import_batches;
drop policy if exists hb_internal_read on import_batches;
drop policy if exists hb_internal_write on import_batches;
drop policy if exists hb_internal_update on import_batches;
drop policy if exists hb_internal_delete on import_batches;
drop policy if exists hb_no_production on import_batches;
create policy hb_internal_read on import_batches as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on import_batches as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on import_batches as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on import_batches as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table file_access_log enable row level security;
grant select, insert, update, delete on file_access_log to hb_app;
drop policy if exists hb_tenant on file_access_log;
create policy hb_tenant on file_access_log as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on file_access_log;
drop policy if exists hb_internal_read on file_access_log;
drop policy if exists hb_internal_write on file_access_log;
drop policy if exists hb_internal_update on file_access_log;
drop policy if exists hb_internal_delete on file_access_log;
drop policy if exists hb_no_production on file_access_log;
create policy hb_internal_read on file_access_log as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on file_access_log as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on file_access_log as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on file_access_log as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table evidence_processed enable row level security;
grant select, insert, update, delete on evidence_processed to hb_app;
drop policy if exists hb_tenant on evidence_processed;
create policy hb_tenant on evidence_processed as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on evidence_processed;
drop policy if exists hb_internal_read on evidence_processed;
drop policy if exists hb_internal_write on evidence_processed;
drop policy if exists hb_internal_update on evidence_processed;
drop policy if exists hb_internal_delete on evidence_processed;
drop policy if exists hb_no_production on evidence_processed;
create policy hb_internal_read on evidence_processed as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on evidence_processed as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on evidence_processed as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on evidence_processed as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table ai_action_log enable row level security;
grant select, insert, update, delete on ai_action_log to hb_app;
drop policy if exists hb_tenant on ai_action_log;
create policy hb_tenant on ai_action_log as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on ai_action_log;
drop policy if exists hb_internal_read on ai_action_log;
drop policy if exists hb_internal_write on ai_action_log;
drop policy if exists hb_internal_update on ai_action_log;
drop policy if exists hb_internal_delete on ai_action_log;
drop policy if exists hb_no_production on ai_action_log;
create policy hb_internal_read on ai_action_log as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on ai_action_log as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on ai_action_log as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on ai_action_log as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table improvement_actions enable row level security;
grant select, insert, update, delete on improvement_actions to hb_app;
drop policy if exists hb_tenant on improvement_actions;
create policy hb_tenant on improvement_actions as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on improvement_actions;
drop policy if exists hb_internal_read on improvement_actions;
drop policy if exists hb_internal_write on improvement_actions;
drop policy if exists hb_internal_update on improvement_actions;
drop policy if exists hb_internal_delete on improvement_actions;
drop policy if exists hb_no_production on improvement_actions;
create policy hb_internal_read on improvement_actions as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on improvement_actions as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on improvement_actions as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on improvement_actions as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table sheet_orders enable row level security;
grant select, insert, update, delete on sheet_orders to hb_app;
drop policy if exists hb_tenant on sheet_orders;
create policy hb_tenant on sheet_orders as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on sheet_orders;
drop policy if exists hb_internal_read on sheet_orders;
drop policy if exists hb_internal_write on sheet_orders;
drop policy if exists hb_internal_update on sheet_orders;
drop policy if exists hb_internal_delete on sheet_orders;
drop policy if exists hb_no_production on sheet_orders;
create policy hb_internal_read on sheet_orders as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on sheet_orders as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on sheet_orders as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_write on sheet_orders as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) <> 'customer');
alter table notifications enable row level security;
grant select, insert, update, delete on notifications to hb_app;
drop policy if exists hb_tenant on notifications;
create policy hb_tenant on notifications as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on notifications;
drop policy if exists hb_internal_read on notifications;
drop policy if exists hb_internal_write on notifications;
drop policy if exists hb_internal_update on notifications;
drop policy if exists hb_internal_delete on notifications;
drop policy if exists hb_no_production on notifications;
create policy hb_customer_scope on notifications as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true)) with check (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
alter table notification_reads enable row level security;
grant select, insert, update, delete on notification_reads to hb_app;
drop policy if exists hb_tenant on notification_reads;
create policy hb_tenant on notification_reads as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on notification_reads;
drop policy if exists hb_internal_read on notification_reads;
drop policy if exists hb_internal_write on notification_reads;
drop policy if exists hb_internal_update on notification_reads;
drop policy if exists hb_internal_delete on notification_reads;
drop policy if exists hb_no_production on notification_reads;
alter table audit_log enable row level security;
grant select, insert, update, delete on audit_log to hb_app;
drop policy if exists hb_tenant on audit_log;
create policy hb_tenant on audit_log as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on audit_log;
drop policy if exists hb_internal_read on audit_log;
drop policy if exists hb_internal_write on audit_log;
drop policy if exists hb_internal_update on audit_log;
drop policy if exists hb_internal_delete on audit_log;
drop policy if exists hb_no_production on audit_log;
create policy hb_internal_read on audit_log as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_update on audit_log as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
create policy hb_internal_delete on audit_log as restrictive for delete to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer');
alter table command_log enable row level security;
grant select, insert, update, delete on command_log to hb_app;
drop policy if exists hb_tenant on command_log;
create policy hb_tenant on command_log as permissive for all to hb_app, hb_staff, hb_customer using (company_id = current_setting('app.company_id', true)) with check (company_id = current_setting('app.company_id', true));
drop policy if exists hb_customer_scope on command_log;
drop policy if exists hb_internal_read on command_log;
drop policy if exists hb_internal_write on command_log;
drop policy if exists hb_internal_update on command_log;
drop policy if exists hb_internal_delete on command_log;
drop policy if exists hb_no_production on command_log;
revoke update, delete on audit_log from hb_app;
revoke update, delete on domain_events from hb_app;
revoke all on companies from hb_staff;
grant select, insert, update, delete on companies to hb_staff;
revoke all on customers from hb_staff;
grant select, insert, update, delete on customers to hb_staff;
revoke all on customer_contacts from hb_staff;
grant select, insert, update, delete on customer_contacts to hb_staff;
revoke all on members from hb_staff;
grant select, insert, update, delete on members to hb_staff;
revoke all on counters from hb_staff;
grant select, insert, update, delete on counters to hb_staff;
revoke all on materials from hb_staff;
grant select, insert, update, delete on materials to hb_staff;
revoke all on sheet_skus from hb_staff;
do $$ declare cols text; begin select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols from information_schema.columns where table_schema = 'public' and table_name = 'sheet_skus' and column_name not in ('unit_cost'); execute format('grant select (%s) on sheet_skus to hb_staff', cols); end $$;
grant insert, update, delete on sheet_skus to hb_staff;
revoke all on factory_configs from hb_staff;
grant select, insert, update, delete on factory_configs to hb_staff;
revoke all on cost_params from hb_staff;
revoke all on equipment from hb_staff;
grant select, insert, update, delete on equipment to hb_staff;
revoke all on equipment_events from hb_staff;
grant select, insert, update, delete on equipment_events to hb_staff;
revoke all on sheet_lots from hb_staff;
do $$ declare cols text; begin select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols from information_schema.columns where table_schema = 'public' and table_name = 'sheet_lots' and column_name not in ('unit_cost'); execute format('grant select (%s) on sheet_lots to hb_staff', cols); end $$;
grant insert, update, delete on sheet_lots to hb_staff;
revoke all on inventory_moves from hb_staff;
grant select, insert, update, delete on inventory_moves to hb_staff;
revoke all on remnants from hb_staff;
grant select, insert, update, delete on remnants to hb_staff;
revoke all on rfqs from hb_staff;
do $$ declare cols text; begin select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols from information_schema.columns where table_schema = 'public' and table_name = 'rfqs' and column_name not in ('raw_price'); execute format('grant select (%s) on rfqs to hb_staff', cols); end $$;
grant insert, update, delete on rfqs to hb_staff;
revoke all on rfq_lines from hb_staff;
grant select, insert, update, delete on rfq_lines to hb_staff;
revoke all on quotes from hb_staff;
grant select, insert, update, delete on quotes to hb_staff;
revoke all on quote_lines from hb_staff;
grant select, insert, update, delete on quote_lines to hb_staff;
revoke all on quote_costings from hb_staff;
do $$ declare cols text; begin select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols from information_schema.columns where table_schema = 'public' and table_name = 'quote_costings' and column_name not in ('input','result','est_cost','est_margin_rate'); execute format('grant select (%s) on quote_costings to hb_staff', cols); end $$;
grant insert, update, delete on quote_costings to hb_staff;
revoke all on orders from hb_staff;
grant select, insert, update, delete on orders to hb_staff;
revoke all on order_lines from hb_staff;
grant select, insert, update, delete on order_lines to hb_staff;
revoke all on cut_plans from hb_staff;
do $$ declare cols text; begin select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols from information_schema.columns where table_schema = 'public' and table_name = 'cut_plans' and column_name not in ('cost_metrics'); execute format('grant select (%s) on cut_plans to hb_staff', cols); end $$;
grant insert, update, delete on cut_plans to hb_staff;
revoke all on cut_plan_items from hb_staff;
grant select, insert, update, delete on cut_plan_items to hb_staff;
revoke all on furnace_loads from hb_staff;
grant select, insert, update, delete on furnace_loads to hb_staff;
revoke all on furnace_load_items from hb_staff;
grant select, insert, update, delete on furnace_load_items to hb_staff;
revoke all on production_jobs from hb_staff;
grant select, insert, update, delete on production_jobs to hb_staff;
revoke all on production_results from hb_staff;
grant select, insert, update, delete on production_results to hb_staff;
revoke all on inspections from hb_staff;
grant select, insert, update, delete on inspections to hb_staff;
revoke all on rework_orders from hb_staff;
do $$ declare cols text; begin select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols from information_schema.columns where table_schema = 'public' and table_name = 'rework_orders' and column_name not in ('est_cost','actual_cost'); execute format('grant select (%s) on rework_orders to hb_staff', cols); end $$;
grant insert, update, delete on rework_orders to hb_staff;
revoke all on shipments from hb_staff;
grant select, insert, update, delete on shipments to hb_staff;
revoke all on invoices from hb_staff;
grant select, insert, update, delete on invoices to hb_staff;
revoke all on payments from hb_staff;
grant select, insert, update, delete on payments to hb_staff;
revoke all on order_closeouts from hb_staff;
revoke all on calibration_proposals from hb_staff;
revoke all on inquiries from hb_staff;
grant select, insert, update, delete on inquiries to hb_staff;
revoke all on inquiry_messages from hb_staff;
grant select, insert, update, delete on inquiry_messages to hb_staff;
revoke all on crm_activities from hb_staff;
grant select, insert, update, delete on crm_activities to hb_staff;
revoke all on files from hb_staff;
grant select, insert, update, delete on files to hb_staff;
revoke all on domain_events from hb_staff;
do $$ declare cols text; begin select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols from information_schema.columns where table_schema = 'public' and table_name = 'domain_events' and column_name not in ('payload'); execute format('grant select (%s) on domain_events to hb_staff', cols); end $$;
grant insert on domain_events to hb_staff;
revoke all on proof_events from hb_staff;
revoke all on coach_missions from hb_staff;
grant select, insert, update, delete on coach_missions to hb_staff;
revoke all on kpi_baselines from hb_staff;
revoke all on import_batches from hb_staff;
grant select, insert, update, delete on import_batches to hb_staff;
revoke all on file_access_log from hb_staff;
revoke all on evidence_processed from hb_staff;
revoke all on ai_action_log from hb_staff;
revoke all on improvement_actions from hb_staff;
grant select, insert, update, delete on improvement_actions to hb_staff;
revoke all on sheet_orders from hb_staff;
grant select, insert, update, delete on sheet_orders to hb_staff;
revoke all on notifications from hb_staff;
grant select, insert, update, delete on notifications to hb_staff;
revoke all on notification_reads from hb_staff;
grant select, insert, update, delete on notification_reads to hb_staff;
revoke all on audit_log from hb_staff;
grant insert on audit_log to hb_staff;
revoke all on command_log from hb_staff;
grant usage, select on all sequences in schema public to hb_app, hb_staff, hb_customer;
revoke all on companies from hb_customer;
grant select (id, company_id, name, data_class, created_at, updated_at) on companies to hb_customer;
revoke all on customers from hb_customer;
grant select (id, company_id, customer_id, code, name, segment, biz_no, phone, email, address, region, status, payment_terms_days, data_class, version, created_at, updated_at) on customers to hb_customer;
grant insert, update, delete on customers to hb_customer;
revoke all on customer_contacts from hb_customer;
grant select, insert, update, delete on customer_contacts to hb_customer;
revoke all on members from hb_customer;
grant select (id, company_id, email, name, title, role, customer_id, active, must_change_password, last_login_at, data_class, version, created_at, updated_at) on members to hb_customer;
revoke all on counters from hb_customer;
grant select, insert, update on counters to hb_customer;
revoke all on materials from hb_customer;
grant select on materials to hb_customer;
revoke all on sheet_skus from hb_customer;
revoke all on factory_configs from hb_customer;
revoke all on cost_params from hb_customer;
revoke all on equipment from hb_customer;
revoke all on equipment_events from hb_customer;
revoke all on sheet_lots from hb_customer;
revoke all on inventory_moves from hb_customer;
revoke all on remnants from hb_customer;
revoke all on rfqs from hb_customer;
grant select (id, company_id, case_no, customer_id, channel, status, site_name, ship_to, requested_date, target_price, include_delivery, note, decline_reason, submitted_by, client_key, source_order_id, source_rfq_id, offered_fix, reply_due_at, data_class, version, created_at, updated_at) on rfqs to hb_customer;
grant insert, update, delete on rfqs to hb_customer;
revoke all on rfq_lines from hb_customer;
grant select, insert, update, delete on rfq_lines to hb_customer;
revoke all on quotes from hb_customer;
grant select (id, company_id, rfq_id, case_no, customer_id, revision, status, valid_until, ship_date, supply_amount, vat, total, terms, customer_note, approved_at, sent_at, decided_at, decided_by, decision_note, data_class, version, created_at, updated_at) on quotes to hb_customer;
grant insert, update, delete on quotes to hb_customer;
revoke all on quote_lines from hb_customer;
grant select, insert, update, delete on quote_lines to hb_customer;
revoke all on quote_costings from hb_customer;
revoke all on orders from hb_customer;
grant select (id, company_id, case_no, quote_id, rfq_id, customer_id, po_no, status, customer_stage, promised_date, planned_ship_date, ship_unknown, site_name, ship_to, supply_amount, vat, total, confirmed_at, cancel_reason, cancelled_at, cancel_requested, amend_count, closed_at, data_class, version, created_at, updated_at, due_prev, due_note, due_changed_at) on orders to hb_customer;
grant insert, update, delete on orders to hb_customer;
revoke all on order_lines from hb_customer;
grant select, insert, update, delete on order_lines to hb_customer;
revoke all on cut_plans from hb_customer;
revoke all on cut_plan_items from hb_customer;
revoke all on furnace_loads from hb_customer;
revoke all on furnace_load_items from hb_customer;
revoke all on production_jobs from hb_customer;
revoke all on production_results from hb_customer;
revoke all on inspections from hb_customer;
revoke all on rework_orders from hb_customer;
revoke all on shipments from hb_customer;
grant select (id, company_id, order_id, customer_id, shipment_no, status, planned_date, dispatched_at, delivered_at, vehicle, driver, lines, received_by, note, data_class, version, created_at) on shipments to hb_customer;
grant insert, update, delete on shipments to hb_customer;
revoke all on invoices from hb_customer;
grant select on invoices to hb_customer;
revoke all on payments from hb_customer;
grant select (id, company_id, invoice_id, customer_id, amount, paid_on, method, status, void_reason, data_class, created_at) on payments to hb_customer;
revoke all on order_closeouts from hb_customer;
revoke all on calibration_proposals from hb_customer;
revoke all on inquiries from hb_customer;
grant select (id, company_id, customer_id, case_no, subject, status, created_by, reply_due_at, data_class, version, created_at, updated_at) on inquiries to hb_customer;
grant insert, update, delete on inquiries to hb_customer;
revoke all on inquiry_messages from hb_customer;
grant select, insert, update, delete on inquiry_messages to hb_customer;
revoke all on crm_activities from hb_customer;
revoke all on files from hb_customer;
grant select, insert, update, delete on files to hb_customer;
revoke all on domain_events from hb_customer;
grant insert on domain_events to hb_customer;
revoke all on proof_events from hb_customer;
revoke all on coach_missions from hb_customer;
revoke all on kpi_baselines from hb_customer;
revoke all on import_batches from hb_customer;
revoke all on file_access_log from hb_customer;
revoke all on evidence_processed from hb_customer;
revoke all on ai_action_log from hb_customer;
revoke all on improvement_actions from hb_customer;
revoke all on sheet_orders from hb_customer;
revoke all on notifications from hb_customer;
grant select (id, company_id, audience, customer_id, kind, title, body, href, case_no, urgent, data_class, created_at) on notifications to hb_customer;
revoke all on notification_reads from hb_customer;
grant select, insert on notification_reads to hb_customer;
revoke all on audit_log from hb_customer;
grant insert on audit_log to hb_customer;
revoke all on command_log from hb_customer;
grant insert on error_log to hb_customer;
revoke select on members from hb_app;
grant select (id, company_id, email, name, title, role, customer_id, active, must_change_password, last_login_at, data_class, version, created_at, updated_at) on members to hb_app;
revoke select on members from hb_staff;
grant select (id, company_id, email, name, title, role, customer_id, active, must_change_password, last_login_at, data_class, version, created_at, updated_at) on members to hb_staff;
alter table system_meta enable row level security;
revoke all on system_meta from hb_app;
revoke all on system_meta from hb_staff;
revoke all on system_meta from hb_customer;
alter table sessions enable row level security;
revoke all on sessions from hb_app;
revoke all on sessions from hb_staff;
revoke all on sessions from hb_customer;
alter table schema_migrations enable row level security;
revoke all on schema_migrations from hb_app;
revoke all on schema_migrations from hb_staff;
revoke all on schema_migrations from hb_customer;
drop policy if exists hb_notif_audience on notifications;
create policy hb_notif_audience on notifications as restrictive for select to hb_app, hb_staff, hb_customer using (case current_setting('app.role', true) when 'production' then audience = 'STAFF' when 'customer' then audience = 'CUSTOMER' else true end);
revoke insert, update, delete on notifications from hb_app, hb_staff, hb_customer;
drop policy if exists hb_notif_reads_own on notification_reads;
create policy hb_notif_reads_own on notification_reads as restrictive for all to hb_app, hb_staff, hb_customer using (member_id = current_setting('app.member_id', true)) with check (member_id = current_setting('app.member_id', true));
drop policy if exists hb_member_scope on members;
create policy hb_member_scope on members as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or customer_id = current_setting('app.customer_id', true));
drop policy if exists hb_member_write on members;
create policy hb_member_write on members as restrictive for insert to hb_app, hb_staff, hb_customer with check (current_setting('app.role', true) = 'ceo' or (current_setting('app.role', true) = 'office' and role = 'customer'));
drop policy if exists hb_member_update on members;
create policy hb_member_update on members as restrictive for update to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) = 'ceo' or (current_setting('app.role', true) = 'office' and role = 'customer')) with check (current_setting('app.role', true) = 'ceo' or (current_setting('app.role', true) = 'office' and role = 'customer'));
drop policy if exists hb_cmd_scope on command_log;
create policy hb_cmd_scope on command_log as restrictive for all to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or member_id = current_setting('app.member_id', true)) with check (current_setting('app.role', true) <> 'customer' or member_id = current_setting('app.member_id', true));
drop policy if exists hb_file_internal on files;
create policy hb_file_internal on files as restrictive for all to hb_app, hb_staff, hb_customer using (case current_setting('app.role', true) when 'ceo' then true when 'customer' then visibility = 'CUSTOMER' and internal_only = false else visibility <> 'CEO' end) with check (case current_setting('app.role', true) when 'ceo' then true when 'customer' then visibility = 'CUSTOMER' and internal_only = false else visibility <> 'CEO' end);
drop policy if exists hb_quote_sent on quotes;
create policy hb_quote_sent on quotes as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or status in ('SENT','ACCEPTED','ORDERED','CHANGE_REQUESTED','REJECTED','EXPIRED'));
drop policy if exists hb_quote_line_sent on quote_lines;
create policy hb_quote_line_sent on quote_lines as restrictive for select to hb_app, hb_staff, hb_customer using (current_setting('app.role', true) <> 'customer' or exists (select 1 from quotes q where q.id = quote_id and q.status in ('SENT','ACCEPTED','ORDERED','CHANGE_REQUESTED','REJECTED','EXPIRED')));
alter table error_log enable row level security;
grant insert on error_log to hb_app, hb_staff;
drop policy if exists hb_error_insert on error_log;
create policy hb_error_insert on error_log as permissive for insert to hb_app, hb_staff, hb_customer with check (true);
