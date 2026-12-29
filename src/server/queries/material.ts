/** 원판 소요·발주 — 확정 주문 전체의 원판 부족, 언제까지 발주해야 하는지, 들어올 원판 (단가 없음 · 거래처는 볼 수 없음) */
import { addWorkdays, workdaysBetween } from "@/lib/engine/calendar";
import { arrivalIfOrderedToday } from "@/lib/engine/material";
import { v } from "@/lib/shared/v";
import { query } from "../kernel";
import { activeConfig, materialPlan, materials, sheetStock, shipForecast, skus } from "../domain/common";

export interface NeedOrder {
  id: string;
  case_no: string;
  customer_name: string;
  promised_date: string | null;
  /** 이 규격에서 새로 발주해야 하는 장수 */
  sheets: number;
  forecast_ship: string | null;
  late_days: number;
  /** 약속일을 지키려면 늦어도 발주할 날 (지금 일정 기준 어림 · 오늘 발주해도 늦으면 null) */
  order_by: string | null;
}
export interface NeedSku {
  skuId: string;
  materialId: string;
  materialName: string;
  widthMm: number;
  heightMm: number;
  onHand: number;
  reserved: number;
  available: number;
  /** 확정 주문이 재고에서 쓸 장수 (아직 계획·예약 전) */
  fromStock: number;
  /** 입고 예정 장수 · 그중 확정 주문 몫 */
  incoming: number;
  fromIncoming: number;
  /** 새로 발주할 장수: 주문마다 따로 재단 / 같은 재질을 한꺼번에 재단 */
  toOrder: number;
  toOrderTogether: number;
  orderBy: string | null;
  /** 오늘 발주해도 약속일을 넘기는 주문 수 */
  alreadyLate: number;
  lastSupplier: string;
  orders: NeedOrder[];
}

export const materialNeeds = query({ name: "material.needs", roles: ["ceo", "office", "production"], args: v.obj({}) }).run(async (qx) => {
  const { tx, today } = qx;
  const [cfg, mats, sk, stock] = await Promise.all([activeConfig(tx), materials(tx), skus(tx), sheetStock(tx)]);
  const plan = await materialPlan(tx, cfg, today);
  const forecast = await shipForecast(tx, today, cfg, mats, plan);
  const purchases = await tx.query<{ id: string; sku_id: string; supplier: string; qty: number; received_qty: number; ordered_on: string; expected_on: string; status: string; note: string; version: number; created_by_name: string | null }>(
    `select p.id, p.sku_id, p.supplier, p.qty, p.received_qty, p.ordered_on, p.expected_on, p.status, p.note, p.version, m.name as created_by_name from sheet_orders p left join members m on m.id = p.created_by where p.status = 'ORDERED' order by p.expected_on, p.created_at`,
  );
  const recent = await tx.query<{ id: string; sku_id: string; supplier: string; qty: number; received_qty: number; ordered_on: string; expected_on: string; status: string }>(`select id, sku_id, supplier, qty, received_qty, ordered_on, expected_on, status from sheet_orders where status <> 'ORDERED' order by updated_at desc limit 8`);
  const suppliers = new Map((await tx.query<{ sku_id: string; supplier: string }>(`select distinct on (sku_id) sku_id, supplier from (select sku_id, supplier, created_at from sheet_orders where supplier <> '' union all select sku_id, supplier, created_at from sheet_lots where supplier <> '') s order by sku_id, created_at desc`)).map((r) => [r.sku_id, r.supplier]));
  const waiting = [...plan.orders.values()].filter((o) => o.release);
  const heads = new Map((await tx.query<{ id: string; case_no: string; promised_date: string | null; customer_name: string }>(`select o.id, o.case_no, o.promised_date, c.name as customer_name from orders o join customers c on c.id = o.customer_id where o.id = any($1)`, [waiting.map((o) => o.orderId)])).map((r) => [r.id, r]));

  const needOrder = (orderId: string, sheets: number): NeedOrder | null => {
    const h = heads.get(orderId);
    if (!h) return null;
    const f = forecast.get(orderId);
    const slack = f && h.promised_date ? (f.ship <= h.promised_date ? workdaysBetween(f.ship, h.promised_date, cfg) : -1) : null;
    return { id: h.id, case_no: h.case_no, customer_name: h.customer_name, promised_date: h.promised_date, sheets, forecast_ship: f?.ship ?? null, late_days: f?.lateDays ?? 0, order_by: slack !== null && slack >= 0 ? addWorkdays(today, slack, cfg) : null };
  };
  const incomingBy = new Map<string, number>();
  for (const p of purchases) incomingBy.set(p.sku_id, (incomingBy.get(p.sku_id) ?? 0) + Math.max(0, p.qty - p.received_qty));
  const freeIn = new Map<string, number>();
  for (const i of plan.freeIncoming) freeIn.set(i.skuId, (freeIn.get(i.skuId) ?? 0) + i.qty);

  const rows: NeedSku[] = sk.map((s) => {
    const m = mats.find((x) => x.id === s.materialId);
    const st = stock[s.id] ?? { onHand: 0, reserved: 0, available: 0 };
    const orders = waiting
      .map((o) => ({ o, n: o.claims.filter((c) => c.skuId === s.id && c.from === "ORDER").reduce((t, c) => t + c.sheets, 0) }))
      .filter((x) => x.n > 0)
      .map((x) => needOrder(x.o.orderId, x.n))
      .filter((x): x is NeedOrder => x !== null)
      .sort((a, b) => (a.promised_date ?? "9999").localeCompare(b.promised_date ?? "9999") || a.case_no.localeCompare(b.case_no));
    const by = orders.map((o) => o.order_by).filter((d): d is string => d !== null).sort();
    const alreadyLate = orders.filter((o) => o.promised_date && o.late_days > 0).length;
    const t = plan.toOrder.find((x) => x.skuId === s.id);
    const incoming = incomingBy.get(s.id) ?? 0;
    return {
      skuId: s.id,
      materialId: s.materialId,
      materialName: m?.name ?? s.materialId,
      widthMm: s.widthMm,
      heightMm: s.heightMm,
      onHand: st.onHand,
      reserved: st.reserved,
      available: st.available,
      fromStock: Math.max(0, st.available) - (plan.free[s.id] ?? 0),
      incoming,
      fromIncoming: incoming - (freeIn.get(s.id) ?? 0),
      toOrder: t?.separate ?? 0,
      toOrderTogether: t?.together ?? 0,
      orderBy: by[0] ?? null,
      alreadyLate,
      lastSupplier: suppliers.get(s.id) ?? "",
      orders,
    };
  });
  // 원판을 기다리는 주문: 발주가 필요하거나 입고 예정분을 기다림
  const wait = waiting
    .map((o) => ({ ...needOrder(o.orderId, o.toOrder)!, material_on: o.release!, from_incoming: o.claims.filter((c) => c.from === "INCOMING").reduce((t, c) => t + c.sheets, 0) }))
    .filter((x) => x.id)
    .sort((a, b) => a.material_on.localeCompare(b.material_on) || a.case_no.localeCompare(b.case_no));
  return {
    today,
    leadDays: cfg.purchaseLeadDays,
    arrivalIfToday: arrivalIfOrderedToday(today, cfg),
    skus: rows,
    waiting: wait,
    purchases: purchases.map((p) => ({ ...p, left: Math.max(0, p.qty - p.received_qty), overdue: p.expected_on < today })),
    recent,
    toOrderSkus: rows.filter((r) => r.toOrder > 0).length,
    toOrderSheets: rows.reduce((t, r) => t + r.toOrder, 0),
    overdue: purchases.filter((p) => p.expected_on < today).length,
  };
});
