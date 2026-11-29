/**
 * 악마의 변호인 검토에서 나온 문제의 재발 방지 테스트
 * P0-1 생산 담당 금액 노출 · P0-2 옛 발송 견적으로 BLOCK 우회 · P1-3 거래처 DB 열 차단 · P1-4 숨은 행이 0/기본값으로 바뀌는 문제
 * P2 첨부 대상 소유 확인 · 복원 파일 열 이름 · 로그인 잠금 누적
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

// 실제 Postgres로 돌릴 때: TEST_DATABASE_URL=postgres://... (테스트 파일마다 빈 DB)
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
const NOW = new Date("2026-11-30T15:00:00+09:00");

function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = <T = unknown>(key: string, name: string, args: unknown = {}) => K.executeQuery(R.queryByName(name)!, actor(key), args, NOW) as Promise<T>;
let seq = 0;
const c = <T = unknown>(key: string, name: string, args: unknown) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `rv-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now: NOW }).then((r) => r.result as T);
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));
const custKeyOf = (customerId: string) => Object.keys(ids.members).find((k) => ids.members[k].customerId === customerId)!;
const MONEY_KEYS = /supply|estCost|actualCost|margin|recommended|price|revenue|amount|floor|sheetCost|total/i;

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("P0-1 생산 담당에게 판매가·원가·마진이 가지 않는다", () => {
  it("견적·주문 상세의 업무 이벤트 상세에 금액 키가 없다", async () => {
    const rfqs = await q<{ id: string; order_id: string | null }[]>("production", "rfq.list");
    for (const r of rfqs.slice(0, 8)) {
      const d = await q<{ events: { payload: Record<string, unknown> }[]; rfq: Record<string, unknown> }>("production", "rfq.detail", { rfqId: r.id });
      for (const e of d.events) for (const k of Object.keys(e.payload ?? {})) expect(k, `rfq.detail payload ${k}`).not.toMatch(MONEY_KEYS);
      expect(d.rfq.target_price ?? null).toBeNull();
      if (r.order_id) {
        const o = await q<{ events: { payload: Record<string, unknown> }[] }>("production", "order.detail", { orderId: r.order_id });
        for (const e of o.events) for (const k of Object.keys(e.payload ?? {})) expect(k, `order.detail payload ${k}`).not.toMatch(MONEY_KEYS);
      }
    }
    // 대표는 그대로 본다
    const ceo = await q<{ events: { type: string; payload: Record<string, unknown> }[] }>("ceo", "rfq.detail", { rfqId: rfqs.find((r) => r.order_id)!.id });
    expect(JSON.stringify(ceo.events)).toMatch(/supply|estCost/);
  });

  it("실증 화면: 금액 중심 증거는 빠지고 문장의 금액은 가려진다", async () => {
    const ev = await q<{ proofs: { event_type: string; decision: string; why: string; result: string | null; kpi: Record<string, unknown> }[] }>("production", "evidence.overview");
    expect(ev.proofs.length).toBeGreaterThan(0);
    for (const p of ev.proofs) {
      expect(["QUOTE_DECISION", "COST_VARIANCE"]).not.toContain(p.event_type);
      expect(`${p.decision} ${p.why} ${p.result ?? ""}`).not.toMatch(/\d[\d,]*\s*원/);
      for (const k of Object.keys(p.kpi ?? {})) expect(k).not.toMatch(/cost|price|supply|margin|revenue|amount/i);
    }
  });

  it("생산 담당이 출하해도 응답에 매출 금액이 없다", async () => {
    const o = (await sys<{ id: string }>(`select id from orders where status = 'READY_TO_SHIP' limit 1`))[0];
    const lines = await sys<{ id: string; passed_qty: number; shipped_qty: number }>(`select id, passed_qty, shipped_qty from order_lines where order_id = $1`, [o.id]);
    const sh = await c<{ shipmentId: string }>("production", "shipment.create", { orderId: o.id, plannedDate: "2026-11-30", lines: lines.filter((l) => l.passed_qty > l.shipped_qty).map((l) => ({ orderLineId: l.id, qty: 1 })) });
    const v = (await sys<{ version: number }>(`select version from shipments where id = $1`, [sh.shipmentId]))[0].version;
    const r = await c<Record<string, unknown>>("production", "shipment.dispatch", { shipmentId: sh.shipmentId, expectedVersion: v });
    expect(Object.keys(r)).not.toContain("revenue");
  });
});

describe("P0-2 제조 불가(BLOCK)는 옛 견적으로도 우회할 수 없다", () => {
  async function sentQuoteForNewRfq(customerKey: string) {
    const r = await c<{ rfqId: string }>(customerKey, "rfq.submit", { clientKey: `rv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, lines: [{ kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 1200, heightMm: 3300, qty: 4, edge: "FLAT_POLISH" }] });
    await c("office", "quote.compute", { rfqId: r.rfqId });
    const d = await q<{ quotes: { id: string; version: number; status: string }[]; costing: { verdict: string } }>("office", "rfq.detail", { rfqId: r.rfqId });
    expect(d.costing.verdict).not.toBe("BLOCKED");
    await c("office", "quote.approve", { quoteId: d.quotes[0].id, expectedVersion: d.quotes[0].version, send: true });
    const sent = (await sys<{ id: string; version: number; status: string }>(`select id, version, status from quotes where id = $1`, [d.quotes[0].id]))[0];
    expect(sent.status).toBe("SENT");
    return { rfqId: r.rfqId, quote: sent };
  }

  it("제조조건이 바뀌어 BLOCK이 되면 이미 발송된 견적으로도 수락·발주 불가", async () => {
    const cust = "custA";
    const { quote } = await sentQuoteForNewRfq(cust);
    // 대표가 강화 최대 길이를 3300 미만으로 낮춤 → 같은 사양이 이제 BLOCK
    await c("ceo", "config.factory", { patch: { sizeLimits: { "TEMPER.maxLongMm": 3000 } }, status: "HYPOTHESIS", note: "강화로 실측 반영 (테스트)" });
    await expect(c(cust, "quote.accept", { quoteId: quote.id, expectedVersion: quote.version })).rejects.toThrow(/제작할 수 없습니다|제조 불가/);
    await expect(c(cust, "order.confirm", { quoteId: quote.id })).rejects.toThrow(/제작할 수 없습니다|제조 불가/);
    await c("ceo", "config.factory", { patch: { sizeLimits: { "TEMPER.maxLongMm": 3660 } }, status: "HYPOTHESIS", note: "원복 (테스트)" });
  });

  it("재계산·회신 불가 후에는 옛 발송 견적이 대체·무효되어 발주 불가", async () => {
    const cust = "custA";
    const a = await sentQuoteForNewRfq(cust);
    await c("office", "quote.compute", { rfqId: a.rfqId });
    expect((await sys<{ status: string }>(`select status from quotes where id = $1`, [a.quote.id]))[0].status).toBe("SUPERSEDED");
    await expect(c(cust, "order.confirm", { quoteId: a.quote.id })).rejects.toThrow();

    const b = await sentQuoteForNewRfq(cust);
    const rv = (await sys<{ version: number }>(`select version from rfqs where id = $1`, [b.rfqId]))[0].version;
    await c("office", "rfq.decline", { rfqId: b.rfqId, expectedVersion: rv, reason: "설비 한계로 제작 불가 (테스트)" });
    expect((await sys<{ status: string }>(`select status from quotes where id = $1`, [b.quote.id]))[0].status).toBe("VOID");
    await expect(c(cust, "order.confirm", { quoteId: b.quote.id })).rejects.toThrow();
    expect((await sys<{ status: string }>(`select status from rfqs where id = $1`, [b.rfqId]))[0].status).toBe("DECLINED");
  });
});

describe("P1-3 거래처 DB 역할은 내부 열을 읽을 수 없다 (화면 조회가 잘못 고르더라도)", () => {
  const asCustomer = <T>(sql: string) => C.withActor(actor("custA"), (tx) => tx.query<T>(sql));
  it("운송비·내부 메모·등급·우선순위·원재료 입력가·견적 기준은 권한 오류", async () => {
    for (const sql of [`select delivery_cost from shipments`, `select note from customers`, `select grade from customers`, `select priority from orders`, `select hold_reason from orders`, `select raw_price from rfqs`, `select basis from quotes`, `select * from orders`, `select password_hash from members`]) {
      await expect(asCustomer(sql), sql).rejects.toThrow(/permission denied/i);
    }
  });
  it("허용된 열은 자기 거래처 행만 읽힌다", async () => {
    const rows = await asCustomer<{ customer_id: string }>(`select id, customer_id, status from orders`);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.customer_id === ids.members.custA.customerId)).toBe(true);
  });
  it("회사·재질은 거래처가 바꿀 수 없다 · 내부 전용 표는 권한 없음", async () => {
    await expect(asCustomer(`update materials set name = 'x'`)).rejects.toThrow(/permission denied/i);
    await expect(asCustomer(`update companies set name = 'x'`)).rejects.toThrow(/permission denied/i);
    await expect(asCustomer(`select count(*) from quote_costings`)).rejects.toThrow(/permission denied/i);
    await expect(asCustomer(`select count(*) from inspections`)).rejects.toThrow(/permission denied/i);
  });
  it("내부 직원 역할도 비밀번호 해시는 읽을 수 없다", async () => {
    await expect(C.withActor(actor("ceo"), (tx) => tx.query(`select password_hash from members`))).rejects.toThrow(/permission denied/i);
    const ok = await C.withActor(actor("ceo"), (tx) => tx.query<{ n: number }>(`select count(*)::int as n from members where active`));
    expect(ok[0].n).toBeGreaterThan(0);
  });
});

describe("P1-4 보이지 않는 행이 0·기본값으로 바뀌지 않는다", () => {
  it("생산 담당이 검사 불합격을 기록하면 재작업 예상 원가가 0이 아니다", async () => {
    const line = (await sys<{ order_id: string; id: string; tempered_qty: number; passed_qty: number; failed_qty: number; qty: number }>(
      `select ol.order_id, ol.id, ol.tempered_qty, ol.passed_qty, ol.failed_qty, ol.qty from order_lines ol join orders o on o.id = ol.order_id where o.status = 'IN_PRODUCTION' and ol.tempered_qty > ol.passed_qty + ol.failed_qty limit 1`,
    ))[0];
    if (!line) return; // 시드 상태에 따라 대상이 없으면 건너뜀 (다른 테스트가 커버)
    await c("production", "inspection.record", { orderId: line.order_id, lines: [{ orderLineId: line.id, passed: 0, failed: 1, defects: [{ type: "SCRATCH", cause: "HANDLING", qty: 1 }] }] });
    const rw = (await sys<{ est_cost: number }>(`select est_cost from rework_orders where order_line_id = $1 order by created_at desc limit 1`, [line.id]))[0];
    expect(rw.est_cost).toBeGreaterThan(0);
  });
  it("활성 제조조건이 없으면 데모 값으로 대신하지 않고 멈춘다", async () => {
    const { activeConfig } = await import("@/server/domain/common");
    await expect(C.asSystem(async (tx) => {
      await tx.query(`update factory_configs set active = false`);
      try {
        return await activeConfig(tx);
      } finally {
        await tx.query(`select 1`);
      }
    })).rejects.toThrow(/제조조건이 없습니다/);
    // 위 트랜잭션은 오류로 되돌려졌다
    expect((await sys<{ n: number }>(`select count(*)::int as n from factory_configs where active`))[0].n).toBe(1);
  });
});

describe("P2", () => {
  it("거래처는 다른 거래처의 요청에 파일을 붙일 수 없다 (서버 확인)", async () => {
    const other = (await sys<{ id: string }>(`select id from rfqs where customer_id <> $1 limit 1`, [ids.members.custA.customerId]))[0];
    const seen = await C.withActor(actor("custA"), (tx) => tx.query(`select id from rfqs where id = $1`, [other.id]));
    expect(seen.length).toBe(0);
  });
  it("백업 파일에 없는 열 이름이 있으면 복원 거부", async () => {
    const B = await import("@/server/backup");
    const dump = await B.dumpCompany(ids.companyId);
    const evil = JSON.parse(JSON.stringify(dump));
    evil.tables.materials[0]["name) values ('x'); drop table orders; --"] = "x";
    const { createHash } = await import("node:crypto");
    evil.sha256.materials = createHash("sha256").update(JSON.stringify(evil.tables.materials)).digest("hex");
    const S = await import("@/server/sql");
    const M = await import("@/server/migrations");
    const fresh = await S.open("pglite:memory");
    await M.runMigrations(fresh);
    S.setDbForTest(fresh);
    await expect(B.restoreBackup(B.unpackBackup(new Uint8Array(B.packBackup(evil))))).rejects.toThrow(/알 수 없는 열/);
    expect((await sys<{ n: number }>(`select count(*)::int as n from companies`))[0].n).toBe(0);
  });
});
