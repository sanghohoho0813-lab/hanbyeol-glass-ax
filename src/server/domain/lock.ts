/** 회사 단위 잠금 — 원판·생산·일정을 바꾸는 명령은 다른 행을 건드리기 전에 이것부터 잡는다 (kernel의 planning 단계) */
import type { Tx } from "../sql";

export async function lockInventory(tx: Tx, companyId: string) {
  await tx.query(`select pg_advisory_xact_lock(hashtext($1))`, [`inv:${companyId}`]);
}
