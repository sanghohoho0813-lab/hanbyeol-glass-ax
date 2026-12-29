import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { josa } from "@/lib/shared/josa";

describe("조사 고르기", () => {
  it("한글은 받침, 숫자는 읽는 소리로 고른다", () => {
    expect(josa("수량", "을")).toBe("수량을");
    expect(josa("두께", "을")).toBe("두께를");
    expect(josa("거래처", "이")).toBe("거래처가");
    expect(josa("2,000", "은")).toBe("2,000은");
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => josa(n, "을")).join(" ")).toBe("0을 1을 2를 3을 4를 5를 6을 7을 8을 9를");
    expect(josa("투명 8mm", "이")).toBe("투명 8mm가");
    expect(josa("한별강화(가상)", "은")).toBe("한별강화(가상)은");
  });
  it("으로: ㄹ 받침은 '로'", () => {
    expect(josa("사무실", "으로")).toBe("사무실로");
    expect(josa("생산 담당", "으로")).toBe("생산 담당으로");
    expect(josa("대표", "으로")).toBe("대표로");
  });
  it("소리를 알 수 없으면 두 가지를 함께 적는다", () => {
    expect(josa("LOT-A", "을")).toBe("LOT-A을(를)");
    expect(josa("LOT-A", "으로")).toBe("LOT-A(으)로");
    expect(josa("", "이")).toBe("이(가)");
  });
  it("화면·서버 문구에 '을(를)' 같은 겹친 조사를 직접 쓰지 않는다", () => {
    const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : /\.tsx?$/.test(f) ? [join(d, f)] : []));
    const bad = files("src").filter((f) => !f.endsWith("josa.ts") && /을\(를\)|이\(가\)|은\(는\)|과\(와\)|와\(과\)|\(으\)로/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});
