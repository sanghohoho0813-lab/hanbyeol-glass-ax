import { describe, expect, it } from "vitest";
import { COST_LABEL, FACTORY_GROUP, factoryLabel, flatNums } from "@/lib/client/configLabels";
import { DEMO_COST_PARAMS, DEMO_FACTORY_CONFIG } from "@/lib/engine/config";

const KOREAN = /[가-힣]/;
describe("설정 화면 항목 이름", () => {
  it("제조조건의 모든 숫자 항목·묶음에 한글 이름이 있다 (DRILL·TEMPER 같은 코드가 화면에 나오지 않는다)", () => {
    const { version: _v, thickness: _t, ...cfg } = DEMO_FACTORY_CONFIG as unknown as Record<string, unknown>;
    const keys = flatNums(cfg).map(([k]) => k);
    expect(keys.length).toBeGreaterThan(30);
    expect(keys.filter((k) => !KOREAN.test(factoryLabel(k)))).toEqual([]);
    const groups = new Set(keys.filter((k) => k.includes(".")).map((k) => (k.split(".").length > 2 ? k.split(".").slice(0, 2).join(".") : k.split(".")[0])));
    expect([...groups].filter((g) => !KOREAN.test(FACTORY_GROUP[g] ?? ""))).toEqual([]);
  });
  it("원가 기준의 모든 숫자 항목에 한글 이름이 있다", () => {
    const keys = Object.entries(DEMO_COST_PARAMS).filter(([k, v]) => typeof v === "number" && k !== "version").map(([k]) => k);
    expect(keys.filter((k) => !KOREAN.test(COST_LABEL[k] ?? ""))).toEqual([]);
  });
});
