import { describe, expect, it } from "vitest";
import { choseong, isChoseong, likeOf, searchTokens, textMatches } from "@/lib/shared/searchText";

describe("통합 검색 문자열 규칙", () => {
  it("초성", () => {
    expect(choseong("한빛창호")).toBe("ㅎㅂㅊㅎ");
    expect(choseong("㈜A유리 1동")).toBe("㈜Aㅇㄹ 1ㄷ");
    expect(isChoseong("ㅎㅂ")).toBe(true);
    expect(isChoseong("ㅎ ㅂ")).toBe(true);
    for (const x of ["ㅎ", "한", "ㅎ빛", "ab"]) expect(isChoseong(x)).toBe(false);
  });
  it("단어 나누기 · % _ \\ 는 글자 그대로", () => {
    expect(searchTokens("  한빛   강남 한빛 ")).toEqual(["한빛", "강남"]);
    expect(searchTokens("a b c d e f g")).toHaveLength(5);
    expect(likeOf("50%_\\")).toBe("%50\\%\\_\\\\%");
  });
  it("메뉴 찾기: 띄어쓰기·대소문자 무시 · 초성", () => {
    expect(textMatches("원판·잔재 최적화", "잔재최적화")).toBe(true);
    expect(textMatches("AX 코치", "ax")).toBe(true);
    expect(textMatches("거래처", "ㄱㄹㅊ")).toBe(true);
    expect(textMatches("거래처", "견적")).toBe(false);
    expect(textMatches("거래처", "")).toBe(false);
  });
});
