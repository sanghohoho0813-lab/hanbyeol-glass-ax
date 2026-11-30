/** 주문 줄 수량 계산 (부분 생산·재제작·접합 판 재질) — 실제로 틀리기 쉬운 경우를 고정 */
import { describe, expect, it } from "vitest";
import { lineQty, lineViolations, type Ply, type StageRec } from "@/lib/engine/lineQty";

const T = (m: string): Ply => ({ materialId: m, process: "TEMPER" });
const A = (m: string): Ply => ({ materialId: m, process: "ANNEALED" });
const q = (qty: number, kind: string, plies: Ply[], results: StageRec[], ins: { passed: number; failed: number }[] = [], shipped = 0) => lineQty({ qty, kind, plies, results, inspections: ins, shipped });

describe("단판 강화", () => {
  it("재단 불량은 다시 재단할 수량에 한 번만 (이중 계산 없음)", () => {
    // 4장 주문: 재단 양품 3 · 불량 1 → 1장만 더 재단
    const r = q(4, "TEMPERED", [T("CL8")], [{ stage: "CUT", good: 3, defect: 1, materialId: "CL8" }]);
    expect(r.needCut.CL8).toBe(1);
    expect(r.cutUnits).toBe(3);
    expect(r.failedTotal).toBe(1);
  });
  it("강화 불량·검사 불합격만큼 재제작 · 합격은 주문 수량을 넘지 않는다", () => {
    const recs: StageRec[] = [
      { stage: "CUT", good: 4, defect: 0 },
      { stage: "TEMPER", good: 3, defect: 1 },
    ];
    let r = q(4, "TEMPERED", [T("CL8")], recs, [{ passed: 2, failed: 1 }]);
    expect(r.needCut.CL8).toBe(2); // 강화 불량 1 + 검사 불합격 1
    expect(r.inspectable).toBe(0);
    expect(r.temperCap.CL8).toBe(0);
    // 재제작 2장 재단·강화 → 검사 2장 가능 → 모두 합격하면 4/4
    recs.push({ stage: "CUT", good: 2, defect: 0 }, { stage: "TEMPER", good: 2, defect: 0 });
    r = q(4, "TEMPERED", [T("CL8")], recs, [{ passed: 2, failed: 1 }, { passed: 2, failed: 0 }]);
    expect(r.needCut.CL8).toBe(0);
    expect(r.passed).toBe(4);
    expect(lineViolations(r)).toEqual([]);
  });
  it("부분 출하·잔여 수량", () => {
    const r = q(10, "TEMPERED", [T("CL8")], [{ stage: "CUT", good: 10, defect: 0 }, { stage: "TEMPER", good: 10, defect: 0 }], [{ passed: 7, failed: 0 }], 4);
    expect(r.shippable).toBe(3);
    expect(r.remaining).toBe(6);
    expect(r.inspectable).toBe(3);
  });
});

describe("접합 유리 (판 여러 장 = 제품 1개)", () => {
  it("같은 재질 강화 2판: 한 제품의 판이 서로 다른 강화로 적재에 나뉘어도 제품 수가 맞다", () => {
    // 2개 주문 → 재단 2개(판 4장) → 적재 1: 3판, 적재 2: 1판 (판 단위 기록)
    const r = q(2, "LAMINATED", [T("CL6"), T("CL6")], [
      { stage: "CUT", good: 2, defect: 0, materialId: "CL6" },
      { stage: "TEMPER", good: 3, defect: 0, materialId: "CL6", plies: true },
      { stage: "TEMPER", good: 1, defect: 0, materialId: "CL6", plies: true },
    ]);
    expect(r.temperedUnits).toBe(2);
    expect(r.lamCap).toBe(2);
    expect(r.temperCap.CL6).toBe(0);
  });
  it("강화 판 1장 깨짐 → 그 재질만 제품 1개분 재단 · 남는 판은 버림", () => {
    const r = q(2, "LAMINATED", [T("CL6"), T("CL6")], [
      { stage: "CUT", good: 2, defect: 0, materialId: "CL6" },
      { stage: "TEMPER", good: 3, defect: 1, materialId: "CL6", plies: true },
    ]);
    expect(r.temperedUnits).toBe(1);
    expect(r.needCut.CL6).toBe(1);
    // 재단 1개(2판) 더 → 강화 2판 양품 → 판 5장 = 제품 2개
    const r2 = q(2, "LAMINATED", [T("CL6"), T("CL6")], [
      { stage: "CUT", good: 2, defect: 0, materialId: "CL6" },
      { stage: "TEMPER", good: 3, defect: 1, materialId: "CL6", plies: true },
      { stage: "CUT", good: 1, defect: 0, materialId: "CL6" },
      { stage: "TEMPER", good: 2, defect: 0, materialId: "CL6", plies: true },
    ]);
    expect(r2.temperedUnits).toBe(2);
    expect(r2.needCut.CL6).toBe(0);
    expect(lineViolations(r2)).toEqual([]);
  });
  it("서로 다른 재질(로이 + 투명): 재질별로 재단·강화, 제품 수는 둘 중 적은 쪽", () => {
    const recs: StageRec[] = [
      { stage: "CUT", good: 5, defect: 0, materialId: "LE6" },
      { stage: "CUT", good: 3, defect: 1, materialId: "CL6" },
    ];
    let r = q(5, "LAMINATED", [T("LE6"), T("CL6")], recs);
    expect(r.cutUnits).toBe(3);
    expect(r.needCut).toEqual({ LE6: 0, CL6: 2 });
    recs.push({ stage: "TEMPER", good: 5, defect: 0, materialId: "LE6", plies: true }, { stage: "TEMPER", good: 3, defect: 0, materialId: "CL6", plies: true });
    r = q(5, "LAMINATED", [T("LE6"), T("CL6")], recs);
    expect(r.temperedUnits).toBe(3);
    expect(r.lamCap).toBe(3);
  });
  it("강화 판 + 비강화 판: 비강화 판은 재단 양품으로 접합 가능", () => {
    const r = q(3, "LAMINATED", [T("CL8"), A("CL8")], [
      { stage: "CUT", good: 3, defect: 0, materialId: "CL8" },
      { stage: "TEMPER", good: 3, defect: 0, materialId: "CL8", plies: true },
    ]);
    expect(r.temperPliesPerUnit.CL8).toBe(1);
    expect(r.temperedUnits).toBe(3);
    expect(r.lamCap).toBe(3);
  });
  it("접합 불량·검사 불합격은 모든 재질을 다시 재단", () => {
    const r = q(2, "LAMINATED", [T("LE6"), T("CL6")], [
      { stage: "CUT", good: 2, defect: 0, materialId: "LE6" },
      { stage: "CUT", good: 2, defect: 0, materialId: "CL6" },
      { stage: "TEMPER", good: 2, defect: 0, materialId: "LE6", plies: true },
      { stage: "TEMPER", good: 2, defect: 0, materialId: "CL6", plies: true },
      { stage: "LAMINATE", good: 1, defect: 1 },
    ], [{ passed: 0, failed: 1 }]);
    expect(r.needCut).toEqual({ LE6: 2, CL6: 2 });
    expect(r.inspectable).toBe(0);
  });
});

describe("위반 탐지", () => {
  it("강화가 재단보다 많음 · 검사가 검사 가능보다 많음 · 출하가 합격보다 많음 · 과잉 합격", () => {
    expect(lineViolations(q(2, "TEMPERED", [T("CL8")], [{ stage: "CUT", good: 1, defect: 0 }, { stage: "TEMPER", good: 2, defect: 0 }]))[0]).toMatch(/강화 처리/);
    expect(lineViolations(q(2, "TEMPERED", [T("CL8")], [{ stage: "CUT", good: 2, defect: 0 }, { stage: "TEMPER", good: 1, defect: 0 }], [{ passed: 2, failed: 0 }])).some((x) => /검사/.test(x))).toBe(true);
    expect(lineViolations(q(2, "TEMPERED", [T("CL8")], [{ stage: "CUT", good: 2, defect: 0 }, { stage: "TEMPER", good: 2, defect: 0 }], [{ passed: 1, failed: 0 }], 2)).some((x) => /출하/.test(x))).toBe(true);
    expect(lineViolations(q(1, "TEMPERED", [T("CL8")], [{ stage: "CUT", good: 2, defect: 0 }, { stage: "TEMPER", good: 2, defect: 0 }], [{ passed: 2, failed: 0 }])).some((x) => /과잉/.test(x))).toBe(true);
    expect(lineViolations(q(2, "TEMPERED", [T("CL8")], []), { planned: { CL8: 3 } }).some((x) => /계획/.test(x))).toBe(true);
  });
});
