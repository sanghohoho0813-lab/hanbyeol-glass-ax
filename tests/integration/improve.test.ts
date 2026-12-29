/** 개선 조치: 전후 집계 = 검사 원 기록 · 정정은 처음 검사한 날로 · 연습 기록 제외 · 권한 · 중복·날짜 검증 · 결정 */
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
const q = async <T>(key: string, name: string, args: unknown = {}) => (await K.executeQuery(R.queryByName(name)!, actor(key), args, NOW)) as T;
const c = async <T>(key: string, name: string, args: unknown) => (await K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `imp-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now: NOW })).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => sys((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;
type Item = { id: string; cause: string; title: string; days: number; beforeFrom: string; started_on: string; afterTo: string; before: { inspected: number; defects: number }; after: { inspected: number; defects: number }; verdict: string; status: string; version: number; overlap: number };
type L = { dataClass: string; items: Item[]; total: number };

/** 조회와 다른 방법(원 기록을 하나씩)으로 센 값 */
async function byHand(it: Item, type: string | null = null) {
  const all = await rows<{ id: string; status: string; corrects_id: string | null; inspected_at: string | Date; data_class: string; lines: { passed: number; failed: number; defects: { cause: string; type: string; qty: number }[] }[] }>(`select id, status, corrects_id, inspected_at, data_class, lines from inspections`);
  const first = (x: (typeof all)[number]): Date => (x.corrects_id ? first(all.find((y) => y.id === x.corrects_id)!) : new Date(x.inspected_at));
  const kst = (d: Date) => new Date(d.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  const out = { before: { inspected: 0, defects: 0 }, after: { inspected: 0, defects: 0 } };
  for (const x of all.filter((y) => y.status === "ACTIVE" && y.data_class === "DEMO")) {
    const d = kst(first(x));
    if (d < it.beforeFrom || d >= it.afterTo) continue;
    const side = d < it.started_on ? out.before : out.after;
    for (const l of x.lines) {
      side.inspected += l.passed + l.failed;
      for (const f of l.defects ?? []) if (f.cause === it.cause && (!type || f.type === type)) side.defects += f.qty;
    }
  }
  return out;
}

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  sys = (await import("@/server/context")).asSystem;
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("개선 조치", () => {
  it("전후 검사·불량 수량이 검사 원 기록과 같고, 기간 길이가 같다", async () => {
    const { improvementId } = await c<{ improvementId: string }>("production", "improve.add", { cause: "TEMPERING", title: "강화로 롤러 청소 주기 단축", startedOn: "2026-11-10" });
    const l = await q<L>("production", "improve.list");
    const it = l.items.find((x) => x.id === improvementId)!;
    expect([it.days, it.beforeFrom, it.afterTo]).toEqual([20, "2026-10-21", "2026-11-30"]);
    const h = await byHand(it);
    expect(it.before).toMatchObject(h.before);
    expect(it.after).toMatchObject(h.after);
    expect(h.before.inspected + h.after.inspected).toBeGreaterThan(0);
    expect(l.dataClass).toBe("DEMO");
  });

  it("검사를 정정해도 조치 전 기록이 조치 후로 옮겨 가지 않는다", async () => {
    const it0 = (await q<L>("ceo", "improve.list")).items.find((x) => x.cause === "TEMPERING" && x.started_on === "2026-11-10")!;
    // 조치 전 기간의 검사 한 건을 지금(조치 후) 정정한다
    const old = (await rows<{ id: string; lines: { orderLineId: string; passed: number; failed: number; defects: unknown[] }[] }>(`select i.id, i.lines from inspections i join orders o on o.id = i.order_id where i.status = 'ACTIVE' and i.corrects_id is null and i.inspected_at < '2026-11-09T00:00:00+09:00' and i.inspected_at > '2026-10-22T00:00:00+09:00' order by i.inspected_at desc limit 1`))[0];
    expect(old, "조치 전 기간의 검사 기록").toBeTruthy();
    // 명령으로 정정할 수 없는(종료된) 주문일 수 있으므로 기록 구조를 그대로 만들어 조회만 확인한다
    await sys(async (tx) => {
      await tx.query(`insert into inspections (id, company_id, order_id, lines, status, corrects_id, correction_reason, data_class, inspected_at) select 'ins_corr_test', company_id, order_id, lines, 'ACTIVE', id, '시험', data_class, $2 from inspections where id = $1`, [old.id, NOW.toISOString()]);
      await tx.query(`update inspections set status = 'SUPERSEDED' where id = $1`, [old.id]);
    });
    const it1 = (await q<L>("ceo", "improve.list")).items.find((x) => x.id === it0.id)!;
    expect([it1.before, it1.after]).toEqual([it0.before, it0.after]);
    const h = await byHand(it1);
    expect(it1.before).toMatchObject(h.before);
  });

  it("연습·이관 분류의 검사와 조치는 섞지 않는다", async () => {
    const before = (await q<L>("ceo", "improve.list")).items;
    await sys((tx) => tx.query(`insert into inspections (id, company_id, order_id, lines, status, data_class, inspected_at) select 'ins_practice', company_id, order_id, '[{"orderLineId":"x","passed":0,"failed":500,"defects":[{"type":"BREAKAGE","cause":"TEMPERING","qty":500}]}]'::jsonb, 'ACTIVE', 'PRACTICE', '2026-11-20T10:00:00+09:00' from inspections limit 1`));
    expect((await q<L>("ceo", "improve.list")).items).toEqual(before);
  });

  it("유형까지 고르면 그 유형만 세고, 같은 원인의 다른 조치와 겹치면 표시한다", async () => {
    await c("ceo", "improve.add", { cause: "TEMPERING", defectType: "BREAKAGE", title: "파손만 보는 조치", startedOn: "2026-11-12" });
    const l = await q<L>("ceo", "improve.list");
    const it = l.items.find((x) => x.title === "파손만 보는 조치")!;
    expect(it.after).toMatchObject((await byHand(it, "BREAKAGE")).after);
    // 데모 예시 조치(강화 · 진행 중) 1건 + 위에서 등록한 조치 1건
    expect(l.items.filter((x) => x.cause === "TEMPERING")).toHaveLength(3);
    expect(it.overlap).toBe(2);
    expect(l.items.find((x) => x.title === "강화로 롤러 청소 주기 단축")!.overlap).toBe(2);
  });

  it("미래 날짜·오래된 날짜·같은 조치 중복 등록은 막는다", async () => {
    await expect(c("ceo", "improve.add", { cause: "HANDLING", title: "미래", startedOn: "2026-12-01" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(c("ceo", "improve.add", { cause: "HANDLING", title: "너무 오래전", startedOn: "2026-09-01" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(c("ceo", "improve.add", { cause: "TEMPERING", title: "강화로 롤러 청소 주기 단축", startedOn: "2026-11-20" })).rejects.toMatchObject({ code: "STATE" });
  });

  it("사무실은 볼 수만 있고 거래처는 볼 수도 없다", async () => {
    expect((await q<L>("office", "improve.list")).items.length).toBeGreaterThan(0);
    await expect(c("office", "improve.add", { cause: "HANDLING", title: "권한 시험", startedOn: "2026-11-20" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(q("custA", "improve.list")).rejects.toMatchObject({ code: "FORBIDDEN" });
    const { withActor } = await import("@/server/context");
    await expect(withActor(actor("custA"), (tx) => tx.query(`select * from improvement_actions`))).rejects.toThrow(/permission denied/);
  });

  it("중단하면 그날까지만 비교하고, 잘못 등록한 조치는 목록에서 빠지되 기록은 남는다", async () => {
    const l = await q<L>("ceo", "improve.list");
    const a = l.items.find((x) => x.title === "강화로 롤러 청소 주기 단축")!;
    const b = l.items.find((x) => x.title === "파손만 보는 조치")!;
    await c("production", "improve.decide", { improvementId: a.id, expectedVersion: a.version, decision: "STOPPED", note: "라인 정비로 중단" });
    await expect(c("production", "improve.decide", { improvementId: a.id, expectedVersion: a.version + 1, decision: "KEPT", note: "다시" })).rejects.toMatchObject({ code: "STATE" });
    await c("ceo", "improve.decide", { improvementId: b.id, expectedVersion: b.version, decision: "VOID", note: "중복 등록" });
    const n = await q<L>("ceo", "improve.list");
    expect(n.items.find((x) => x.id === a.id)).toMatchObject({ status: "STOPPED", afterTo: "2026-11-30" });
    expect(n.items.some((x) => x.id === b.id)).toBe(false);
    expect((await rows<{ status: string }>(`select status from improvement_actions where id = $1`, [b.id]))[0].status).toBe("VOID");
  });
});
