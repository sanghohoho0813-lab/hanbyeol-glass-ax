/** 출력 문서 — 역할별 내용 · 거래처 격리 · 금액 일치 · 효력 표시 · 회사 정보 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let sys: typeof import("@/server/context").asSystem;
const NOW = new Date("2026-11-30T11:00:00+09:00");

function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = <T>(key: string, name: string, args: unknown = {}, now = NOW) => K.executeQuery(R.queryByName(name)!, actor(key), args, now) as Promise<T>;
let seq = 0;
const c = async <T>(key: string, name: string, args: unknown) => (await K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `pr-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now: NOW })).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => sys((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;

interface QDoc { quote: { id: string; total: number; supply_amount: number; vat: number }; lines: { qty: number; unit_price: number; amount: number }[]; supplier: { bizNo: string; name: string; info: Record<string, string>; missing: string[] }; stamp: { text: string } | null }
interface SDoc { shipment: { id: string; order_id: string }; lines: { qty: number; unit_price?: number; amount?: number }[]; withPrice: boolean; supply: number | null; vat: number | null; total: number | null; invoice: { total: number; supply_amount: number } | null; stamp: { text: string } | null }

const INTERNAL_KEYS = ["est_cost", "estCost", "margin", "floor_price", "recommended", "unit_cost", "costing", "delivery_cost", "priority", "note_internal", "decision_note"];

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  sys = (await import("@/server/context")).asSystem;
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

const custOf = (key: string) => ids.members[key].customerId!;

describe("견적서", () => {
  it("거래처: 자기 발송 견적만 · 금액이 견적과 같고 내부 값이 없다", async () => {
    const [sent] = await rows<{ id: string; total: number }>(`select id, total from quotes where customer_id = $1 and sent_at is not null and supply_amount > 0 order by sent_at desc limit 1`, [custOf("custA")]);
    const d = await q<QDoc>("custA", "portal.docQuote", { quoteId: sent.id });
    expect(d.quote.total).toBe(sent.total);
    expect(d.lines.reduce((t, l) => t + l.amount, 0)).toBe(d.quote.supply_amount);
    expect(d.quote.supply_amount + d.quote.vat).toBe(d.quote.total);
    expect(d.supplier.name).toBeTruthy();
    expect(d.supplier.missing).toEqual([]); // 거래처에는 '미입력' 내부 안내를 보내지 않는다
    const text = JSON.stringify(d);
    for (const k of INTERNAL_KEYS) expect(text, k).not.toContain(k);
  });
  it("거래처: 다른 거래처 견적 · 아직 보내지 않은 견적은 없는 것으로 보인다", async () => {
    const [other] = await rows<{ id: string }>(`select id from quotes where customer_id = $1 and sent_at is not null limit 1`, [custOf("custB")]);
    await expect(q("custA", "portal.docQuote", { quoteId: other.id })).rejects.toThrow(/찾을 수 없/);
    const drafts = await rows<{ id: string; customer_id: string }>(`select id, customer_id from quotes where sent_at is null and supply_amount > 0`);
    expect(drafts.length).toBeGreaterThan(0);
    for (const dr of drafts) {
      const key = Object.keys(ids.members).find((k) => ids.members[k].customerId === dr.customer_id);
      if (key) await expect(q(key, "portal.docQuote", { quoteId: dr.id })).rejects.toThrow(/찾을 수 없/);
    }
  });
  it("거래처는 내부용 문서 조회를, 생산 담당은 견적서를 열 수 없다", async () => {
    const [any] = await rows<{ id: string }>(`select id from quotes limit 1`);
    await expect(q("custA", "doc.quote", { quoteId: any.id })).rejects.toThrow(/권한/);
    await expect(q("production", "doc.quote", { quoteId: any.id })).rejects.toThrow(/권한/);
    await expect(q("custA", "doc.worksheet", { planId: "cpl_xxxxxxxxxxxx" })).rejects.toThrow(/권한/);
    await expect(q("custA", "doc.statement", { shipmentId: "shp_xxxxxxxxxxxx" })).rejects.toThrow(/권한/);
  });
  it("효력 표시: 발송 전 초안 · 유효기간 만료 · 출하 가능일 지남 · 금액 없는 견적은 출력 불가", async () => {
    const [draft] = await rows<{ id: string }>(`select id from quotes where status = 'DRAFT' and supply_amount > 0 limit 1`);
    expect((await q<QDoc>("office", "doc.quote", { quoteId: draft.id })).stamp?.text).toMatch(/발송 전 초안/);
    const [sent] = await rows<{ id: string; valid_until: string; ship_date: string }>(`select id, valid_until::text, ship_date::text from quotes where status = 'SENT' and valid_until >= '2026-11-30' and ship_date > '2026-11-30' limit 1`);
    expect((await q<QDoc>("office", "doc.quote", { quoteId: sent.id })).stamp).toBeNull();
    const late = new Date(`${sent.valid_until}T09:00:00+09:00`);
    late.setDate(late.getDate() + 1);
    expect((await q<QDoc>("office", "doc.quote", { quoteId: sent.id }, late)).stamp?.text).toMatch(/유효기간 만료/);
    await rows(`update quotes set ship_date = '2026-11-20' where id = $1`, [sent.id]);
    expect((await q<QDoc>("office", "doc.quote", { quoteId: sent.id })).stamp?.text).toMatch(/출하 가능일 지남/);
    await rows(`update quotes set ship_date = $2 where id = $1`, [sent.id, sent.ship_date]);
    const zero = await rows<{ id: string }>(`select id from quotes where supply_amount = 0 limit 1`);
    if (zero[0]) await expect(q("ceo", "doc.quote", { quoteId: zero[0].id })).rejects.toThrow(/출력할 수 없/);
  });
});

describe("거래명세서 · 출고증", () => {
  it("모든 출하: 명세서 금액 = 그 출하의 청구서 금액, 수량 = 출하 수량", async () => {
    const ships = await rows<{ id: string; lines: { qty: number }[]; status: string }>(`select id, lines, status from shipments`);
    let withInvoice = 0;
    for (const s of ships) {
      const d = await q<SDoc>("office", "doc.statement", { shipmentId: s.id });
      expect(d.lines.reduce((t, l) => t + l.qty, 0)).toBe(s.lines.reduce((t, l) => t + l.qty, 0));
      expect(d.supply! + d.vat!).toBe(d.total);
      if (d.invoice) {
        withInvoice++;
        expect(d.supply).toBe(d.invoice.supply_amount);
        expect(d.total).toBe(d.invoice.total);
      }
    }
    expect(withInvoice).toBeGreaterThan(0);
  });
  it("생산 담당: 수량만 (단가·금액·청구서 없음 → 출고증)", async () => {
    const [s] = await rows<{ id: string }>(`select shipment_id as id from invoices where shipment_id is not null limit 1`);
    const d = await q<SDoc>("production", "doc.statement", { shipmentId: s.id });
    expect(d.withPrice).toBe(false);
    expect([d.supply, d.vat, d.total, d.invoice]).toEqual([null, null, null, null]);
    expect(d.lines.length).toBeGreaterThan(0);
    for (const l of d.lines) expect(Object.keys(l)).not.toEqual(expect.arrayContaining(["unit_price"]));
    expect(JSON.stringify(d)).not.toMatch(/unit_price|"amount"/);
  });
  it("거래처: 출발한 자기 출하만 · 다른 거래처 출하는 없는 것으로", async () => {
    const [mine] = await rows<{ id: string }>(`select id from shipments where customer_id = $1 and status in ('DISPATCHED','DELIVERED') limit 1`, [custOf("custA")]);
    const d = await q<SDoc>("custA", "portal.docStatement", { shipmentId: mine.id });
    expect(d.withPrice).toBe(true);
    for (const k of INTERNAL_KEYS) expect(JSON.stringify(d), k).not.toContain(k);
    const others = await rows<{ id: string }>(`select id from shipments where customer_id <> $1 limit 5`, [custOf("custA")]);
    for (const o of others) await expect(q("custA", "portal.docStatement", { shipmentId: o.id })).rejects.toThrow(/찾을 수 없/);
    const before = (await rows<{ status: string }>(`select status from shipments where id = $1`, [mine.id]))[0].status;
    await rows(`update shipments set status = 'PLANNED' where id = $1`, [mine.id]);
    await expect(q("custA", "portal.docStatement", { shipmentId: mine.id })).rejects.toThrow(/출발하면/);
    await rows(`update shipments set status = $2 where id = $1`, [mine.id, before]);
  });
});

describe("작업지시서", () => {
  it("모든 계획: 재단도 조각 수 = 조각표 = 계획 지표 · 금액·원가가 없다", async () => {
    const plans = await rows<{ id: string }>(`select id from cut_plans`);
    expect(plans.length).toBeGreaterThan(0);
    let laminated = 0;
    for (const p of plans) {
      const d = await q<{ plan: { layout: { placements: { ref: string; w: number; h: number }[] }[]; metrics: { pieces: number } }; items: { order_line_id: string; units: number; cutPieces: number; widthMm: number; heightMm: number; edge: string }[]; conditions: { status: string; allowanceMm: Record<string, number> } }>("production", "doc.worksheet", { planId: p.id });
      const placed = new Map<string, number>();
      for (const s of d.plan.layout) for (const x of s.placements) placed.set(x.ref, (placed.get(x.ref) ?? 0) + 1);
      for (const it of d.items) {
        expect(placed.get(it.order_line_id)).toBe(it.cutPieces);
        // 접합은 완제품 1장에 같은 재질 여러 판 → 조각 수는 완제품 장수의 정수배
        expect(it.cutPieces % it.units).toBe(0);
        if (it.cutPieces > it.units) laminated++;
        // 표의 재단 치수(완성 + 연마 여유)가 배치도의 조각 치수와 같다 (회전 포함)
        const al = d.conditions.allowanceMm[it.edge] ?? 0;
        const want = [it.widthMm + al, it.heightMm + al].sort((a, b) => a - b);
        for (const s of d.plan.layout) for (const x of s.placements) if (x.ref === it.order_line_id) expect([x.w, x.h].sort((a, b) => a - b)).toEqual(want);
      }
      expect([...placed.values()].reduce((a, b) => a + b, 0)).toBe(d.plan.metrics.pieces);
      expect(JSON.stringify(d)).not.toMatch(/unit_price|cost|price|margin/i);
    }
    // 완제품 수를 조각 수로 잘못 적으면 절반만 자르게 되는 경우가 실제 표본에 들어 있어야 시험이 의미 있다
    expect(laminated).toBeGreaterThan(0);
  });
});

describe("회사 정보 (대표 입력)", () => {
  it("대표만 저장 · 형식 확인 · 저장하면 견적서에 반영 · 다른 info 값은 보존", async () => {
    await expect(c("office", "company.info", { bizNo: "" })).rejects.toThrow(/권한/);
    await expect(c("ceo", "company.info", { bizNo: "123" })).rejects.toThrow(/10자리/);
    await rows(`update companies set info = '{"legacy":"keep"}'::jsonb where id = $1`, [ids.companyId]);
    const [sent] = await rows<{ id: string }>(`select id from quotes where customer_id = $1 and sent_at is not null and supply_amount > 0 limit 1`, [custOf("custA")]);
    expect((await q<QDoc>("ceo", "doc.quote", { quoteId: sent.id })).supplier.missing.length).toBeGreaterThan(0);
    const r = await c<{ missing: string[] }>("ceo", "company.info", { bizNo: "0000000000", ceoName: "시험 대표", address: "시험 주소", phone: "02-000-0000" });
    expect(r.missing).toEqual([]);
    const d = await q<QDoc>("custA", "portal.docQuote", { quoteId: sent.id });
    expect(d.supplier.bizNo).toBe("000-00-00000");
    expect(d.supplier.info.ceoName).toBe("시험 대표");
    expect(JSON.stringify(d)).not.toContain("legacy");
    expect((await rows<{ info: { legacy: string } }>(`select info from companies where id = $1`, [ids.companyId]))[0].info.legacy).toBe("keep");
    const log = await rows<{ n: number }>(`select count(*)::int as n from audit_log where entity_type = 'company' and after::text like '%시험 대표%'`);
    expect(log[0].n).toBe(1);
  });
});

describe("KPI-1 — 계획의 실제 재단도로 다시 센 면적과 일치", () => {
  it("모든 재단 완료 계획을 배치도(실제 조각)로 다시 계산해도 같은 값 (접합 포함)", async () => {
    const { computeKpis } = await import("@/server/queries/evidence");
    const kpi = (await sys((tx) => computeKpis(tx as never, "2026-01-01", "2026-12-31"))).find((k) => k.key === "KPI1_SHEET_COST_PER_M2")!;
    const plans = await rows<{ id: string; material_id: string; layout: { placements: { ref: string }[] }[] }>(`select id, material_id, layout from cut_plans where status = 'CUT' and data_class = 'DEMO'`);
    const lines = new Map((await rows<{ id: string; passed_qty: number; spec: { widthMm: number; heightMm: number; plies: { materialId: string }[] } }>(`select id, passed_qty, spec from order_lines`)).map((l) => [l.id, l]));
    // 줄·재질별 전체 재단 조각 수 (원 계획 + 재제작)
    const cut = new Map<string, number>();
    for (const p of plans) for (const s of p.layout) for (const x of s.placements) cut.set(`${x.ref}|${p.material_id}`, (cut.get(`${x.ref}|${p.material_id}`) ?? 0) + 1);
    const by = new Map<string, { cost: number; area: number }>();
    let sameMatLam = 0;
    for (const p of plans) {
      const [{ c: cost }] = await rows<{ c: number }>(`select coalesce(sum(-m.d_on_hand * coalesce(l.unit_cost, s.unit_cost)),0)::float as c from inventory_moves m left join sheet_lots l on l.id = m.lot_id join sheet_skus s on s.id = m.sku_id where m.ref_id = $1 and m.kind = 'CONSUME'`, [p.id]);
      let area = 0;
      for (const s of p.layout)
        for (const x of s.placements) {
          const l = lines.get(x.ref)!;
          const plies = l.spec.plies.filter((q2) => q2.materialId === p.material_id).length;
          if (plies > 1 && l.passed_qty > 0) sameMatLam++;
          area += ((l.spec.widthMm * l.spec.heightMm) / 1e6) * Math.min(1, (l.passed_qty * plies) / cut.get(`${x.ref}|${p.material_id}`)!);
        }
      if (area <= 0) continue;
      const g = by.get(p.material_id) ?? { cost: 0, area: 0 };
      by.set(p.material_id, { cost: g.cost + cost, area: g.area + area });
    }
    expect(sameMatLam).toBeGreaterThan(0);
    for (const b of kpi.breakdown ?? []) expect(b.value, b.label).toBe(Math.round(by.get(b.label)!.cost / by.get(b.label)!.area));
    const t = [...by.values()].reduce((a, g) => ({ cost: a.cost + g.cost, area: a.area + g.area }), { cost: 0, area: 0 });
    expect(kpi.value).toBe(Math.round(t.cost / t.area));
  });
});
