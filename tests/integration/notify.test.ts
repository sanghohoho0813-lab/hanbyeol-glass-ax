/** 알림 센터 — 받는 범위(역할·거래처) · 금액·내부 사유 없음 · 읽음은 본인 것만 · 업무와 같은 트랜잭션 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

interface N { id: string; kind: string; title: string; body: string; href: string; case_no: string | null; read: boolean; urgent: boolean; mine?: boolean }
let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
let seq = 0;
const NOW = new Date("2026-11-30T11:00:00+09:00");
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = async <T = Record<string, unknown>>(key: string, name: string, args: unknown = {}, now = NOW) => (await K.executeQuery(R.queryByName(name)!, actor(key), args, now)) as T;
const run = async <T = Record<string, unknown>>(key: string, name: string, args: unknown, now = NOW) => (await K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `ntf-test-${++seq}-aaaaaaaa`, requestId: "t", isDemo: true, now })).result as T;
const box = (key: string, now = NOW) => q<{ items: N[]; unread: number }>(key, actor(key).role === "customer" ? "portal.notifications" : "ax.notifications", {}, now);
const rows = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("받는 범위", () => {
  it("생산 담당은 공용(STAFF)만 · 대표·사무실은 영업 알림까지 · 거래처용 알림은 내부 목록에 섞이지 않는다", async () => {
    const aud = new Map((await rows<{ id: string; audience: string }>(`select id, audience from notifications`)).map((r) => [r.id, r.audience]));
    expect(new Set(aud.values())).toEqual(new Set(["BIZ", "STAFF", "CUSTOMER"]));
    const prod = await box("production");
    expect(prod.items.length).toBeGreaterThan(0);
    for (const n of prod.items) expect(aud.get(n.id)).toBe("STAFF");
    const ceo = await box("ceo");
    expect(ceo.items.some((n) => aud.get(n.id) === "BIZ")).toBe(true);
    for (const n of ceo.items) expect(aud.get(n.id)).not.toBe("CUSTOMER");
  });
  it("거래처는 자기 것만 · 다른 거래처 이름·번호가 문장에 없다", async () => {
    const names = await rows<{ id: string; name: string }>(`select id, name from customers`);
    const owner = new Map((await rows<{ id: string; customer_id: string }>(`select id, customer_id from notifications where customer_id is not null`)).map((r) => [r.id, r.customer_id]));
    for (const key of Object.keys(ids.members).filter((k) => ids.members[k].role === "customer")) {
      const mine = ids.members[key].customerId!;
      const b = await box(key);
      for (const n of b.items) {
        expect(owner.get(n.id)).toBe(mine);
        expect(n.href.startsWith("/portal/")).toBe(true);
        for (const c of names) if (c.id !== mine) expect(`${n.title} ${n.body}`).not.toContain(c.name.replace(/\s*\(가상\)/, ""));
      }
    }
    expect((await box("custA")).items.length).toBeGreaterThan(0);
    await expect(q("custA", "ax.notifications")).rejects.toThrow(/권한/);
  });
  it("DB에서도 막힌다: 생산·거래처 역할로 직접 읽어도 범위 밖 0행 · 앱 역할은 알림을 만들거나 고칠 수 없다", async () => {
    const asRole = <T>(key: string, sql: string, p: unknown[] = []) => C.withActor(actor(key), (tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;
    expect((await asRole<{ n: number }>("production", `select count(*)::int as n from notifications where audience <> 'STAFF'`))[0].n).toBe(0);
    expect((await asRole<{ n: number }>("custA", `select count(*)::int as n from notifications where customer_id is distinct from $1`, [ids.members.custA.customerId]))[0].n).toBe(0);
    await expect(asRole("custA", `select actor_member_id from notifications`)).rejects.toThrow(/permission denied/);
    for (const key of ["ceo", "office", "production", "custA"]) {
      await expect(asRole(key, `update notifications set title = 'x'`), key).rejects.toThrow(/permission denied/);
      await expect(asRole(key, `delete from notifications`), key).rejects.toThrow(/permission denied/);
      await expect(asRole(key, `insert into notifications (id, company_id, audience, kind, title, href) values ('ntf_x', $1, 'STAFF', 'X', 'x', '/ax')`, [ids.companyId]), key).rejects.toThrow(/permission denied/);
    }
  });
  it("어느 알림에도 금액·원가·마진이 없다", async () => {
    for (const n of await rows<{ title: string; body: string }>(`select title, body from notifications`)) expect(`${n.title} ${n.body}`).not.toMatch(/\d원|\d{1,3},\d{3}|원가|마진|공헌이익/);
  });
  it("모든 연결 주소가 실제로 있는 기록을 가리킨다", async () => {
    const TABLE: [RegExp, string][] = [
      [/^\/(?:ax\/quotes|portal\/rfq)\/([\w-]+)$/, "rfqs"],
      [/^\/(?:ax|portal)\/orders\/([\w-]+)$/, "orders"],
      [/^\/ax\/production\/plans\/([\w-]+)$/, "cut_plans"],
      [/^\/(?:ax\/customers\?tab=inquiries&|portal\/inquiries\?)i=([\w-]+)$/, "inquiries"],
    ];
    for (const { href } of await rows<{ href: string }>(`select distinct href from notifications`)) {
      const t = TABLE.map(([re, tb]) => [re.exec(href)?.[1], tb] as const).find(([id]) => id);
      expect(t, href).toBeTruthy();
      expect(await rows(`select 1 from ${t![1]} where id = $1`, [t![0]]), href).toHaveLength(1);
    }
  });
});

describe("업무 흐름", () => {
  const LINE = [{ kind: "TEMPERED", plies: [{ materialId: "CL8", process: "TEMPER" }], widthMm: 900, heightMm: 1500, qty: 4, edge: "SEAMED" }];
  it("거래처 요청 → 대표·사무실에만 새 알림 · 요청한 거래처와 생산에는 없음 · 보류 사유는 밖으로 나가지 않는다", async () => {
    const before = { ceo: await box("ceo"), office: await box("office"), prod: await box("production"), a: await box("custA") };
    const r = await run<{ rfqId: string }>("custA", "rfq.submit", { clientKey: "ntf-submit-0001", siteName: "알림 시험 현장", lines: LINE });
    const ceo = await box("ceo");
    expect(ceo.unread).toBe(before.ceo.unread + 1);
    expect((await box("office")).unread).toBe(before.office.unread + 1);
    expect(ceo.items[0]).toMatchObject({ kind: "RFQ_SUBMITTED", href: `/ax/quotes/${r.rfqId}`, read: false });
    expect((await box("production")).unread).toBe(before.prod.unread);
    expect((await box("custA")).unread).toBe(before.a.unread);

    const [o] = await rows<{ id: string; version: number; customer_id: string }>(`select id, version, customer_id from orders where status in ('CONFIRMED','PLANNED','IN_PRODUCTION') order by confirmed_at desc limit 1`);
    await run("office", "order.hold", { orderId: o.id, expectedVersion: o.version, hold: true, reason: "내부사유-입금확인전" });
    const all = await rows<{ title: string; body: string; audience: string }>(`select title, body, audience from notifications where kind = 'ORDER_HELD' and href like '%' || $1`, [o.id]);
    expect(all.map((x) => x.audience).sort()).toEqual(["CUSTOMER", "STAFF"]);
    expect(JSON.stringify(all)).not.toContain("내부사유");
    // 내가 한 일은 내 목록에 없다
    expect((await box("office")).items.some((n) => n.kind === "ORDER_HELD")).toBe(false);
    expect((await box("ceo")).items.some((n) => n.kind === "ORDER_HELD" && n.href.endsWith(o.id))).toBe(true);
  });
  it("읽음: 본인 것만 바뀐다 · 볼 수 없는 알림 번호는 무시 · 모두 읽음", async () => {
    const office0 = (await box("office")).unread;
    const ceo0 = await box("ceo");
    const first = ceo0.items.find((n) => !n.read)!;
    expect(await run("ceo", "notify.read", { ids: [first.id] })).toEqual({ read: 1 });
    expect(await run("ceo", "notify.read", { ids: [first.id] })).toEqual({ read: 0 });
    expect((await box("ceo")).unread).toBe(ceo0.unread - 1);
    expect((await box("office")).unread).toBe(office0);
    // 거래처가 내부 알림 번호를 보내도 읽음 기록이 생기지 않는다
    expect(await run("custA", "notify.read", { ids: ceo0.items.slice(0, 5).map((n) => n.id) })).toEqual({ read: 0 });
    await run("ceo", "notify.read", { all: true });
    expect((await box("ceo")).unread).toBe(0);
    expect((await box("office")).unread).toBe(office0);
  });
  it("오래된 알림은 숫자로 세지 않는다 (14일)", async () => {
    expect((await box("office", new Date(NOW.getTime() + 40 * 86400000))).unread).toBe(0);
  });
  it("업무가 거부되면 알림도 없다", async () => {
    const n0 = (await rows<{ n: number }>(`select count(*)::int as n from notifications`))[0].n;
    await expect(run("custA", "rfq.submit", { clientKey: "ntf-submit-0002", siteName: "x", lines: [] })).rejects.toThrow();
    expect((await rows<{ n: number }>(`select count(*)::int as n from notifications`))[0].n).toBe(n0);
  });
});
