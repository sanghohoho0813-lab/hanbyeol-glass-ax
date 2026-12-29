/** 화면에 내부 코드가 그대로 나오지 않게: 서버가 남기는 모든 업무 이벤트에 한글 이름이 있다 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EVENT_LABEL, plainVerdict, ROUTE_REASON, VERDICT } from "@/lib/client/labels";
import { day, dt, man, pct, won } from "@/lib/client/format";
import { VERDICT_NAME } from "@/lib/shared/verdict";

const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(path.join(dir, f)).isDirectory() ? files(path.join(dir, f)) : f.endsWith(".ts") ? [path.join(dir, f)] : []));

describe("이름표", () => {
  it("cx.emit 으로 남기는 이벤트 종류는 모두 EVENT_LABEL 에 있다", () => {
    const types = new Set<string>();
    for (const f of files("src/server")) for (const m of readFileSync(f, "utf8").matchAll(/emit\(\{\s*type:\s*([^,]+),/g)) for (const t of m[1].matchAll(/"([A-Z_]+)"/g)) if (t[1] !== "STAFF") types.add(t[1]);
    expect(types.size).toBeGreaterThan(50);
    expect([...types].filter((t) => !EVENT_LABEL[t])).toEqual([]);
  });
  it("판정 코드·배정 사유 코드에 이름이 있다", () => {
    expect(Object.keys(VERDICT).sort()).toEqual(Object.keys(VERDICT_NAME).sort());
    expect(plainVerdict("판정 RECOMMEND · 견적 1원")).toBe("판정 수주 권장 · 견적 1원");
    expect(Object.keys(ROUTE_REASON).sort()).toEqual(["CUSTOMER_FOLLOWUP", "NEW"]);
  });
  it("날짜는 한 덩어리로 줄이 바뀐다 (일반 칸이 섞이지 않음)", () => {
    expect(day("2026-12-31")).toBe("12.\u00a031.\u00a0(목)");
    expect(dt("2026-12-31T01:05:00Z")).not.toContain(" ");
  });
  it("반올림하면 0인 음수에 부호를 붙이지 않는다", () => {
    expect([won(-0), won(-0.3), man(-0.2), pct(-0.0002), pct(-0), pct(-0.0002, 0)]).toEqual(["0원", "0원", "0원", "0.0%", "0.0%", "0%"]);
    expect([won(-1), pct(-0.1), pct(-0.0006)]).toEqual(["-1원", "-10.0%", "-0.1%"]);
  });
});

describe("휴대폰 상단 짧은 이름", () => {
  it("사건·계획 번호와 '상세'만 빼고, 이름은 그대로 둔다", async () => {
    const { shortPlace } = await import("@/components/shell/crumb");
    expect(shortPlace("주문 HB-2612-0010")).toBe("주문");
    expect(shortPlace("생산계획 P-261229-01")).toBe("생산계획");
    expect(shortPlace("견적 상세")).toBe("견적");
    expect(shortPlace("한빛창호 (가상)")).toBe("한빛창호 (가상)");
    expect(shortPlace("HB-2612-0010")).toBe("HB-2612-0010");
  });
});
