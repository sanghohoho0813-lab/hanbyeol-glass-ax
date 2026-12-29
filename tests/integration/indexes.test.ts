/** 색인 — 다른 표를 가리키는 열(외래키)에 색인이 없으면 기록이 쌓일수록 화면이 느려진다 */
import { expect, it } from "vitest";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "live";

/** 누가 했는지만 가리키는 열은 찾는 조건으로 쓰지 않는다 */
const PEOPLE = /^(created_by|approved_by|updated_by|decided_by|recorded_by|inspected_by|submitted_by|member_id|user_id|actor_id|author_id|owner_member_id|released_by|by_member_id|uploaded_by|confirmed_by|issued_by|cancelled_by)$/;

it("업무 표의 외래키에는 색인이 있다 (회사·사용자 표시 열 제외)", async () => {
  const C = await import("@/server/context");
  const rows = await C.asSystem((tx) =>
    tx.query<{ t: string; c: string; ref: string }>(
      `select k.conrelid::regclass::text as t, a.attname as c, k.confrelid::regclass::text as ref
         from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
        where k.contype = 'f' and k.connamespace = 'public'::regnamespace and a.attname <> 'company_id'
          and not exists (select 1 from pg_index i where i.indrelid = k.conrelid and (i.indkey[0] = a.attnum or (i.indkey[1] = a.attnum and exists (select 1 from pg_attribute c0 where c0.attrelid = k.conrelid and c0.attnum = i.indkey[0] and c0.attname = 'company_id'))))
        order by 1, 2`,
    ),
  );
  expect(rows.filter((r) => !PEOPLE.test(r.c)).map((r) => `${r.t}(${r.c}) → ${r.ref}`)).toEqual([]);
});
