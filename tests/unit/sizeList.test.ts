/** 치수 목록 읽기: 실제로 오가는 형식(엑셀 복사·카톡·메일)을 읽고, 못 읽은 줄·추측한 값은 숨기지 않는다 */
import { describe, expect, it } from "vitest";
import { mergeSame, parseSizeList, sumArea, sumQty } from "@/lib/shared/sizeList";
import { DEMO_MATERIALS } from "@/lib/engine/config";

const M = DEMO_MATERIALS.map((m) => ({ id: m.id, name: m.name, thicknessMm: m.thicknessMm, base: m.base }));
const read = (t: string) => parseSizeList(t, M);
const brief = (t: string) => read(t).rows.map((r) => [r.label, r.widthMm, r.heightMm, r.qty]);

describe("엑셀에서 복사한 표", () => {
  it("제목 줄로 열을 찾는다 (열 순서·단위 표기가 달라도)", () => {
    const r = read("번호\t위치\t재질\t가로(mm)\t세로(mm)\t수량(장)\t비고\n1\t거실 창\t투명 8T 강화\t1,200\t1800\t4\t\n2\t안방\t로이 6mm 강화\t900\t1500\t2\t평연마\n합계\t\t\t\t\t6\t");
    expect(r.rows.map((x) => [x.label, x.widthMm, x.heightMm, x.qty, x.kind, x.materialIds, x.edge])).toEqual([
      ["거실 창", 1200, 1800, 4, "TEMPERED", ["CL8"], undefined],
      ["안방", 900, 1500, 2, "TEMPERED", ["LE6"], "FLAT_POLISH"],
    ]);
    expect([r.declaredQty, sumQty(r.rows), r.skipped]).toEqual([6, 6, []]);
  });
  it("세로가 먼저 오는 표를 뒤집지 않는다", () => {
    expect(brief("품명\t세로\t가로\tEA\nA1\t2100\t950\t3")).toEqual([["A1", 950, 2100, 3]]);
  });
  it("규격 한 칸(1200x900)과 두께 숫자 칸을 읽는다", () => {
    const r = read("부호\t규격\t두께\t수량\nW1\t1200 x 900\t10\t5");
    expect(r.rows[0]).toMatchObject({ label: "W1", widthMm: 1200, heightMm: 900, qty: 5, materialIds: ["CL10"] });
    expect(r.rows[0].notes.join()).toContain("투명으로 읽었습니다");
  });
  it("제목 줄이 없으면 순번을 빼고 숫자 순서로 읽는다", () => {
    expect(brief("1\t현관\t800\t2100\t2\n2\t복도\t700\t1900\t1")).toEqual([
      ["현관", 800, 2100, 2],
      ["복도", 700, 1900, 1],
    ]);
    expect(brief("거실,1200,900,3")).toEqual([["거실", 1200, 900, 3]]);
  });
  it("수량 칸이 비었거나 글자면 0으로 만들지 않고 비워 둔다", () => {
    const r = read("가로\t세로\t수량\n1000\t1000\t\n1000\t900\t미정");
    expect(r.rows.map((x) => x.qty)).toEqual([null, null]);
    expect(r.rows[1].notes).toContain("수량 칸을 숫자로 읽지 못했습니다");
  });
});

describe("글로 적힌 목록 (카톡·메일)", () => {
  it.each([
    ["거실 1200x1800 4장", "거실", 1200, 1800, 4],
    ["1) 안방창 900*1500 - 2EA", "안방창", 900, 1500, 2],
    ["주방 1,250 × 1,100 = 3", "주방", 1250, 1100, 3],
    ["3장 1200X900", "", 1200, 900, 3],
    ["W1200 x H900 5매", "", 1200, 900, 5],
    ["H 2100 W 800 1장 현관", "현관", 800, 2100, 1],
    ["가로 1200mm 세로 900mm 2장", "", 1200, 900, 2],
    ["[홍길동] [오전 10:23] 욕실 600x700 1장", "홍길동 욕실", 600, 700, 1],
  ])("%s", (t, label, w, h, q) => {
    const r = read(t);
    expect(r.skipped).toEqual([]);
    expect([r.rows[0].widthMm, r.rows[0].heightMm, r.rows[0].qty]).toEqual([w, h, q]);
    if (label !== "홍길동 욕실") expect(r.rows[0].label).toBe(label);
    else expect(r.rows[0].label).toContain("욕실");
  });
  it("세 번째 숫자: T·mm가 붙으면 두께, 장이 붙으면 수량, 아무것도 없으면 수량으로 읽고 확인을 부탁한다", () => {
    const [a, b, c] = read("1200x900x8T 3장\n1200x900x3장\n1200x900x10").rows;
    expect([a.materialIds, a.qty]).toEqual([["CL8"], 3]);
    expect([b.qty, b.notes]).toEqual([3, []]);
    expect(c.qty).toBe(10);
    expect(c.notes.join()).toContain("두께라면 고쳐 주세요");
  });
  it("치수 없이 사양만 적힌 줄은 아래 줄에 적용되고, 다음 사양 줄에서 바뀐다", () => {
    const r = read("투명 8T 강화 평연마\n1200x900 2장\n800x600 1장\n\n8+8 접합 SGP\n1000x1000 3장\n1000x1000 1장 배강도");
    expect(r.rows.map((x) => [x.kind, x.materialIds, x.edge, x.interlayer])).toEqual([
      ["TEMPERED", ["CL8"], "FLAT_POLISH", undefined],
      ["TEMPERED", ["CL8"], "FLAT_POLISH", undefined],
      ["LAMINATED", ["CL8", "CL8"], undefined, "SGP_152"],
      ["HEAT_STRENGTHENED", ["CL8"], undefined, "SGP_152"],
    ]);
  });
  it("등록되지 않은 두께·재질은 바꿔치기하지 않고 알린다", () => {
    const r = read("투명 9T 1200x900 2장");
    expect(r.rows[0].materialIds).toBeUndefined();
    expect(r.rows[0].notes.join()).toContain("등록된 재질에 없어");
  });
});

describe("읽지 못한 줄은 숨기지 않는다", () => {
  it("m·cm로 보이는 값, 소수점, 너무 큰 값, 치수 없는 줄은 이유와 함께 돌려준다", () => {
    const r = read("1.2x0.9 3장\n120x90 2장\n1200.5x900 1장\n12000x900 1장\n빨리 부탁드립니다\n1200.0x900 1장");
    expect(r.rows.map((x) => x.widthMm)).toEqual([1200]);
    expect(r.skipped.map((s) => s.no)).toEqual([1, 2, 3, 4, 5]);
    expect(r.skipped[0].reason).toContain("mm로 바꿔");
    expect(r.skipped[4].reason).toContain("가로×세로를 찾지 못했습니다");
  });
  it("수량이 없는 줄은 비워 두고 알린다", () => {
    const r = read("거실 1200x900");
    expect(r.rows[0].qty).toBeNull();
    expect(r.rows[0].notes).toContain("수량이 적혀 있지 않습니다");
  });
  it("모든 줄은 품목·사양·합계·못 읽은 줄 중 하나로 남는다 (조용히 사라지지 않음)", () => {
    const t = "투명 8T\n거실 1200x900 2장\nabc\n합계 5장\n800x600 3장\n1.1x2";
    const r = read(t);
    expect(r.rows.length + r.skipped.length + 1 /* 사양 */ + 1 /* 합계 */).toBe(6 + r.skipped.filter((s) => s.no === 1).length);
    expect(r.declaredQty).toBe(5);
    expect(sumQty(r.rows)).toBe(5);
  });
});

describe("같은 규격 합치기", () => {
  it("수량은 더하고 이름은 이어 붙이며, 전체 수량·면적은 그대로다", () => {
    const rows = read("거실 1200x900 2장\n안방 1200x900 3장\n주방 900x1200 1장\n현관 1200x900").rows;
    const m = mergeSame(rows);
    expect(m.map((r) => [r.label, r.qty])).toEqual([["거실, 안방", 5], ["주방", 1], ["현관", null]]);
    expect([sumQty(m), sumArea(m).toFixed(4)]).toEqual([sumQty(rows), sumArea(rows).toFixed(4)]);
    expect(rows[0].qty).toBe(2);
  });
});
