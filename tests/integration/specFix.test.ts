/**
 * 제조 불가 → 대안 사양과 함께 회신 → 거래처가 그 사양으로 다시 요청 → 견적
 * 지키는 것: 대안은 서버가 계산한 것만 · 거래처에는 금액·원가·재고가 가지 않음 · 다른 거래처는 볼 수도 이어 쓸 수도 없음
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import type { OfferedFix } from "@/server/domain/sales";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
const NOW = new Date("2026-11-30T10:00:00+09:00");
const BAD = { label: "샤워 도어", kind: "TEMPERED", plies: [{ materialId: "CL10", process: "TEMPER" }], widthMm: 900, heightMm: 2000, qty: 2, edge: "FLAT_POLISH", holes: [{ diameterMm: 8, xMm: 15, yMm: 1000 }], note: "손잡이 쪽" };
const OK = { kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 900, heightMm: 1500, qty: 2, edge: "FLAT_POLISH" };
const STUCK = { ...OK, widthMm: 50, heightMm: 60 };

function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false } as Actor;
}
const q = <T = unknown>(key: string, name: string, args: unknown = {}) => K.executeQuery(R.queryByName(name)!, actor(key), args, NOW) as Promise<T>;
let seq = 0;
const c = <T = unknown>(key: string, name: string, args: unknown) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `sf-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "sf", now: NOW, isDemo: true }).then((r) => r.result as T);
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));
const key = () => `sf-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

async function submit(who: string, lines: unknown[], more: Record<string, unknown> = {}) {
  const r = await c<{ rfqId: string }>(who, "rfq.submit", { clientKey: key(), siteName: "대안 시험", lines, ...more });
  await c("office", "quote.compute", { rfqId: r.rfqId });
  return r.rfqId;
}
const version = async (id: string) => (await sys<{ version: number }>(`select version from rfqs where id = $1`, [id]))[0].version;
const decline = async (who: string, rfqId: string, offerFix: boolean) => c<{ offered: boolean }>(who, "rfq.decline", { rfqId, expectedVersion: await version(rfqId), reason: "구멍이 판 끝에 너무 가깝습니다", offerFix });
type Portal = { rfq: { label: string }; offer: OfferedFix | null; followUp: { id: string; case_no: string } | null; source: { id: string } | null };

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("대안 사양과 함께 회신", () => {
  let rfqId = "";
  it("거래처는 바꿀 내용과 채워진 사양을 받고, 금액·원가·재고·출하일은 받지 않는다", async () => {
    rfqId = await submit("custA", [BAD]);
    const d = await q<{ costing: { verdict: string; result: { fix: { solved: boolean; price: number } } } }>("office", "rfq.detail", { rfqId });
    expect(d.costing.verdict).toBe("BLOCKED");
    expect(d.costing.result.fix.solved).toBe(true);
    expect(d.costing.result.fix.price).toBeGreaterThan(0);
    // 회신 전에는 거래처에 아무것도 보이지 않는다
    expect((await q<Portal>("custA", "portal.rfq", { rfqId })).offer).toBeNull();

    expect(await decline("office", rfqId, true)).toMatchObject({ offered: true });
    const p = await q<Portal>("custA", "portal.rfq", { rfqId });
    expect(p.rfq.label).toBe("대안 사양 도착");
    expect(Object.keys(p.offer!).sort()).toEqual(["changes", "hypothesis", "lines"]);
    expect(p.offer!.changes).toEqual(["구멍 1 지름 8mm → 10mm", "구멍 1 중심 (왼쪽 15, 위 1000) → (왼쪽 25, 위 1000) — 모서리에서 20mm 떨어짐"]);
    expect(p.offer!.lines[0]).toMatchObject({ label: "샤워 도어", note: "손잡이 쪽", holes: [{ diameterMm: 10, xMm: 25, yMm: 1000 }], qty: 2 });
    expect(JSON.stringify(p)).not.toMatch(/원가|마진|재고|recommended|est_cost|shipDate"|"price/);
    // 포털 목록·홈에도 '제작 불가'가 아니라 대안이 왔다고 보인다
    const home = await q<{ rfqs: { id: string; label: string }[] }>("custA", "portal.home");
    expect(home.rfqs.find((x) => x.id === rfqId)?.label).toBe("대안 사양 도착");
    const hist = await q<{ rfqs: { id: string; label: string; offered: boolean }[] }>("custA", "portal.history", {});
    expect(hist.rfqs.find((x) => x.id === rfqId)).toMatchObject({ label: "대안 사양 도착", offered: true });
  });
  it("알림: 거래처에 '만들 수 있는 사양을 함께 보냈습니다'", async () => {
    const n = await sys<{ body: string }>(`select body from notifications where audience = 'CUSTOMER' and kind = 'RFQ_DECLINED' and href like $1`, [`%${rfqId}`]);
    expect(n).toHaveLength(1);
    expect(n[0].body).toContain("만들 수 있는 사양을 함께 보냈습니다");
  });
  it("다른 거래처는 볼 수도, 이어서 요청할 수도 없다", async () => {
    await expect(q("custB", "portal.rfq", { rfqId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(submit("custB", [OK], { sourceRfqId: rfqId })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("그 사양으로 다시 요청하면 만들 수 있는 견적이 나오고, 두 요청이 양쪽 화면에서 이어진다", async () => {
    const offer = (await q<Portal>("custA", "portal.rfq", { rfqId })).offer!;
    const next = await submit("custA", offer.lines, { sourceRfqId: rfqId });
    const d = await q<{ costing: { verdict: string }; source: { id: string }; quotes: { supply_amount: number }[] }>("ceo", "rfq.detail", { rfqId: next });
    expect(d.costing.verdict).not.toBe("BLOCKED");
    expect(d.quotes[0].supply_amount).toBeGreaterThan(0);
    expect(d.source.id).toBe(rfqId);
    const before = await q<Portal>("custA", "portal.rfq", { rfqId });
    expect(before.followUp?.id).toBe(next);
    expect(before.rfq.label).toBe("회신: 제작 불가");
    expect((await q<Portal>("custA", "portal.rfq", { rfqId: next })).source?.id).toBe(rfqId);
    expect((await q<{ followUp: { id: string } }>("office", "rfq.detail", { rfqId })).followUp.id).toBe(next);
    const n = await sys<{ title: string }>(`select title from notifications where audience = 'BIZ' and kind = 'RFQ_SUBMITTED' and href like $1`, [`%${next}`]);
    expect(n[0].title).toContain("대안 사양으로 다시 요청");
  });
  it("사무실이 전화로 동의받아 대신 넣을 수 있지만, 다른 거래처 이름으로는 못 잇는다", async () => {
    const offer = (await q<Portal>("custA", "portal.rfq", { rfqId })).offer!;
    const cusA = ids.members.custA.customerId;
    const other = (await sys<{ id: string }>(`select id from customers where id <> $1 and status = 'ACTIVE' limit 1`, [cusA]))[0].id;
    await expect(submit("office", offer.lines, { customerId: other, channel: "PHONE", sourceRfqId: rfqId })).rejects.toMatchObject({ code: "STATE" });
    await expect(submit("office", offer.lines, { customerId: cusA, channel: "PHONE", sourceRfqId: rfqId })).resolves.toBeTruthy();
  });
});

describe("대안을 보낼 수 없는 경우", () => {
  it("자동으로 정할 수 없는 사양이면 함께 보내기를 거부하고, 이유만 회신할 수 있다", async () => {
    const rfqId = await submit("custA", [STUCK]);
    await expect(decline("office", rfqId, true)).rejects.toMatchObject({ code: "STATE" });
    expect(await decline("office", rfqId, false)).toMatchObject({ offered: false });
    const p = await q<Portal>("custA", "portal.rfq", { rfqId });
    expect(p.offer).toBeNull();
    expect(p.rfq.label).toBe("회신: 제작 불가");
    // 대안을 받지 않은 요청은 이어 붙일 수 없다
    await expect(submit("custA", [OK], { sourceRfqId: rfqId })).rejects.toMatchObject({ code: "STATE" });
  });
  it("만들 수 있는 견적에는 붙일 대안이 없다", async () => {
    const rfqId = await submit("custA", [OK]);
    await expect(decline("office", rfqId, true)).rejects.toMatchObject({ code: "STATE" });
  });
  it("계산 뒤 제조조건이 바뀌어 대안도 만들 수 없게 되면 보내지 않는다", async () => {
    const rfqId = await submit("custA", [BAD]);
    const cur = (await sys<{ id: string; config: { holes: { minEdgeFactor: number } } }>(`select id, config from factory_configs where company_id = $1 and active order by version_no desc limit 1`, [ids.companyId]))[0];
    await sys(`update factory_configs set config = $2 where id = $1`, [cur.id, JSON.stringify({ ...cur.config, holes: { ...cur.config.holes, minEdgeFactor: 5 } })]);
    try {
      await expect(decline("office", rfqId, true)).rejects.toMatchObject({ code: "STATE" });
      await c("office", "quote.compute", { rfqId });
      expect(await decline("office", rfqId, true)).toMatchObject({ offered: true });
      expect((await q<Portal>("custA", "portal.rfq", { rfqId })).offer!.lines[0].holes[0].xMm).toBe(55);
    } finally {
      await sys(`update factory_configs set config = $2 where id = $1`, [cur.id, JSON.stringify(cur.config)]);
    }
  });
  it("거래처·생산은 회신할 수 없다", async () => {
    const rfqId = await submit("custA", [BAD]);
    for (const who of ["custA", "production"]) await expect(decline(who, rfqId, true)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("AI 견적 분석", () => {
  it("대안이 있으면 회신 초안에 바꿀 내용을 넣고, 금액은 넣지 않는다", async () => {
    const rfqId = await submit("custA", [BAD]);
    const r = await q<{ top: { title: string }; draft: { text: string } }>("office", "ai.run", { actionId: "QUOTE_DECISION_ANALYSIS", targetId: rfqId });
    expect(r.top.title).toBe("제작 불가 — 대안 사양과 함께 회신하세요");
    expect(r.draft.text).toContain("구멍 1 지름 8mm → 10mm");
    expect(r.draft.text).not.toMatch(/\d원/);
  });
});
