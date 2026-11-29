/** 운영 자료 이관 조회: 미리보기(저장 전 검사) · 이관 기록 */
import { v } from "@/lib/shared/v";
import { query } from "../kernel";
import { KINDS, assertRole, checkRows, rowsArg, summary } from "../domain/importer";

export const importPreview = query({ name: "import.preview", roles: ["ceo", "office"], args: v.obj({ kind: v.oneOf(KINDS, "자료 종류"), rows: rowsArg }) }).run(async (qx, a) => {
  assertRole(a.kind, qx.actor.role);
  const rows = await checkRows(qx.tx, a.kind, a.rows);
  return { kind: a.kind, rows, summary: summary(rows) };
});

export const importList = query({ name: "import.list", roles: ["ceo", "office"], args: v.obj({}) }).run(async (qx) => {
  return qx.tx.query(`select b.id, b.kind, b.file_name, b.status, b.rows_total, b.rows_created, b.rows_skipped, b.data_class, b.created_at, b.reverted_at, b.revert_reason, b.version, m.name as created_by_name from import_batches b left join members m on m.id = b.created_by order by b.created_at desc limit 50`);
});

