/**
 * 시연 코스 (데모 배포 전용) — 견적 요청부터 원가 정산까지 한 사건을 실제 명령으로 진행
 *
 * 각 단계는 그 일을 실제로 하는 계정(거래처·영업·생산·대표)의 권한으로 기존 업무 명령을 그대로 실행한다.
 * 화면만 바꾸는 가짜 시연이 아니며, 같은 검증·감사 기록·업무 이벤트·실증 기록이 남는다 (데이터 분류는 DEMO).
 * 운영(live) 배포에서는 호출할 수 없다 (API가 404).
 */
import { AppError } from "@/lib/shared/errors";
import { addDays } from "@/lib/engine/calendar";
import { todaySeoul } from "@/lib/engine/calendar";
import { actorForMember } from "./auth";
import { asSystem, type Actor } from "./context";
import { executeCommand } from "./kernel";
import { lineQtyOf, type OrderLineRow } from "./domain/common";
import { COMMANDS } from "./registry";
import { autoIntake } from "./system";

export const COURSE_STEPS = ["request", "approve", "order", "plan", "produce", "inspect", "ship", "deliver"] as const;
export type CourseStep = (typeof COURSE_STEPS)[number];

export interface CourseCtx {
  rfqId?: string;
  caseNo?: string;
  quoteId?: string;
  orderId?: string;
  planIds?: string[];
  shipmentId?: string;
}

const ID = /^[a-z]{3}_[A-Za-z0-9_\-]{6,40}$/;

async function demoActors() {
  const rows = await asSystem((tx) =>
    tx.query<{ id: string; role: string }>(
      `select m.id, m.role from members m join companies c on c.id = m.company_id left join customers cu on cu.id = m.customer_id where c.data_class = 'DEMO' and m.active order by case m.role when 'ceo' then 1 when 'office' then 2 when 'production' then 3 else 4 end, cu.name`,
    ),
  );
  const pick = async (role: string) => {
    const r = rows.find((x) => x.role === role);
    const a = r ? await actorForMember(r.id) : null;
    if (!a) throw new AppError("STATE", `데모 ${role} 계정을 찾을 수 없습니다. 데모를 초기화해주세요.`);
    return a;
  };
  return { ceo: await pick("ceo"), office: await pick("office"), production: await pick("production"), customer: await pick("customer") };
}

let n = 0;
async function run<R = Record<string, unknown>>(name: string, actor: Actor, args: unknown): Promise<R> {
  const def = COMMANDS[name];
  if (!def) throw new Error(`no command ${name}`);
  const r = await executeCommand(def, actor, args, { idemKey: `course-${Date.now()}-${++n}-${Math.random().toString(36).slice(2, 8)}`, requestId: "demo-course", isDemo: true });
  return r.result as R;
}
const sys = <T>(sql: string, p: unknown[] = []) => asSystem((tx) => tx.query<T>(sql, p));
const ver = async (t: string, id: string) => (await sys<{ version: number }>(`select version from ${t} where id = $1`, [id]))[0]?.version ?? 1;

/** 시연 요청 규격: 로비 강화 도어(구멍 2개) + 로이·투명 강화 접합 난간 — 제조 가능 범위 안 (가상) */
function courseLines() {
  return [
    { label: "로비 강화 도어", kind: "TEMPERED", plies: [{ materialId: "CL10", process: "TEMPER" }], widthMm: 900, heightMm: 2100, qty: 4, edge: "PENCIL_POLISH", holes: [{ diameterMm: 14, xMm: 70, yMm: 1000 }, { diameterMm: 14, xMm: 70, yMm: 1150 }] },
    { label: "로이·투명 접합 난간", kind: "LAMINATED", plies: [{ materialId: "LE6", process: "TEMPER" }, { materialId: "CL6", process: "TEMPER" }], interlayer: "PVB_076", widthMm: 1200, heightMm: 1000, qty: 6, edge: "FLAT_POLISH" },
  ];
}

export async function runCourseStep(step: CourseStep, ctx: CourseCtx): Promise<CourseCtx> {
  const bad = () => new AppError("VALIDATION", "시연 코스 정보가 올바르지 않습니다. 처음부터 다시 시작하세요.");
  if (ctx.planIds !== undefined && (!Array.isArray(ctx.planIds) || ctx.planIds.length > 20)) throw bad();
  for (const v of [ctx.rfqId, ctx.quoteId, ctx.orderId, ctx.shipmentId, ...(ctx.planIds ?? [])]) if (v !== undefined && (typeof v !== "string" || !ID.test(v))) throw bad();
  const a = await demoActors();
  const need = <K extends keyof CourseCtx>(k: K): NonNullable<CourseCtx[K]> => {
    if (!ctx[k]) throw new AppError("STATE", "앞 단계를 먼저 실행해주세요.");
    return ctx[k] as NonNullable<CourseCtx[K]>;
  };
  switch (step) {
    case "request": {
      const key = `course${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
      const r = await run<{ rfqId: string; caseNo: string }>("rfq.submit", a.customer, { clientKey: key, siteName: "시연 현장 · ○○오피스 로비 (가상)", shipTo: "충북 청주 (가상)", requestedDate: addDays(todaySeoul(), 21), note: "시연 코스 요청 — 도면 PDF 첨부 가정", lines: courseLines() });
      await autoIntake(a.customer.companyId, r.rfqId, key, true);
      return { ...ctx, rfqId: r.rfqId, caseNo: r.caseNo };
    }
    case "approve": {
      const q = (await sys<{ id: string; version: number; status: string }>(`select id, version, status from quotes where rfq_id = $1 order by revision desc limit 1`, [need("rfqId")]))[0];
      if (!q) throw new AppError("STATE", "자동 계산된 견적이 없습니다.");
      if (q.status === "DRAFT") await run("quote.approve", a.office, { quoteId: q.id, expectedVersion: q.version, send: true });
      return { ...ctx, quoteId: q.id };
    }
    case "order": {
      const qid = need("quoteId");
      const st = (await sys<{ status: string }>(`select status from quotes where id = $1`, [qid]))[0]?.status;
      if (st === "SENT") await run("quote.accept", a.customer, { quoteId: qid, expectedVersion: await ver("quotes", qid) });
      const existing = (await sys<{ id: string }>(`select id from orders where quote_id = $1`, [qid]))[0];
      const orderId = existing?.id ?? (await run<{ orderId: string }>("order.confirm", a.customer, { quoteId: qid, poNo: "PO-시연-001" })).orderId;
      return { ...ctx, orderId };
    }
    case "plan": {
      const orderId = need("orderId");
      const r = await run<{ plans: { planId: string }[] }>("plan.build", a.production, { orderIds: [orderId] });
      return { ...ctx, planIds: r.plans.map((p) => p.planId) };
    }
    case "produce": {
      const orderId = need("orderId");
      for (const planId of need("planIds")) {
        const st = (await sys<{ status: string }>(`select status from cut_plans where id = $1`, [planId]))[0]?.status;
        if (st === "PLANNED") await run("plan.release", a.production, { planId, expectedVersion: await ver("cut_plans", planId) });
        if (st === "PLANNED" || st === "RELEASED") await run("plan.cutDone", a.production, { planId, expectedVersion: await ver("cut_plans", planId), workMinutes: 90 });
        for (const l of await sys<{ id: string; version: number }>(`select id, version from furnace_loads where cut_plan_id = $1 and status = 'PLANNED' order by load_no`, [planId])) await run("load.done", a.production, { loadId: l.id, expectedVersion: l.version });
      }
      // 접합: 강화까지 끝난 수량만큼 (서버가 재질별로 계산한 접합 가능 수량)
      const lines = await sys<OrderLineRow>(`select * from order_lines where order_id = $1`, [orderId]);
      const res = await sys<{ stage: string; lines: { orderLineId: string; good: number; defect: number; materialId?: string | null; plies?: boolean }[] }>(`select stage, lines from production_results where order_id = $1 and status = 'ACTIVE'`, [orderId]);
      const lam = lines.map((l) => ({ l, q: lineQtyOf(l, res, []) })).filter((x) => x.q.laminated && x.q.lamCap > 0);
      if (lam.length) await run("result.record", a.production, { orderId, stage: "LAMINATE", lines: lam.map((x) => ({ orderLineId: x.l.id, good: x.q.lamCap, defect: 0 })), workMinutes: 60 });
      return ctx;
    }
    case "inspect": {
      const orderId = need("orderId");
      const lines = await sys<{ id: string; progress: { inspectable?: number } }>(`select id, progress from order_lines where order_id = $1`, [orderId]);
      const ls = lines.filter((l) => (l.progress?.inspectable ?? 0) > 0).map((l) => ({ orderLineId: l.id, passed: l.progress.inspectable!, failed: 0 }));
      if (ls.length) await run("inspection.record", a.production, { orderId, lines: ls, note: "시연 코스 검사" });
      return ctx;
    }
    case "ship": {
      const orderId = need("orderId");
      const lines = await sys<{ id: string; passed_qty: number; shipped_qty: number }>(`select id, passed_qty, shipped_qty from order_lines where order_id = $1`, [orderId]);
      const ls = lines.filter((l) => l.passed_qty > l.shipped_qty).map((l) => ({ orderLineId: l.id, qty: l.passed_qty - l.shipped_qty }));
      if (!ls.length) throw new AppError("STATE", "출하할 합격 수량이 없습니다.");
      const sh = await run<{ shipmentId: string }>("shipment.create", a.office, { orderId, plannedDate: todaySeoul(), lines: ls });
      await run("shipment.dispatch", a.office, { shipmentId: sh.shipmentId, expectedVersion: await ver("shipments", sh.shipmentId), vehicle: "5톤 윙바디 (가상)", driver: "배송 기사", deliveryCost: 68000 });
      return { ...ctx, shipmentId: sh.shipmentId };
    }
    case "deliver": {
      const id = need("shipmentId");
      const st = (await sys<{ status: string }>(`select status from shipments where id = $1`, [id]))[0]?.status;
      if (st === "DISPATCHED") await run("shipment.deliver", a.customer, { shipmentId: id, expectedVersion: await ver("shipments", id), receivedBy: "현장 소장 (가상)" });
      return ctx;
    }
  }
}
