/** 통합 검색 — 찾기 규칙 · 역할별 결과 종류 · 거래처 격리 · 금액 없음 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import type { SearchHit } from "@/server/queries/search";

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
const find = async (key: string, q: string, name = "ax.search") => ((await K.executeQuery(R.queryByName(name)!, actor(key), { q }, NOW)) as { hits: SearchHit[] }).hits;
const rows = <T>(sql: string, p: unknown[] = []) => sys((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  sys = (await import("@/server/context")).asSystem;
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("내부 검색", () => {
  it("모든 사건번호·계획·적재·출하·청구 번호를 번호 그대로 찾아 바른 화면으로 연결", async () => {
    for (const [sql, kind] of [
      [`select id, case_no as no from rfqs limit 12`, "case"],
      [`select id, case_no as no from orders limit 12`, "order"],
      [`select id, plan_no as no from cut_plans limit 6`, "plan"],
      [`select id, load_no as no from furnace_loads where cut_plan_id is not null limit 6`, "load"],
      [`select id, shipment_no as no from shipments limit 6`, "shipment"],
      [`select id, invoice_no as no from invoices limit 6`, "invoice"],
    ] as const)
      for (const r of await rows<{ id: string; no: string }>(sql)) expect((await find("ceo", r.no)).some((h) => h.kind === kind && h.id === r.id), `${kind} ${r.no}`).toBe(true);
  });
  it("거래처: 이름 일부 · 띄어쓰기 차이 · 초성 · 여러 단어(모두 포함)", async () => {
    const [c] = await rows<{ id: string; name: string; case_no: string; site_name: string }>(`select c.id, c.name, o.case_no, o.site_name from customers c join orders o on o.customer_id = c.id where o.site_name <> '' order by o.confirmed_at desc limit 1`);
    const name = c.name.replace(/\s*\(가상\)/, "");
    const { choseong } = await import("@/lib/shared/searchText");
    for (const q of [name.slice(0, 3), `${name.slice(0, 2)}${name.slice(2)}`, choseong(name.replace(/\s/g, "")).slice(0, 3)]) expect((await find("office", q)).some((h) => h.kind === "customer" && h.id === c.id), q).toBe(true);
    const both = await find("office", `${name.slice(0, 2)} ${c.case_no.slice(-4)}`);
    expect(both.length).toBeGreaterThan(0);
    expect(both.every((h) => h.title.includes(c.case_no.slice(-4)))).toBe(true);
    expect(await find("office", `${name.slice(0, 2)} 절대없는단어`)).toEqual([]);
  });
  it("% _ 는 글자 그대로 — 전체 목록이 쏟아지지 않는다 · 따옴표도 안전", async () => {
    for (const q of ["%%", "__", "' or 1=1 --", "\\\\"]) expect(await find("ceo", q), q).toEqual([]);
  });
  it("한 글자·너무 긴 검색어는 거부", async () => {
    await expect(find("ceo", "한")).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(find("ceo", "가".repeat(61))).rejects.toMatchObject({ code: "VALIDATION" });
  });
  it("생산 담당: 거래처 카드·청구서·문의 결과가 없다 · 어느 역할에도 금액·원가가 없다", async () => {
    const terms = ["HB-", "SH-", "INV", "CP-", "FL-", "가상", "ㄷㄷ"];
    const kinds = new Set<string>();
    for (const t of terms) {
      for (const h of await find("production", t)) expect(["customer", "invoice", "inquiry"]).not.toContain(h.kind);
      for (const who of ["ceo", "office", "production"]) {
        const hits = await find(who, t);
        if (who === "ceo") hits.forEach((h) => kinds.add(h.kind));
        for (const h of hits) expect(Object.keys(h).sort()).toEqual(["href", "id", "kind", "status", "sub", "title"]);
        expect(JSON.stringify(hits)).not.toMatch(/원"|supply|amount|cost|margin/);
      }
    }
    expect([...kinds].sort()).toEqual(["case", "customer", "inquiry", "invoice", "load", "order", "plan", "shipment"]);
  });
});

describe("거래처 포털 검색", () => {
  it("다른 거래처의 번호·현장·이름은 어떤 검색어로도 나오지 않는다", async () => {
    const mine = ids.members.custA.customerId!;
    const others = await rows<{ no: string; site: string; name: string }>(`select o.case_no as no, o.site_name as site, c.name from orders o join customers c on c.id = o.customer_id where o.customer_id <> $1 union select r.case_no, r.site_name, c.name from rfqs r join customers c on c.id = r.customer_id where r.customer_id <> $1`, [mine]);
    const own = new Set((await rows<{ id: string }>(`select id from orders where customer_id = $1 union select id from rfqs where customer_id = $1 union select id from shipments where customer_id = $1 union select id from invoices where customer_id = $1`, [mine])).map((r) => r.id));
    expect(others.length).toBeGreaterThan(5);
    for (const o of others) for (const q of [o.no, o.site, o.name].filter((x) => x && x.length >= 2)) for (const h of await find("custA", q.slice(0, 60), "portal.search")) expect(own.has(h.id), `${q} → ${h.title}`).toBe(true);
    // 넓은 검색어도 자기 기록만
    for (const q of ["HB-", "SH-", "INV", "강화", "가상"]) for (const h of await find("custA", q, "portal.search")) expect(own.has(h.id)).toBe(true);
  });
  it("자기 주문은 사건번호·품목으로 찾고 포털 화면으로 연결 · 내부 검색은 거부", async () => {
    const [o] = await rows<{ id: string; case_no: string }>(`select id, case_no from orders where customer_id = $1 limit 1`, [ids.members.custA.customerId]);
    const hits = await find("custA", o.case_no, "portal.search");
    expect(hits.some((h) => h.id === o.id && h.href === `/portal/orders/${o.id}`)).toBe(true);
    for (const h of hits) expect(h.href.startsWith("/portal/")).toBe(true);
    expect((await find("custA", "강화", "portal.search")).length).toBeGreaterThan(0);
    await expect(find("custA", "HB-")).rejects.toThrow(/권한/);
  });
});
