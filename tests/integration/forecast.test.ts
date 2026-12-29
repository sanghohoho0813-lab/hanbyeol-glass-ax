/**
 * 지금 기준 출하 예상 — 저장된 계획일만 믿어서 지연 위험을 놓치던 결함의 재발 방지
 * ① 계획 전 주문도 잡는다 ② 날이 지나 낡은 계획을 다시 계산한다 ③ 화면·코치·AI·긴급 미리보기가 같은 값
 * ④ 만들 것이 끝난 주문의 출하일이 다른 계획 때문에 밀리지 않는다 ⑤ 거래처에는 내부 예상을 보내지 않는다
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let sys: typeof import("@/server/context").asSystem;
let seq = 0;
const NOW = new Date("2026-11-30T11:00:00+09:00");
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = async <T>(key: string, name: string, args: unknown = {}, now = NOW) => (await K.executeQuery(R.queryByName(name)!, actor(key), args, now)) as T;
const c = async <T>(key: string, name: string, args: unknown, now = NOW) => (await K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `fc-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now })).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => sys((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;
type Late = { id: string; case_no: string; promised_date: string; planned_ship_date: string | null; forecast_ship: string; late_days: number };
type Dash = { lateRisk: Late[]; lateSum: { count: number } };
type BoardOrder = { id: string; case_no: string; status: string; promised_date: string | null; planned_ship_date: string | null; forecast_ship: string | null; late: boolean; late_days: number };

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  sys = (await import("@/server/context")).asSystem;
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("지금 기준 출하 예상", () => {
  it("계획 전 주문도 약속일을 못 맞추면 지연 위험으로 잡는다", async () => {
    const o = (await rows<{ id: string }>(`select id from orders where status = 'CONFIRMED' order by case_no limit 1`))[0];
    expect(o, "계획 전 주문").toBeTruthy();
    // 발주 확정 직후: 저장된 계획 출하일이 아직 없다
    await rows(`update orders set promised_date = '2026-11-30', planned_ship_date = null where id = $1`, [o.id]);
    const d = await q<Dash>("office", "ax.dashboard");
    const hit = d.lateRisk.find((x) => x.id === o.id)!;
    expect(hit, "약속일이 오늘인데 아무것도 만들지 않은 주문").toBeTruthy();
    expect(hit.planned_ship_date).toBeNull();
    expect(hit.forecast_ship > "2026-11-30").toBe(true);
    expect(hit.late_days).toBeGreaterThan(0);
  });

  it("날이 지나면 저장된 계획은 그대로여도 예상은 다시 계산된다", async () => {
    const later = new Date("2026-12-14T10:00:00+09:00");
    const b = await q<{ orders: BoardOrder[] }>("production", "prod.board", {}, later);
    const open = b.orders.filter((x) => ["SCHEDULED", "IN_PRODUCTION"].includes(x.status));
    expect(open.length).toBeGreaterThan(0);
    for (const o of open) {
      expect(o.planned_ship_date! < "2026-12-14", `${o.case_no} 저장된 계획은 옛 날짜`).toBe(true);
      expect(o.forecast_ship! >= "2026-12-14", `${o.case_no} 예상은 오늘 이후`).toBe(true);
      expect(o.late).toBe(o.promised_date! < o.forecast_ship!);
    }
  });

  it("대시보드·생산계획·주문 상세·코치·AI·긴급 미리보기가 같은 주문을 같은 날짜로 말한다", async () => {
    const d = await q<Dash>("ceo", "ax.dashboard");
    const b = await q<{ orders: BoardOrder[] }>("ceo", "prod.board");
    const late = b.orders.filter((o) => o.late && o.status !== "ON_HOLD");
    expect(d.lateSum.count).toBe(late.length);
    expect(late.length).toBeGreaterThan(0);
    const { missionCandidates } = await import("@/server/domain/evidence");
    const missions = (await sys((tx) => missionCandidates(tx, "ceo", "2026-11-30", ids.members.ceo.id, NOW))).filter((m) => m.kind === "LATE_RISK");
    expect(new Set(missions.map((m) => m.targetId))).toEqual(new Set(late.slice(0, 10).map((o) => o.id)));
    const ai = JSON.stringify(await q("ceo", "ai.run", { actionId: "PRODUCTION_MERGE_ANALYSIS" }));
    expect(ai).not.toContain("undefined");
    for (const o of late) {
      const det = await q<{ forecast: { ship: string; lateDays: number } }>("ceo", "order.detail", { orderId: o.id });
      expect([det.forecast.ship, det.forecast.lateDays], o.case_no).toEqual([o.forecast_ship, o.late_days]);
      if (["READY_TO_SHIP", "PARTIALLY_SHIPPED"].includes(o.status)) continue;
      const r = await q<{ before: { shipDate: string } }>("ceo", "schedule.rushPreview", { orderId: o.id });
      expect(r.before.shipDate, o.case_no).toBe(o.forecast_ship);
    }
  });

  it("일정을 다시 계산해 저장하면 저장값 = 예상 (계산이 하나)", async () => {
    await c("production", "schedule.recompute", {});
    const b = await q<{ orders: BoardOrder[] }>("production", "prod.board");
    for (const o of b.orders.filter((x) => ["CONFIRMED", "SCHEDULED", "IN_PRODUCTION"].includes(x.status))) expect(o.planned_ship_date, o.case_no).toBe(o.forecast_ship);
  });

  it("재제작이 남은 공정은 '완료'가 아니라 다시 '진행' · 남은 것이 없는 공정은 '완료'", async () => {
    const o = (await rows<{ id: string }>(`select o.id from orders o join rework_orders w on w.order_id = o.id and w.status = 'OPEN' where o.status = 'IN_PRODUCTION' limit 1`))[0];
    expect(o, "재제작이 열린 주문").toBeTruthy();
    await c("production", "schedule.recompute", {});
    const d = await q<{ jobs: { stage: string; seq: number; status: string; planned_start: string }[]; lines: { needCut: number }[] }>("production", "order.detail", { orderId: o.id });
    expect(d.lines.reduce((s, l) => s + l.needCut, 0), "다시 재단할 조각").toBeGreaterThan(0);
    for (const j of d.jobs) {
      // 끝난 공정이 앞으로의 날짜를 갖거나, 남은 공정이 완료로 보이면 안 된다
      if (j.status === "DONE") expect(j.planned_start <= "2026-11-30", `${j.stage} 완료인데 미래 날짜`).toBe(true);
    }
    expect(d.jobs.find((j) => j.stage === "CUT")!.status).toBe("IN_PROGRESS");
    expect(new Set(d.jobs.map((j) => j.seq)).size, "공정 순서 번호 중복 없음").toBe(d.jobs.length);
    expect(d.jobs.map((j) => j.stage)).toEqual(["CUT", "DRILL", "EDGE", "TEMPER", "LAMINATE", "INSPECT"].filter((x) => d.jobs.some((j) => j.stage === x)));
  });

  it("진행 막대: 접합유리는 완성품 기준으로 세어 다 재단하면 '완료' · 재제작이 있으면 남은 만큼 덜 찬다", async () => {
    type D = { lines: { qty: number; cut_qty: number; tempered_qty: number; failed_qty: number; needsLaminate: boolean; left: { cut: number; temper: number; laminate: number; inspect: number } }[] };
    const lam = (await rows<{ id: string }>(`select o.id from orders o join order_lines l on l.order_id = o.id where o.status = 'IN_PRODUCTION' and l.spec->>'kind' = 'LAMINATED' and l.cut_qty = l.qty limit 1`))[0];
    expect(lam, "재단이 끝난 접합 주문").toBeTruthy();
    const l = (await q<D>("production", "order.detail", { orderId: lam.id })).lines.find((x) => x.needsLaminate)!;
    // 예전에는 분모에 겹수 2를 곱해 20/40으로 보였다
    expect([l.cut_qty, l.cut_qty + l.left.cut]).toEqual([l.qty, l.qty]);
    const rw = (await rows<{ id: string }>(`select o.id from orders o join rework_orders w on w.order_id = o.id and w.status = 'OPEN' where o.status = 'IN_PRODUCTION' limit 1`))[0];
    const r = (await q<D>("production", "order.detail", { orderId: rw.id })).lines.find((x) => x.failed_qty > 0)!;
    expect(r.left.cut).toBe(r.failed_qty);
    expect(r.left.temper).toBe(r.failed_qty);
  });

  it("검사 대기 수량: 이미 검사한 수량(합격·불합격)은 빼고, 주문 화면과 품질 화면이 같다 (오래된 검사도 센다)", async () => {
    type D = { lines: { id: string; qty: number; passed_qty: number; inspectWaiting: number }[] };
    type Qv = { pending: { orderId: string; orderLineId: string; ready: number }[] };
    const all = await rows<{ order_id: string; id: string; insp: number }>(
      `select l.order_id, l.id, coalesce((select sum((x->>'passed')::int + (x->>'failed')::int) from inspections i, jsonb_array_elements(i.lines) x where i.order_id = l.order_id and i.status = 'ACTIVE' and x->>'orderLineId' = l.id), 0)::int as insp from order_lines l join orders o on o.id = l.order_id where o.status in ('IN_PRODUCTION','SCHEDULED','READY_TO_SHIP','PARTIALLY_SHIPPED')`,
    );
    const inspected = all.filter((x) => x.insp > 0);
    expect(inspected.length, "검사 기록이 있는 진행 주문").toBeGreaterThan(0);
    // 90일보다 오래된 검사로 바꿔도 대기 수량이 되살아나지 않는다
    await rows(`update inspections set inspected_at = now() - interval '200 days'`);
    const pending = (await q<Qv>("production", "quality.overview", {})).pending;
    for (const x of inspected) {
      const l = (await q<D>("production", "order.detail", { orderId: x.order_id })).lines.find((y) => y.id === x.id)!;
      expect(pending.find((p) => p.orderLineId === x.id)?.ready ?? 0).toBe(l.inspectWaiting);
      expect(l.inspectWaiting).toBeLessThanOrEqual(l.qty);
    }
    const done = inspected.find((x) => !pending.some((p) => p.orderLineId === x.id));
    expect(done, "다 검사한 줄은 대기 목록에 없다").toBeTruthy();
  });

  it("만들 것이 끝난 주문은 잡아 둔 출하일을 지키고, 지난 날짜일 때만 다음 근무일로 옮긴다", async () => {
    const o = (await rows<{ id: string }>(`select id from orders where status = 'READY_TO_SHIP' limit 1`))[0];
    expect(o, "출하 준비 주문").toBeTruthy();
    const plan = async () => (await rows<{ d: string }>(`select planned_ship_date as d from orders where id = $1`, [o.id]))[0].d;
    await rows(`update orders set promised_date = '2026-12-04' where id = $1`, [o.id]);
    await rows(`update orders set planned_ship_date = '2026-12-03' where id = $1`, [o.id]);
    await c("production", "schedule.recompute", {});
    expect(await plan()).toBe("2026-12-03");
    // 예전에는 다시 계산할 때마다 하루씩 뒤로 밀려 거래처에 '늦어질 수 있음'이 떴다
    await rows(`update orders set planned_ship_date = '2026-11-30' where id = $1`, [o.id]);
    await c("production", "schedule.recompute", {});
    expect(await plan()).toBe("2026-11-30");
    await rows(`update orders set planned_ship_date = '2026-11-27' where id = $1`, [o.id]);
    await c("production", "schedule.recompute", {});
    expect(await plan()).toBe("2026-11-30");
    // 약속보다 늦게 잡혀 있던 날짜는 지키지 않는다 (거래처에 '약속일보다 늦음'이 잘못 뜨지 않게)
    await rows(`update orders set promised_date = '2026-12-01', planned_ship_date = '2026-12-03' where id = $1`, [o.id]);
    await c("production", "schedule.recompute", {});
    expect(await plan()).toBe("2026-11-30");
  });

  it("거래처에는 내부 예상 출하일·지체상금을 보내지 않는다", async () => {
    for (const k of ["custA", "custB", "custC", "custD"]) {
      const h = await q<{ orders: { id: string }[] }>(k, "portal.home");
      expect(JSON.stringify(h)).not.toMatch(/forecast|late_?days|late_?fee/i);
      for (const o of h.orders) expect(JSON.stringify(await q(k, "portal.order", { orderId: o.id }))).not.toMatch(/forecast|late_?days|late_?fee/i);
    }
  });
});
