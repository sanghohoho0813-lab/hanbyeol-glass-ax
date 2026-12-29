/** 불량 원인별 개선 조치 목록 + 조치 전후 비교 — 검사 기록에서 매번 다시 계산 (정정된 검사는 최신 값만 · 연습·이관 기록 제외) */
import { IMPROVE_MAX_DAYS, IMPROVE_MIN_DAYS, IMPROVE_MIN_INSPECTED, chanceOf, improveVerdict, improveWindow, rateOf, type ImproveCount } from "@/lib/engine/improvement";
import { v } from "@/lib/shared/v";
import { query } from "../kernel";
import { sampleClass } from "./evidence";

interface Row {
  id: string;
  cause: string;
  defect_type: string | null;
  title: string;
  detail: string;
  started_on: string;
  ended_on: string | null;
  status: "ACTIVE" | "KEPT" | "STOPPED";
  decision_note: string;
  version: number;
  data_class: string;
  owner_name: string | null;
  decided_at: string | null;
}

const LIMIT = 30;

export const improveList = query({ name: "improve.list", roles: ["ceo", "office", "production"], args: v.obj({}) }).run(async (qx) => {
  // 연습 모드에서 만든 조치는 실제 조치와 섞지 않는다 — 연습 중에는 연습 기록끼리, 끄면 실제 기록만 보인다
  const cls = qx.actor.dataClass === "PRACTICE" ? "PRACTICE" : await sampleClass(qx.tx);
  const rows = await qx.tx.query<Row>(
    `select a.id, a.cause, a.defect_type, a.title, a.detail, a.started_on, a.ended_on, a.status, a.decision_note, a.version, a.data_class, a.decided_at, m.name as owner_name
       from improvement_actions a left join members m on m.id = a.owner_member_id
      where a.status <> 'VOID' and a.data_class = $1 order by (a.status = 'ACTIVE') desc, a.started_on desc, a.created_at desc limit ${LIMIT}`,
    [cls],
  );
  const total = (await qx.tx.query<{ n: number }>(`select count(*)::int as n from improvement_actions where status <> 'VOID' and data_class = $1`, [cls]))[0].n;
  const win = new Map(rows.map((r) => [r.id, improveWindow(r.started_on, qx.today, r.ended_on)]));
  const counts = rows.length
    ? await qx.tx.query<{ id: string; side: "B" | "A"; inspected: number; defects: number }>(
        // 정정한 검사는 정정한 날이 아니라 처음 검사한 날로 센다 (정정만으로 조치 전 불량이 조치 후로 옮겨 가지 않게)
        `with recursive w as (select * from jsonb_to_recordset($1::jsonb) as x(id text, cause text, type text, b text, s text, e text)),
              chain as (select id as leaf, corrects_id, inspected_at from inspections where status = 'ACTIVE' and data_class = $2 and corrects_id is not null
                        union all select c.leaf, p.corrects_id, p.inspected_at from chain c join inspections p on p.id = c.corrects_id),
              insp as (select i.lines, i.inspected_at as at from inspections i where i.status = 'ACTIVE' and i.data_class = $2 and i.corrects_id is null
                         and i.inspected_at >= (select min(w.b::timestamp at time zone 'Asia/Seoul') from w)
                       union all select i.lines, c.at from inspections i join (select leaf, min(inspected_at) as at from chain group by leaf) c on c.leaf = i.id)
         select w.id, case when i.at < (w.s::timestamp at time zone 'Asia/Seoul') then 'B' else 'A' end as side,
                coalesce(sum((l->>'passed')::int + (l->>'failed')::int),0)::int as inspected,
                coalesce(sum((select sum((d->>'qty')::int) from jsonb_array_elements(coalesce(l->'defects','[]'::jsonb)) d where d->>'cause' = w.cause and (w.type is null or d->>'type' = w.type))),0)::int as defects
           from w join insp i on i.at >= (w.b::timestamp at time zone 'Asia/Seoul') and i.at < (w.e::timestamp at time zone 'Asia/Seoul')
           cross join lateral jsonb_array_elements(i.lines) l group by 1, 2`,
        [JSON.stringify(rows.map((r) => ({ id: r.id, cause: r.cause, type: r.defect_type, b: win.get(r.id)!.beforeFrom, s: win.get(r.id)!.start, e: win.get(r.id)!.afterTo }))), cls],
      )
    : [];
  const pick = (id: string, side: "B" | "A"): ImproveCount => {
    const c = counts.find((x) => x.id === id && x.side === side);
    return { inspected: c?.inspected ?? 0, defects: c?.defects ?? 0 };
  };
  const items = rows.map((r) => {
    const w = win.get(r.id)!;
    const before = pick(r.id, "B");
    const after = pick(r.id, "A");
    // 비교 기간이 겹치는 같은 원인의 다른 조치 — 어느 조치의 영향인지 나눌 수 없다
    const overlap = rows.filter((x) => x.id !== r.id && x.cause === r.cause && x.started_on < w.afterTo && (x.started_on >= w.beforeFrom || win.get(x.id)!.afterTo > w.beforeFrom)).length;
    return { ...r, days: w.days, beforeFrom: w.beforeFrom, afterTo: w.afterTo, before: { ...before, rate: rateOf(before) }, after: { ...after, rate: rateOf(after) }, verdict: improveVerdict(w.days, before, after), chance: chanceOf(before, after), overlap };
  });
  return { dataClass: cls, today: qx.today, items, total, rules: { minDays: IMPROVE_MIN_DAYS, maxDays: IMPROVE_MAX_DAYS, minInspected: IMPROVE_MIN_INSPECTED } };
});
