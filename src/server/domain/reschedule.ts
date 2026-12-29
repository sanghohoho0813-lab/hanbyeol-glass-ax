/** 일정 다시 계산 → 저장 — 생산·출하·원판 입고가 함께 쓴다 (서로 부르는 파일이 돌지 않게 따로 둔다) */
import { STAGES } from "@/lib/engine/schedule";
import { newId, type Cx } from "../kernel";
import { activeConfig, materials, remainingWork, shipDates } from "./common";

/** 이번 일로 약속일을 넘기게 된 주문 (전에는 지킬 수 있었던 것) */
export interface NewlyLate {
  orderId: string;
  caseNo: string;
  due: string;
  /** null = 맞는 원판 규격이 없어 날짜를 말할 수 없음 */
  ship: string | null;
}

/**
 * 열린 주문 전체의 공정 일정을 다시 계산해 production_jobs·출하 예정일 저장, 변경 전후 비교 반환.
 * 저장한 출하 예정일은 거래처 화면에도 나온다 → 약속일을 넘기게 된 주문은 조용히 바뀌지 않게 내부에 알린다 (why: 무엇 때문에).
 */
export async function rescheduleAll(cx: Cx, why = "일정 다시 계산") {
  const cfg = await activeConfig(cx.tx);
  const work = await remainingWork(cx.tx, cfg, await materials(cx.tx), cx.today);
  const late: NewlyLate[] = [];
  if (!work.length) return { impacts: [], items: [], late };
  const res = shipDates(work, cfg, cx.today);
  const impacts: { caseNo: string; before: string | null; after: string | null; due?: string; late: boolean }[] = [];
  for (const it of res.items) {
    const o = work.find((x) => x.id === it.id)!;
    // 만들 것이 끝난 주문은 잡아 둔 출하일을 지킨다 (다른 계획을 세울 때마다 하루씩 밀리지 않게). 약속보다 늦게 잡혀 있던 날짜는 지키지 않는다 — 이미 지난 날짜면 다음 근무일로
    // 들어갈 원판 규격이 없는 주문은 만들 수 없다 → 날짜를 적지 않는다
    const ship = o.noSheet ? null : !it.slots.length && o.plannedShip && o.plannedShip > it.shipDate && (!it.due || o.plannedShip <= it.due) ? o.plannedShip : it.shipDate;
    if (o.plannedShip !== ship) impacts.push({ caseNo: o.caseNo, before: o.plannedShip, after: ship, due: it.due, late: !it.onTime });
    if (it.due && !(o.plannedShip && o.plannedShip > it.due) && (ship === null ? o.plannedShip !== null : ship > it.due)) late.push({ orderId: it.id, caseNo: o.caseNo, due: it.due, ship });
    await cx.tx.query(`update orders set planned_ship_date = $2 where id = $1`, [it.id, ship]);
    await cx.tx.query(`delete from production_jobs where order_id = $1 and status = 'PLANNED'`, [it.id]);
    if (o.noSheet) continue;
    // 일정에 남은 공정 = 아직 만들 것이 있다 → 재제작이 생기면 '완료'가 아니라 다시 '진행' (완료인데 미래 날짜로 보이던 문제)
    // 일정에서 빠진 공정 = 남은 것이 없다 → 진행이던 공정은 '완료'
    await cx.tx.query(`update production_jobs set status = 'DONE', updated_at = now() where order_id = $1 and status = 'IN_PROGRESS' and not (stage = any($2))`, [it.id, it.slots.map((s) => s.stage)]);
    for (const s of it.slots) {
      // 순서는 남은 공정끼리 다시 세지 않고 공정 고유 순서로 (끝난 공정과 번호가 겹치지 않게)
      const seq = STAGES.indexOf(s.stage) + 1;
      await cx.tx.query(
        `insert into production_jobs (id, company_id, order_id, stage, seq, planned_start, planned_end, work_sec, status) values ($1,$2,$3,$4,$5,$6,$7,$8,'PLANNED') on conflict (order_id, stage) do update set planned_start = excluded.planned_start, planned_end = excluded.planned_end, work_sec = excluded.work_sec, seq = excluded.seq, status = case when production_jobs.status in ('DONE','IN_PROGRESS') then 'IN_PROGRESS' else excluded.status end, updated_at = now()`,
        [newId("job"), cx.actor.companyId, it.id, s.stage, seq, s.start, s.end, s.sec],
      );
    }
  }
  for (const l of late) await cx.emit({ type: "ORDER_LATE_RISK", entityType: "order", entityId: l.orderId, caseNo: l.caseNo, payload: { due: l.due, ship: l.ship, reason: why } });
  return { impacts, late, items: res.items.map((i) => ({ caseNo: i.caseNo, shipDate: i.shipDate, due: i.due, onTime: i.onTime, lateDays: i.lateDays })), overloaded: res.overloaded };
}
