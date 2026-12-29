/** 회사 단위 잠금 — 원판·생산·일정을 바꾸는 명령은 다른 행을 건드리기 전에 이것부터 잡는다 (kernel의 planning 단계) */
import { stateError } from "@/lib/shared/errors";
import type { Tx } from "../sql";

/** 앞사람의 저장이 이보다 오래 걸리면 기다리지 않고 알린다 (DB 연결이 모두 대기에 묶여 다른 화면까지 멈추지 않게) */
export const LOCK_WAIT_MS = 8_000;
export const LOCK_BUSY = "다른 사람이 생산·재고를 저장하는 중입니다. 잠시 뒤 다시 눌러주세요. (이번에 누른 내용은 저장되지 않았습니다)";

export async function lockInventory(tx: Tx, companyId: string, waitMs = LOCK_WAIT_MS) {
  await tx.query(`select set_config('lock_timeout', $1, true)`, [String(waitMs)]);
  try {
    await tx.query(`select pg_advisory_xact_lock(hashtext($1))`, [`inv:${companyId}`]);
  } catch (e) {
    if ((e as { code?: string }).code === "55P03") throw stateError(LOCK_BUSY);
    throw e;
  }
  // 대기 제한은 이 잠금에만 — 뒤이은 행 잠금은 원래대로
  await tx.query(`select set_config('lock_timeout', '0', true)`);
}
