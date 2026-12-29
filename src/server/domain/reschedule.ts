/** 일정 다시 계산 → 저장 — 생산·출하·원판 입고가 함께 쓴다 (서로 부르는 파일이 돌지 않게 따로 둔다) */
import { STAGES } from "@/lib/engine/schedule";
import { newId, registerPlanningHook, type Cx } from "../kernel";
import { elevated } from "../context";
import { activeConfig, materials, remainingWork, shipDates } from "./common";
import { lockInventory } from "./lock";

/** 약속일을 넘기게 됐는데 아직 알리지 않은 주문 */
export interface NewlyLate {
  orderId: string;
  caseNo: string;
  due: string;
  /** 이번 일 때문인가 — false면 이 일을 하기 전에 이미 늦어져 있던 것 (날이 지났거나 진행이 바뀌어서 — 엉뚱한 일을 탓하지 않는다) */
  caused: boolean;
  /** null = 맞는 원판 규격이 없어 날짜를 말할 수 없음 */
  ship: string | null;
}

/** 지금 기준 열린 주문 전체의 예상 출하 (저장하지 않음) */
async function shipsNow(cx: Cx) {
  const cfg = await activeConfig(cx.tx);
  const work = await remainingWork(cx.tx, cfg, await materials(cx.tx), cx.today);
  const res = shipDates(work, cfg, cx.today);
  const items = res.items.map((it) => {
    const o = work.find((x) => x.id === it.id)!;
    // 만들 것이 끝난 주문은 잡아 둔 출하일을 지킨다 (다른 계획을 세울 때마다 하루씩 밀리지 않게). 약속보다 늦게 잡혀 있던 날짜는 지키지 않는다 — 이미 지난 날짜면 다음 근무일로
    // 들어갈 원판 규격이 없는 주문은 만들 수 없다 → 날짜를 적지 않는다
    const ship = o.noSheet ? null : !it.slots.length && o.plannedShip && o.plannedShip > it.shipDate && (!it.due || o.plannedShip <= it.due) ? o.plannedShip : it.shipDate;
    return { it, o, ship, late: !!it.due && (ship === null || ship > it.due) };
  });
  return { items, overloaded: res.overloaded };
}

registerPlanningHook(async (cx, kind) => {
  await lockInventory(cx.tx, cx.actor.companyId);
  // 거래처의 발주 확정도 다른 주문의 일정을 바꾼다 → 서버가 내부 권한으로 계산하고, 결과는 거래처에 돌려주지 않는다
  if (kind !== "RESCHEDULE") return;
  const now = cx.actor.role === "customer" ? await elevated(cx.tx, () => shipsNow(cx)) : await shipsNow(cx);
  cx.shipsBefore = new Map(now.items.map((x) => [x.it.id, { ship: x.ship, late: x.late }]));
});

/**
 * 열린 주문 전체의 공정 일정을 다시 계산해 production_jobs·출하 예정일 저장, 변경 전후 비교 반환.
 * 저장한 출하 예정일은 거래처 화면에도 나온다 → 약속일을 넘기게 된 주문은 조용히 바뀌지 않게 내부에 알린다.
 * except: 이 일로 새로 생긴 주문처럼, 늦는다는 것을 다른 알림이 이미 말해 주는 주문
 * 저장된 날짜는 며칠 전 값일 수 있다 → '이 일 때문'(why)인지는 명령을 시작할 때 오늘 기준으로 다시 계산한 값(cx.shipsBefore)과 견줘서만 말한다.
 */
export async function rescheduleAll(cx: Cx, why = "일정 다시 계산", except?: string) {
  if (!cx.shipsBefore) throw new Error(`${cx.command}: rescheduleAll을 부르는 명령은 planning: "RESCHEDULE"이어야 합니다`);
  const { items, overloaded } = await shipsNow(cx);
  cx.shipsAfter = new Map(items.map((x) => [x.it.id, { ship: x.ship, late: x.late }]));
  const late: NewlyLate[] = [];
  const impacts: { caseNo: string; before: string | null; after: string | null; due?: string; late: boolean }[] = [];
  for (const { it, o, ship, late: isLate } of items) {
    if (o.plannedShip !== ship) impacts.push({ caseNo: o.caseNo, before: o.plannedShip, after: ship, due: it.due, late: isLate });
    // 이미 같은 말을 했는가: '날짜를 말할 수 없음'과 '이 날짜로 늦음'은 다른 소식이다 (규격이 생겨 날짜가 나왔는데 늦으면 그 날짜를 알려야 한다)
    const told = ship === null ? o.shipUnknown : !!it.due && !!o.plannedShip && o.plannedShip > it.due;
    if (isLate && !told && it.id !== except) late.push({ orderId: it.id, caseNo: o.caseNo, due: it.due!, ship, caused: !cx.shipsBefore.get(it.id)?.late });
    await cx.tx.query(`update orders set planned_ship_date = $2, ship_unknown = $3 where id = $1`, [it.id, ship, ship === null]);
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
  for (const l of late) await cx.emit({ type: "ORDER_LATE_RISK", entityType: "order", entityId: l.orderId, caseNo: l.caseNo, payload: { due: l.due, ship: l.ship, reason: l.caused ? why : "오늘 기준으로 다시 계산한 결과" } });
  return { impacts, late, items: items.map(({ it, ship, late: isLate }) => ({ caseNo: it.caseNo, shipDate: ship, due: it.due, onTime: !isLate, lateDays: it.lateDays })), overloaded };
}
