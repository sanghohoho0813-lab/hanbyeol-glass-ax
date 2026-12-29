/** 원가 보정 순환 — 제안 → 적용 → 다시 제안해도 옛 오차로 돌아가지 않는다 · 정확도 집계 = 원 기록 · 바탕(원가표 확인) 유지 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import type { CalibrationEffect } from "@/lib/engine/calibration";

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
const c = async <T>(key: string, name: string, args: unknown) => (await K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `cal-${++seq}-aaaaaaaaaa`, requestId: "t", isDemo: true, now: NOW })).result as T;
const rows = <T>(sql: string, p: unknown[] = []) => sys((tx) => tx.query<T & Record<string, unknown>>(sql, p)) as Promise<T[]>;
type Prop = { proposals: { factor: string; proposed: number; current: number; mean: number }[]; unchanged: number; samples: number };
type P = { accuracy: { dataClass: string; n: number; excluded: number; parts: { key: string; perOrder: number; share: number }[]; versions: { version: number; n: number; bias: number; abs: number }[]; effect: CalibrationEffect } };
const mat = (r: Prop) => r.proposals.find((x) => x.factor === "materialContingencyRate");

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  sys = (await import("@/server/context")).asSystem;
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("견적 정확도", () => {
  it("항목별 차이·버전별 오차가 정산 원 기록과 같다", async () => {
    const a = (await q<P>("ceo", "profit.overview")).accuracy;
    const recs = await rows<{ est: Record<string, number>; actual: Record<string, number> & { missing?: string[] }; est_cost: number; actual_cost: number; v: number }>(`select oc.est, oc.actual, oc.est_cost, oc.actual_cost, qc.cost_params_version as v from order_closeouts oc join orders o on o.id = oc.order_id join quote_costings qc on qc.quote_id = o.quote_id`);
    const { usableCloseout } = await import("@/lib/engine/calibration");
    const ok = recs.filter((r) => usableCloseout(r.actual.missing));
    expect([a.n, a.excluded]).toEqual([ok.length, recs.length - ok.length]);
    expect(a.n).toBeGreaterThanOrEqual(5);
    const est = ok.reduce((s, r) => s + r.est_cost, 0);
    for (const p of a.parts) {
      const of = (x: Record<string, number>) => (p.key === "material" ? x.material + x.remnantCredit : x[p.key]);
      const d = ok.reduce((s, r) => s + of(r.actual) - of(r.est), 0);
      expect(p.perOrder, p.key).toBe(Math.round(d / ok.length) || 0);
      expect(p.share, p.key).toBeCloseTo(d / est, 9);
    }
    for (const v of a.versions) {
      const xs = ok.filter((r) => r.v === v.version).map((r) => r.actual_cost / r.est_cost - 1);
      expect(v.n).toBe(xs.length);
      expect(v.bias).toBeCloseTo(xs.reduce((s, x) => s + x, 0) / xs.length, 9);
      expect(v.abs).toBeCloseTo(xs.reduce((s, x) => s + Math.abs(x), 0) / xs.length, 9);
    }
    expect(a.effect.state).toBe("NONE");
    await expect(q("office", "profit.overview")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("보정 순환", () => {
  it("적용한 보정이 들어간 견적으로 다시 계산해도 같은 보정률 → 제안 없음 (예전: 0으로 되돌리는 제안)", async () => {
    const r1 = await c<Prop>("ceo", "calibration.propose", {});
    const p1 = mat(r1)!;
    expect(p1, "데모 정산에 원판 차이가 있어야 의미 있는 시험").toBeTruthy();
    const id = (await rows<{ id: string }>(`select id from calibration_proposals where status = 'PROPOSED' and factor = 'materialContingencyRate'`))[0].id;
    const dec = await c<{ costVersion: number }>("ceo", "calibration.decide", { proposalId: id, apply: true });
    // 이후 견적이 새 버전으로 계산된 상황: 예상 원판이 (1 + 보정률)배, 현장 실제는 그대로
    await rows(`update quote_costings set cost_params_version = $1`, [dec.costVersion]);
    await rows(`update order_closeouts set est = jsonb_set(est, '{material}', to_jsonb((est->>'material')::float * (1 + $1::float)))`, [p1.proposed]);
    const r2 = await c<Prop>("ceo", "calibration.propose", {});
    expect(mat(r2), `다시 제안하면 안 된다: ${JSON.stringify(r2.proposals)}`).toBeUndefined();
    expect(r2.unchanged).toBeGreaterThanOrEqual(1);
    const eff = (await q<P>("ceo", "profit.overview")).accuracy.effect;
    expect(eff.state).toBe("WAITING"); // 비교할 앞 버전 정산이 없으면 효과를 말하지 않는다
  });
  it("가설 원가에 보정을 적용해도 '실제 원가표 반영'이 되지 않는다 · 원가표 확인 뒤의 보정은 확인 상태를 유지", async () => {
    const act = async () => (await rows<{ source: string; base_source: string }>(`select source, base_source from cost_params where active`))[0];
    const ready = async () => (await q<{ readiness: { key: string; ok: boolean; note: string }[] }>("ceo", "evidence.overview")).readiness.find((x) => x.key === "COST")!;
    expect(await act()).toEqual({ source: "CALIBRATION", base_source: "DEMO_DEFAULT" });
    expect(await ready()).toMatchObject({ ok: false });
    expect((await ready()).note).toMatch(/데모 기본값/);
    await c("ceo", "config.cost", { patch: {}, costTableConfirmed: true, note: "원가표 대조 완료" });
    await rows(`update quote_costings set cost_params_version = 1`);
    await rows(`insert into calibration_proposals (id, company_id, factor, sample_n, ratio_mean, ratio_sd, current_value, proposed_value) values ('cal_test_confirmed_1', $1, 'breakageRate', 9, 0.03, 0.01, 0.02, 0.03)`, [ids.companyId]);
    await c("ceo", "calibration.decide", { proposalId: "cal_test_confirmed_1", apply: true });
    expect(await act()).toEqual({ source: "CALIBRATION", base_source: "COST_TABLE" });
    expect(await ready()).toMatchObject({ ok: true });
  });
});
