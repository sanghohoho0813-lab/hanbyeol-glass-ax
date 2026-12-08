/**
 * 출하 가능일이 지난 견적 (2026-12 UX 점검에서 발견)
 * 발송 후 거래처 회신이 늦어 견적의 출하 가능일이 지나면, 그 날짜를 약속 출하일로 주문을 만들면 안 된다
 * (주문이 생기는 순간 지연 · 지킬 수 없는 날짜 약속). 서버가 발주를 거부하고, 화면은 새 출하일 요청으로 안내한다.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import { shipDatePassed } from "@/lib/shared/quoteDates";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
const NOW = new Date("2026-11-30T10:00:00+09:00");
const LINE = { kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 900, heightMm: 1500, qty: 2, edge: "FLAT_POLISH" };

function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = <T = unknown>(key: string, name: string, args: unknown = {}, now = NOW) => K.executeQuery(R.queryByName(name)!, actor(key), args, now) as Promise<T>;
let seq = 0;
const c = <T = unknown>(key: string, name: string, args: unknown, now = NOW) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `sd-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now }).then((r) => r.result as T);
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));
const key = () => `sd-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
/** YYYY-MM-DD 다음 날 10:00 (서울) */
const dayAfter = (d: string) => new Date(new Date(`${d}T10:00:00+09:00`).getTime() + 86_400_000);

async function sentQuote(site: string) {
  const r = await c<{ rfqId: string }>("custA", "rfq.submit", { clientKey: key(), siteName: site, lines: [LINE] });
  // 실제 서버는 접수 직후 자동 계산 (api/commands) — 여기서는 같은 명령을 직접 실행
  await c("office", "quote.compute", { rfqId: r.rfqId });
  const d = await q<{ quotes: { id: string; version: number; status: string; ship_date: string; valid_until: string }[] }>("ceo", "rfq.detail", { rfqId: r.rfqId });
  const draft = d.quotes[0];
  await c("ceo", "quote.approve", { quoteId: draft.id, expectedVersion: draft.version, send: true });
  const sent = (await sys<{ id: string; version: number; status: string; ship_date: string; valid_until: string }>(`select id, version, status, ship_date, valid_until from quotes where id = $1`, [draft.id]))[0];
  expect(sent.status).toBe("SENT");
  return { rfqId: r.rfqId, quote: sent };
}

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("판정 규칙", () => {
  it("한국 날짜 문자열 비교 · 빈 값은 지나지 않음", () => {
    expect(shipDatePassed("2026-12-07", "2026-12-08")).toBe(true);
    expect(shipDatePassed("2026-12-08", "2026-12-08")).toBe(false);
    expect(shipDatePassed(null, "2026-12-08")).toBe(false);
  });
});

describe("출하 가능일이 지난 견적", () => {
  it("출하일 전에는 거래처가 발주할 수 있다 (대조군)", async () => {
    const { quote } = await sentQuote("출하일 대조 현장");
    const a = await c<{ status: string }>("custA", "quote.accept", { quoteId: quote.id, expectedVersion: quote.version });
    expect(a.status).toBe("ACCEPTED");
    const o = await c<{ orderId: string }>("custA", "order.confirm", { quoteId: quote.id });
    const ord = (await sys<{ promised_date: string }>(`select promised_date from orders where id = $1`, [o.orderId]))[0];
    expect(ord.promised_date).toBe(quote.ship_date);
  });

  it("출하일이 지나면: 화면에 표시 · 수락·발주 모두 서버가 거부 · 주문이 생기지 않음", async () => {
    const { rfqId, quote } = await sentQuote("출하일 경과 현장");
    // 유효기간은 남아 있는데 출하 가능일만 지난 시점 (거래처 회신 지연)
    const later = dayAfter(quote.ship_date);
    expect(quote.valid_until > quote.ship_date).toBe(true);
    const portal = await q<{ quotes: { id: string; expired: boolean; shipPassed: boolean }[] }>("custA", "portal.rfq", { rfqId }, later);
    expect(portal.quotes[0]).toMatchObject({ id: quote.id, shipPassed: true });
    const home = await q<{ quotes: { id: string; shipPassed: boolean }[] }>("custA", "portal.home", {}, later);
    expect(home.quotes.find((x) => x.id === quote.id)?.shipPassed).toBe(true);
    const detail = await q<{ shipPassed: boolean }>("office", "rfq.detail", { rfqId }, later);
    expect(detail.shipPassed).toBe(true);
    const list = await q<{ id: string; ship_passed: boolean }[]>("office", "rfq.list", {}, later);
    expect(list.find((r) => r.id === rfqId)?.ship_passed).toBe(true);

    await expect(c("custA", "quote.accept", { quoteId: quote.id, expectedVersion: quote.version }, later)).rejects.toMatchObject({ code: "STATE", details: { shipPassed: true } });
    await expect(c("custA", "order.confirm", { quoteId: quote.id }, later)).rejects.toMatchObject({ code: "STATE" });
    // 직원이 전화 발주를 대신 기록해도 같은 규칙
    await expect(c("office", "order.confirm", { quoteId: quote.id }, later)).rejects.toMatchObject({ code: "STATE" });
    expect((await sys(`select id from orders where rfq_id = $1`, [rfqId])).length).toBe(0);
    expect((await sys<{ status: string }>(`select status from quotes where id = $1`, [quote.id]))[0].status).toBe("SENT");
  });

  it("거래처 '새 출하일 요청' → 담당자 접수 → 다시 계산하면 새 차수의 출하일은 오늘 이후 → 발주 가능", async () => {
    const { rfqId, quote } = await sentQuote("새 출하일 현장");
    const later = dayAfter(quote.ship_date);
    await c("custA", "quote.requestChange", { quoteId: quote.id, expectedVersion: quote.version, message: `출하 가능일(${quote.ship_date})이 지났습니다. 같은 품목·수량으로 새 출하일을 알려주세요.` }, later);
    const rfq = (await sys<{ status: string; reply_due_at: Date | null }>(`select status, reply_due_at from rfqs where id = $1`, [rfqId]))[0];
    expect(rfq.status).toBe("CHANGE_REQUESTED");
    expect(rfq.reply_due_at).not.toBeNull();
    await c("office", "quote.compute", { rfqId }, later);
    const d = await q<{ quotes: { id: string; version: number; status: string; revision: number; ship_date: string }[]; shipPassed: boolean }>("ceo", "rfq.detail", { rfqId }, later);
    const fresh = d.quotes[0];
    expect(fresh.revision).toBe(2);
    expect(fresh.status).toBe("DRAFT");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(later);
    expect(fresh.ship_date >= today).toBe(true);
    expect(d.shipPassed).toBe(false);
    await c("ceo", "quote.approve", { quoteId: fresh.id, expectedVersion: fresh.version, send: true }, later);
    const v = (await sys<{ version: number }>(`select version from quotes where id = $1`, [fresh.id]))[0].version;
    await c("custA", "quote.accept", { quoteId: fresh.id, expectedVersion: v }, later);
    const o = await c<{ orderId: string }>("custA", "order.confirm", { quoteId: fresh.id }, later);
    const ord = (await sys<{ promised_date: string }>(`select promised_date from orders where id = $1`, [o.orderId]))[0];
    expect(ord.promised_date >= today).toBe(true);
  });
});

describe("유효기간 남은 날", () => {
  it("한국 날짜 기준 일수 · 오늘까지 · 지나면 표시 안 함 · 3일 이하는 급함", async () => {
    const { daysBetween, validLeftLabel } = await import("@/lib/shared/quoteDates");
    expect(daysBetween("2026-12-08", "2026-12-17")).toBe(9);
    expect(daysBetween("2026-12-31", "2027-01-02")).toBe(2);
    expect(validLeftLabel("2026-12-08", "2026-12-08")).toEqual({ days: 0, label: "오늘까지", urgent: true });
    expect(validLeftLabel("2026-12-11", "2026-12-08")).toEqual({ days: 3, label: "D-3", urgent: true });
    expect(validLeftLabel("2026-12-17", "2026-12-08")?.urgent).toBe(false);
    expect(validLeftLabel("2026-12-07", "2026-12-08")).toBeNull();
    expect(validLeftLabel(null, "2026-12-08")).toBeNull();
  });
});
