/**
 * 데모 사건을 복제해 "몇 년 치 기록"을 만든다 — 속도 측정 전용 (업무 정합성 시험에는 쓰지 않는다)
 * 번호·날짜를 바꿔 같은 구조의 사건을 k번 만들고, 거래처도 함께 늘린다. 최근 4묶음만 진행 중으로 두고 나머지는 끝난 사건으로 바꾼다.
 */
import type { Tx } from "@/server/sql";

const TABLES = ["rfqs", "rfq_lines", "quotes", "quote_lines", "quote_costings", "orders", "order_lines", "cut_plans", "cut_plan_items", "furnace_loads", "furnace_load_items", "production_jobs", "production_results", "inspections", "rework_orders", "shipments", "invoices", "payments", "order_closeouts", "inquiries", "inquiry_messages", "crm_activities", "proof_events", "notifications", "domain_events", "audit_log"];
const DATES = new Set(["requested_date", "promised_date", "planned_ship_date", "ship_date", "valid_until", "planned_date", "issued_on", "due_on", "paid_on", "planned_start", "planned_end"]);
export const CUSTOMER_COPIES = 60;

export async function cloneCases(tx: Tx, companyId: string, copies: number, years: number) {
  const stepDays = (years * 365) / copies;
  const cols = async (t: string) => tx.query<{ c: string; type: string; gen: boolean }>(`select column_name as c, data_type as type, (is_identity = 'YES' or is_generated = 'ALWAYS') as gen from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position`, [t]);
  const sel = (c: { c: string; type: string }) => {
    const x = `j->>'${c.c}'`;
    if (c.type === "jsonb") return `nullif(j->'${c.c}', 'null'::jsonb)`;
    if (c.type.startsWith("timestamp")) return `(${x})::timestamptz - make_interval(secs => k * ${stepDays} * 86400)`;
    if (DATES.has(c.c)) return `to_char((left(${x}, 10))::date - (k * ${stepDays})::int, 'YYYY-MM-DD')`;
    return c.type === "text" ? x : `(${x})::${c.type}`;
  };
  // 거래처 늘리기
  const cc = (await cols("customers")).filter((c) => !c.gen);
  await tx.query(
    `insert into customers (${cc.map((c) => c.c).join(",")}) select ${cc.map((c) => (c.c === "id" ? `t.id || 'x' || k` : c.c === "code" ? `t.code || '-' || k` : c.c === "name" ? `replace(t.name, ' (가상)', '') || k || '호점 (가상)'` : `t.${c.c}`)).join(",")} from customers t, generate_series(1, ${CUSTOMER_COPIES - 1}) k where t.company_id = $1`,
    [companyId],
  );
  // 복제하는 표의 번호 머리글자만 바꾼다 (회사·사용자·원판·잔재 번호는 그대로)
  const heads = new Set<string>();
  for (const t of TABLES) if ((await cols(t)).some((c) => c.c === "id")) for (const r of await tx.query<{ h: string }>(`select distinct split_part(id, '_', 1) as h from ${t}`)) heads.add(r.h);
  const move = [...heads].join("|");
  // 큰 계산 결과(배치도·원가 상세·감사 내용)는 번호를 바꾸지 않고 그대로 복사한다 — 크기만 같으면 된다
  const BIG = new Set(["input", "result", "layout", "metrics", "baseline_metrics", "before", "after"]);
  // 번호 자리에 표시(§K§ · §C§)를 한 번만 넣고, 복제할 때는 단순 치환 (정규식을 복제 횟수만큼 돌리지 않게)
  const marked = (big: string[]) => `regexp_replace(regexp_replace(regexp_replace((to_jsonb(t) - '{${big.join(",")}}'::text[])::text,
      '"((?:${move})_[A-Za-z0-9_-]{12})"', '"\\1x§K§"', 'g'),
      '((?:HB|SH|INV|CP|FL)-[0-9]+-[0-9]+)', '\\1-§K§', 'g'),
      '"(cus_[A-Za-z0-9_-]{12})"', '"\\1§C§"', 'g')`;
  for (const t of TABLES) {
    const list = (await cols(t)).filter((c) => !c.gen);
    const exp = list.map((c) => (c.c === "client_key" ? `(j->>'client_key') || '-' || k` : BIG.has(c.c) && c.type === "jsonb" ? `big_${c.c}` : sel(c)));
    const big = list.filter((c) => BIG.has(c.c) && c.type === "jsonb").map((c) => c.c);
    await tx.query(`insert into ${t} (${list.map((c) => c.c).join(",")}) select ${exp.join(",")} from (
         select replace(replace(b.x, '§K§', k::text), '§C§', case when k % ${CUSTOMER_COPIES} = 0 then '' else 'x' || (k % ${CUSTOMER_COPIES}) end)::jsonb as j, k${big.map((c) => `, b.big_${c}`).join("")}
           from (select ${marked(big)} as x${big.map((c) => `, t.${c} as big_${c}`).join("")} from ${t} t where t.company_id = $1 offset 0) b, generate_series(1, ${copies}) k) s`, [companyId]);
  }
  // 오래된 묶음은 끝난 사건으로 (진행 중인 일은 현실적인 수로)
  const old = (col = "id") => `${col} ~ 'x([5-9]|[0-9]{2,})$'`;
  await tx.query(`update orders set status = 'CLOSED', customer_stage = 'DELIVERED', closed_at = confirmed_at where status not in ('CLOSED','CANCELLED') and ${old()}`);
  await tx.query(`update rfqs set status = 'DECLINED' where status in ('SUBMITTED','IN_REVIEW','QUOTED') and ${old()}`);
  await tx.query(`update quotes set status = 'EXPIRED' where status in ('DRAFT','APPROVED','SENT') and ${old()}`);
  await tx.query(`update cut_plans set status = 'CUT' where status in ('PLANNED','RELEASED') and ${old()}`);
  await tx.query(`update furnace_loads set status = 'DONE', done_at = created_at where status = 'PLANNED' and ${old()}`);
  await tx.query(`update production_jobs set status = 'DONE' where status <> 'DONE' and ${old("order_id")}`);
  await tx.query(`update rework_orders set status = 'DONE' where status in ('OPEN','IN_PROGRESS') and ${old()}`);
  await tx.query(`update invoices set status = 'PAID' where status in ('ISSUED','PARTIALLY_PAID') and ${old()}`);
  await tx.query(`update inquiries set status = 'CLOSED' where status <> 'CLOSED' and ${old()}`);
  // 복제한 업무 이벤트는 이미 실증에 반영된 것으로 (안 그러면 첫 명령이 10만 건을 다시 처리한다)
  await tx.query(`insert into evidence_processed (company_id, seq, processed_at) select company_id, seq, now() - interval '1 day' from domain_events on conflict do nothing`);
}
