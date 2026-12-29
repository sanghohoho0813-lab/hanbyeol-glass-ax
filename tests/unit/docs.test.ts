import { describe, expect, it } from "vitest";
import { hangulWon } from "@/lib/shared/hangulMoney";
import { missingCompanyInfo, pickCompanyInfo } from "@/lib/shared/companyInfo";
import { groupLoads, groupSheets } from "@/components/docs/WorksheetDoc";
import { markOf } from "@/components/viz/NestingView";

describe("금액 한글 표기", () => {
  it.each([
    [0, "일금 영원정"],
    [1, "일금 일원정"],
    [10, "일금 일십원정"],
    [1_000, "일금 일천원정"],
    [10_000, "일금 일만원정"],
    [1_234_500, "일금 일백이십삼만사천오백원정"],
    [20_300_010, "일금 이천삼십만일십원정"],
    [100_000_000, "일금 일억원정"],
    [100_000_001, "일금 일억일원정"],
    [1_200_050_000, "일금 일십이억오만원정"],
    [2_000_000_000_000, "일금 이조원정"],
  ])("%i", (n, s) => expect(hangulWon(n)).toBe(s));
  it("음수·소수·너무 큰 값은 적지 않는다 (틀린 금액보다 빈칸)", () => {
    for (const n of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 1e16]) expect(hangulWon(n)).toBe("");
  });
});

describe("회사 정보", () => {
  it("알려진 항목만 문자열로 — 섞여 들어온 값은 문서로 나가지 않는다", () => {
    const r = pickCompanyInfo({ ceoName: " 홍길동 ", secret: "x", phone: 123, address: null });
    expect(r.ceoName).toBe("홍길동");
    expect(r.phone).toBe("");
    expect(Object.keys(r)).not.toContain("secret");
    for (const bad of [null, undefined, "글자", [1, 2]]) expect(pickCompanyInfo(bad).ceoName).toBe("");
  });
  it("비어 있는 필수 항목 이름", () => {
    expect(missingCompanyInfo("", pickCompanyInfo({}))).toEqual(["사업자등록번호", "대표자명", "사업장 주소", "대표 전화"]);
    expect(missingCompanyInfo("000-00-00000", pickCompanyInfo({ ceoName: "가", address: "나", phone: "다" }))).toEqual([]);
  });
});

describe("작업지시서", () => {
  it("조각 기호 A…Z, AA…", () => {
    expect([0, 1, 25, 26, 27, 51, 52, 701, 702].map(markOf)).toEqual(["A", "B", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
  });
  it("똑같은 원판 배치는 한 그림으로 묶고, 잔재는 실물이 달라 묶지 않는다", () => {
    const pl = [{ ref: "a", x: 0, y: 0, w: 100, h: 100 }];
    const s = (kind: string, stockId: string, placements = pl) => ({ kind, stockId, w: 1000, h: 1000, placements });
    const g = groupSheets([s("SHEET", "sku"), s("SHEET", "sku"), s("SHEET", "sku", [{ ...pl[0], x: 5 }]), s("REMNANT", "r1"), s("REMNANT", "r2")] as Parameters<typeof groupSheets>[0]);
    expect(g.map((x) => x.nos)).toEqual([[1, 2], [3], [4], [5]]);
    expect(g.reduce((t, x) => t + x.nos.length, 0)).toBe(5);
  });
  it("똑같은 강화로 적재는 묶되, 적재 번호는 하나도 빠지지 않는다", () => {
    const pl = [{ ref: "a", x: 0, y: 0, w: 100, h: 100 }];
    const l = (load_no: string, over = {}) => ({ load_no, process: "TEMPER", thickness_mm: 8, coated: false, layout: pl, ...over });
    const g = groupLoads([l("1"), l("2"), l("3", { coated: true }), l("4", { layout: [{ ...pl[0], x: 9 }] }), l("5")]);
    expect(g.map((x) => x.map((y) => y.load_no))).toEqual([["1", "2", "5"], ["3"], ["4"]]);
  });
});
