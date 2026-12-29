/** 지체상금 추정: 조건을 모르면 0원이 아니라 '모름', 늘고 준 금액을 따로 */
import { describe, expect, it } from "vitest";
import { feeChange, lateDaysOf, lateFee } from "@/lib/engine/lateFee";
import { shipOutlook } from "@/lib/shared/quoteDates";

describe("지체상금 추정", () => {
  it("공급가 × 하루 % × 늦은 달력일", () => {
    expect(lateDaysOf("2026-12-10", "2026-12-14")).toBe(4);
    expect(lateDaysOf("2026-12-10", "2026-12-10")).toBe(0);
    expect(lateDaysOf(null, "2026-12-14")).toBe(0);
    expect(lateFee({ amount: 10_000_000, pctPerDay: 0.1 }, 4)).toBe(40_000);
    expect(lateFee({ amount: 10_000_000, pctPerDay: 0 }, 4)).toBe(0);
  });
  it("조건 미입력은 0원이 아니라 null", () => {
    expect(lateFee({ amount: 10_000_000, pctPerDay: null }, 4)).toBeNull();
  });
  it("일정 변경: 약속일을 넘긴 날수가 달라진 주문만, 늘고 준 금액과 모르는 건수를 나눠서", () => {
    const terms = [
      { id: "a", amount: 10_000_000, pctPerDay: 0.1 },
      { id: "b", amount: 5_000_000, pctPerDay: 0.2 },
      { id: "c", amount: 90_000_000, pctPerDay: null },
      { id: "d", amount: 1_000_000, pctPerDay: 0.1 },
    ];
    const f = feeChange(
      [
        { id: "a", due: "2026-12-10", before: "2026-12-09", after: "2026-12-12" }, // 2일 늦음 → +20,000
        { id: "b", due: "2026-12-10", before: "2026-12-13", after: "2026-12-10" }, // 3일 → 0 : −30,000
        { id: "c", due: "2026-12-10", before: "2026-12-10", after: "2026-12-11" }, // 조건 모름
        { id: "d", due: "2026-12-30", before: "2026-12-09", after: "2026-12-12" }, // 여유 안 — 변화 없음
      ],
      terms,
    );
    expect(f).toMatchObject({ added: 20_000, saved: 30_000, unknown: 1 });
    expect(f.rows.map((r) => [r.id, r.diff])).toEqual([["a", 20_000], ["b", -30_000], ["c", null]]);
  });
  it("조건 표에 없는 주문도 모름으로 센다", () => {
    expect(feeChange([{ id: "x", due: "2026-12-10", before: "2026-12-10", after: "2026-12-11" }], [])).toMatchObject({ added: 0, unknown: 1 });
  });
});

describe("거래처 화면 출하 예정일", () => {
  const o = { status: "IN_PRODUCTION", customer_stage: "IN_PRODUCTION", promised_date: "2026-12-10", planned_ship_date: null as string | null };
  it("지난 날짜는 예정일로 보여 주지 않는다 (계획일·약속일 모두)", () => {
    expect(shipOutlook(o, "2026-12-10").kind).toBe("OK");
    expect(shipOutlook(o, "2026-12-11").kind).toBe("PAST");
    expect(shipOutlook({ ...o, planned_ship_date: "2026-12-09" }, "2026-12-10").kind).toBe("PAST");
    expect(shipOutlook({ ...o, planned_ship_date: "2026-12-12" }, "2026-12-10")).toEqual({ kind: "LATER", date: "2026-12-12" });
  });
  it("출하·인수·취소된 주문에는 예정일을 말하지 않는다", () => {
    expect(shipOutlook({ ...o, status: "SHIPPED" }, "2026-12-30").kind).toBe("DONE");
    expect(shipOutlook({ ...o, customer_stage: "DELIVERED" }, "2026-12-30").kind).toBe("DONE");
    expect(shipOutlook({ ...o, status: "CANCELLED" }, "2026-12-01").kind).toBe("CANCELLED");
    // 일부만 출하했으면 나머지 예정일을 계속 본다
    expect(shipOutlook({ ...o, status: "PARTIALLY_SHIPPED", customer_stage: "SHIPPED" }, "2026-12-11").kind).toBe("PAST");
  });
});
