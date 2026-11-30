/** 12주 실증 계획 · 파일럿 조건 · 성과 요약(핵심 변화 3 / 다음 행동 3) 순수 계산 */
import { describe, expect, it } from "vitest";
import { PHASES, PILOT_DEFAULTS, RESULT_RULES, natureOf, nextActions, pilotOf, pilotWeek, planOf, summaryChanges } from "@/lib/engine/pilot";
import type { KpiValue } from "@/lib/engine/kpi";

const kv = (o: Partial<KpiValue> & { key: KpiValue["key"] }): KpiValue => ({ value: null, sample: 0, excluded: {}, sufficient: false, baseline: null, delta: null, dataClass: "LIVE", ...o }) as KpiValue;
const READY_KEYS = ["LIVE_DATA", "BASELINE", "SAMPLE", "CONFIG", "COST", "SKU_PRICE", "CLOSEOUT", "DELIVERY_COST", "INSPECTION", "OWNER"];
const ready = (ok: string[]) => READY_KEYS.map((k) => ({ key: k, ok: ok.includes(k), note: k }));

describe("파일럿 조건", () => {
  it("저장 전에는 데모 기본값(가설) · 잘못된 값은 기본값으로", () => {
    expect(pilotOf(undefined)).toEqual(PILOT_DEFAULTS);
    expect(pilotOf({ startDate: "11/02", targetCount: -3, agreed: "yes" })).toMatchObject({ startDate: null, targetCount: PILOT_DEFAULTS.targetCount, agreed: false });
    expect(pilotOf({ startDate: "2026-11-02", targetCount: 30, agreed: true, owner: "공장장" })).toMatchObject({ startDate: "2026-11-02", targetCount: 30, agreed: true, owner: "공장장" });
  });
  it("주차: 시작일 없으면 null · 시작 전 0 · 1일째 1주 · 8일째 2주", () => {
    expect(pilotWeek(null, "2026-11-30")).toBeNull();
    expect(pilotWeek("2026-12-01", "2026-11-30")).toBe(0);
    expect(pilotWeek("2026-11-30", "2026-11-30")).toBe(1);
    expect(pilotWeek("2026-11-23", "2026-11-30")).toBe(2);
    expect(pilotWeek("2026-09-07", "2026-11-30")).toBe(13);
  });
});

describe("12주 계획 (v5.0: W1~2 / W3~4 / W5~8 / W9~12)", () => {
  it("단계·주차 범위가 v5.0과 같고 빈틈·겹침이 없다", () => {
    expect(PHASES.map((p) => p.label)).toEqual(["W1~2", "W3~4", "W5~8", "W9~12"]);
    let next = 1;
    for (const p of PHASES) {
      expect(p.weeks[0]).toBe(next);
      next = p.weeks[1] + 1;
      expect(p.exit.length).toBeGreaterThan(0);
    }
    expect(next).toBe(13);
  });
  it("종료 조건 충족 = DONE · 현재 주차 = CURRENT · 지난 단계 미충족 = BEHIND", () => {
    const pilot = { ...PILOT_DEFAULTS, startDate: "2026-11-02" };
    const { week, phases } = planOf(ready(["BASELINE", "CONFIG", "COST", "SKU_PRICE", "OWNER"]), pilot, "2026-11-30");
    expect(week).toBe(5);
    expect(phases.map((p) => p.state)).toEqual(["DONE", "BEHIND", "CURRENT", "UPCOMING"]);
    expect(phases[1].exitStatus.find((x) => x.key === "LIVE_DATA")!.ok).toBe(false);
  });
  it("앞 단계가 안 끝났으면 뒤 단계 조건이 충족되어도 완료가 아니다 (조건 표시만 충족)", () => {
    const { phases } = planOf(ready(["CLOSEOUT", "INSPECTION", "DELIVERY_COST"]), PILOT_DEFAULTS, "2026-11-30");
    expect(phases.map((p) => p.state)).toEqual(["UPCOMING", "UPCOMING", "UPCOMING", "UPCOMING"]);
    expect(phases[3].exitMet).toBe(true);
    const all = planOf(ready(READY_KEYS), PILOT_DEFAULTS, "2026-11-30");
    expect(all.phases.every((p) => p.state === "DONE")).toBe(true);
  });
  it("시작일이 없으면 주차를 모르므로 충족 여부만 (CURRENT·BEHIND 없음)", () => {
    const { week, phases } = planOf(ready([]), PILOT_DEFAULTS, "2026-11-30");
    expect(week).toBeNull();
    expect(phases.every((p) => p.state === "UPCOMING")).toBe(true);
  });
});

describe("숫자의 성격 · 핵심 변화", () => {
  it("성격: 값 없음 / 데모 / 초기 측정(표본 부족) / 실적", () => {
    expect(natureOf({ value: null, dataClass: "LIVE", sufficient: true })).toBe("NONE");
    expect(natureOf({ value: 10, dataClass: "DEMO", sufficient: true })).toBe("DEMO");
    expect(natureOf({ value: 10, dataClass: "LIVE", sufficient: false })).toBe("EARLY");
    expect(natureOf({ value: 10, dataClass: "LIVE", sufficient: true })).toBe("ACTUAL");
  });
  it("개선율은 운영 데이터 + Baseline + 표본 충족일 때만 · 나머지는 이유를 붙인다 · 최대 3개", () => {
    const b = { value: 10, sampleN: 20, period: "x", method: "m", dataClass: "LIVE" };
    const rows = summaryChanges([
      kv({ key: "KPI2_QUOTE_CONVERSION", value: 40, sufficient: true, baseline: b, delta: 0.2 }),
      kv({ key: "KPI3_QUOTE_LEAD_HOURS", value: 5, sufficient: false, baseline: b, delta: -0.5 }),
      kv({ key: "KPI3B_ON_TIME", value: 90, sufficient: true, baseline: null, delta: null }),
      kv({ key: "KPI1_SHEET_COST_PER_M2", value: 9000, sufficient: true, baseline: b, delta: -0.1, dataClass: "DEMO" }),
    ]);
    expect(rows.length).toBe(3);
    expect(rows[0]).toMatchObject({ key: "KPI2_QUOTE_CONVERSION", delta: 0.2, nature: "ACTUAL", why: "" });
    const lead = rows.find((r) => r.key === "KPI3_QUOTE_LEAD_HOURS");
    if (lead) expect(lead).toMatchObject({ delta: null, nature: "EARLY" });
    for (const r of rows.slice(1)) expect(r.delta).toBeNull();
    for (const r of rows.slice(1)) expect(r.why).not.toBe("");
  });
  it("대표 전용(원가) 지표는 요약에서도 빠진다", () => {
    const rows = summaryChanges([{ ...kv({ key: "KPI1_SHEET_COST_PER_M2", value: null }), restricted: true } as KpiValue]);
    expect(rows).toEqual([]);
  });
});

describe("다음 행동", () => {
  it("안 된 준비 항목을 계획 순서대로 최대 3개 · 모두 충족이면 없음", () => {
    const a = nextActions(ready([]));
    expect(a.length).toBe(3);
    expect(a.map((x) => x.key)).toEqual(["BASELINE", "CONFIG", "COST"]);
    expect(nextActions(ready(READY_KEYS))).toEqual([]);
    expect(nextActions(ready(["BASELINE", "CONFIG", "COST", "OWNER"])).map((x) => x.key)).toEqual(["SKU_PRICE", "LIVE_DATA", "INSPECTION"]);
    expect(nextActions(ready(["BASELINE", "CONFIG", "COST", "SKU_PRICE", "OWNER"])).map((x) => x.key)).toEqual(["LIVE_DATA", "INSPECTION", "DELIVERY_COST"]);
  });
});

describe("추천 결과 규칙", () => {
  it("결과 이벤트는 성공·실패가 겹치지 않고, 납기 판정 규칙은 이벤트 목록 없이 출하로 본다", () => {
    for (const [k, r] of Object.entries(RESULT_RULES)) {
      expect(r.success.filter((x) => r.failure.includes(x)), k).toEqual([]);
      if (r.onTime) expect(r.success.length + r.failure.length).toBe(0);
      else expect(r.success.length).toBeGreaterThan(0);
    }
  });
});
