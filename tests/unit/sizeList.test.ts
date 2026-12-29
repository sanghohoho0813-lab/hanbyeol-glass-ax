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

/** 레드팀(2026-12-29)에서 조용히 틀린 값이 들어가던 글 — 읽거나, 비우거나, 이유와 함께 돌려줘야 한다 */
describe("헷갈리는 글을 조용히 잘못 읽지 않는다", () => {
  const one = (t: string) => {
    const r = read(t);
    expect(r.rows, t).toHaveLength(1);
    return r.rows[0];
  };
  it.each([
    ["1200x900 구멍 2개 3장", 3, "구멍 2개"],
    ["1200x900 타공 2개, 3장", 3, "타공 2개"],
    ["1200x900 모따기 4개소 2장", 2, "모따기 4개소"],
    ["1200x900 타공 4개", null, "타공 4개"],
    ["타공 2개 1200x900", null, "타공 2개"],
    ["구멍2개 1200x900 3", 3, "구멍2개"],
    ["1200x900 수량:3 타공:2개", 3, "타공:2개"],
    ["1200x900 Ø12 구멍 2개 5장", 5, "Ø12 구멍 2개"],
    ["거실\t1200x900\t구멍 2개\t3장", 3, "구멍 2개"],
  ])("구멍·모따기 개수는 수량이 아니라 메모: %s", (t, qty, memo) => {
    const r = one(t);
    expect([r.widthMm, r.heightMm, r.qty]).toEqual([1200, 900, qty]);
    expect(r.memo).toContain(memo);
    if (qty === null) expect(r.notes).toContain("수량이 적혀 있지 않습니다");
  });
  it("수량 후보가 둘이면 고르지 않는다", () => {
    const r = one("1200x900 예비 1장 포함 5장");
    expect(r.qty).toBeNull();
    expect(r.notes.join()).toContain("둘 이상");
  });
  it.each(["101\t거실\t1200\t900\t3", "101\t1200\t900\t3", "거실\t1200\t900\t8\t3", "1200\t900\t8\t3", "1200, 900, 8, 3"])("제목 줄 없는 표에서 열이 헷갈리면 넣지 않고 제목 줄을 부탁한다: %s", (t) => {
    const r = read(t);
    expect(r.rows).toEqual([]);
    expect(r.skipped[0].reason).toContain("제목 줄");
  });
  it("자릿수 쉼표를 칸 나눔으로 보지 않는다", () => {
    expect(brief("1,200, 900, 3")).toEqual([["", 1200, 900, 3]]);
  });
  it.each([
    ["1200x900 5장, 1500x800 3장", [[1200, 900, 5], [1500, 800, 3]]],
    ["1200x900/5 1500x800/3", [[1200, 900, 5], [1500, 800, 3]]],
    ["1200*900(3) 1000*900(2)", [[1200, 900, 3], [1000, 900, 2]]],
    ["강화 8T 1200×900 2장, 800×700 3장", [[1200, 900, 2], [800, 700, 3]]],
    ["강화 8T 1200×900 2장 800×700 3장", null],
  ])("한 줄에 치수가 여러 개면 모두 읽거나 모두 돌려준다: %s", (t, want) => {
    const r = read(t);
    if (!want) {
      expect(r.rows).toEqual([]);
      return expect(r.skipped[0].reason).toContain("치수가 2개");
    }
    expect(r.rows.map((x) => [x.widthMm, x.heightMm, x.qty])).toEqual(want);
    if (t.startsWith("강화")) expect(r.rows.map((x) => x.materialIds)).toEqual([["CL8"], ["CL8"]]);
  });
  it("엑셀에서 합친 사양 칸은 아랫줄이 이어받고 그 사실을 적는다", () => {
    const r = read("부호\t재질\t가로\t세로\t수량\nW1\t투명 10T 강화\t1200\t900\t3\nW2\t\t1000\t900\t2\nW3\t\t800\t900\t1");
    expect(r.rows.map((x) => x.materialIds)).toEqual([["CL10"], ["CL10"], ["CL10"]]);
    expect(r.rows[1].notes.join()).toContain("이어받았습니다");
  });
  it("비고 칸은 버리지 않고 품목 메모로 옮긴다", () => {
    const r = one("위치\t가로\t세로\t수량\t비고\n거실\t1200\t900\t3\t구멍 2개 Ø12");
    expect([r.label, r.qty, r.memo]).toEqual(["거실", 3, "구멍 2개 Ø12"]);
  });
  it.each(["6T+12A+6T 1200x900 2장", "5+12+5 복층 1200x900 2장", "페어유리 1200x900 2장", "6+12A+6\n1200x900 2장"])("복층유리를 접합유리로 바꿔 넣지 않는다: %s", (t) => {
    const r = read(t);
    expect(r.rows).toEqual([]);
    expect(r.skipped.map((s) => s.reason).join()).toContain("복층유리");
  });
  it("6+0.76+6 은 접합 6+6에 중간막 0.76으로 읽는다", () => {
    const r = one("6+0.76+6 접합 1200x900 2장");
    expect([r.kind, r.materialIds, r.interlayer, r.qty]).toEqual(["LAMINATED", ["CL6", "CL6"], "PVB_076", 2]);
    expect(one("8+1.52+8 1200x900 2장").interlayer).toBe("PVB_152");
    expect(one("8+0.38+8 1200x900 2장").notes.join()).toContain("중간막");
  });
  it("수량이 따로 적혀 있으면 세 번째 숫자는 두께다", () => {
    const r = one("1200x900x10 3장");
    expect([r.qty, r.materialIds]).toEqual([3, ["CL10"]]);
    expect(r.notes.join()).toContain("두께로 읽었습니다");
  });
  it.each([
    ["1200x900 010-1234-5678", null],
    ["1200x900 12/25", null],
    ["1200x900 @15000", null],
    ["1200x900 5장 @15,000원", 5],
    ["1200x900 100000장", null],
  ])("전화번호·날짜·단가·지나친 수량은 수량이 아니다: %s", (t, qty) => {
    expect(one(t).qty).toBe(qty);
  });
  it("단위 없는 끝 숫자는 읽되 확인을 부탁한다", () => {
    const r = one("1200x900 거실 1");
    expect([r.qty, r.label]).toEqual([1, "거실"]);
    expect(r.notes.join()).toContain("확인");
    expect(one("1200x900 - 3").notes).toEqual([]);
  });
  it("소계와 합계가 함께 있으면 합계만 쓴다", () => {
    expect(read("1200x900 3장\n소계 3\n1000x900 4장\n소계 4\n합계 7장").declaredQty).toBe(7);
    expect(read("1200x900 3장\n소계 3\n1000x900 4장\n소계 4").declaredQty).toBe(7);
  });
  it("취소된 줄은 넣지 않고, 바꾼 줄은 확인을 부탁한다", () => {
    const r = read("1200x900 5장 취소\n1000x900 5장 → 6장\n800x900 2장으로 수정");
    expect(r.skipped[0]).toMatchObject({ no: 1 });
    expect(r.rows.every((x) => x.notes.join().includes("바꾼 내용"))).toBe(true);
    expect(r.rows[0].qty).toBeNull();
  });
  it("사양 줄을 추측해 적용한 것은 '읽지 못한 줄'이 아니다", () => {
    const r = read("8T 강화\n1200x900 2장");
    expect(r.skipped).toEqual([]);
    expect(r.guesses[0].reason).toContain("투명으로 읽었습니다");
    expect(r.rows[0].materialIds).toEqual(["CL8"]);
  });
  it("위 줄에 적용하라는 말, 아래 치수가 없는 사양은 적용되지 않았다고 알린다", () => {
    const a = read("1200x900 2장\n위 전부 10T 강화");
    expect(a.rows[0].materialIds).toBeUndefined();
    expect(a.skipped[0].reason).toContain("적용하지 않았습니다");
    expect(read("1200x900 2장\n10T 강화").skipped[0].reason).toContain("아래에 치수가 없어");
  });
  it.each([
    ["１２００×９００ ３장", 1200, 900, 3],
    ["1200ｘ900 3장", 1200, 900, 3],
    ["1200W x 900H 3장", 1200, 900, 3],
    ["900H x 1200W 3장", 1200, 900, 3],
    ["1200(가로)x900(세로) 3장", 1200, 900, 3],
    ["1200미리x900미리 3장", 1200, 900, 3],
    ["거실 1200 900 3", 1200, 900, 3],
  ])("흔한 표기를 읽는다: %s", (t, w, h, q) => {
    const r = one(t);
    expect([r.widthMm, r.heightMm, r.qty]).toEqual([w, h, q]);
  });
  it("제목에 cm라고 적힌 표는 mm로 바꾸고 알린다. 적혀 있지 않으면 바꾸지 않는다", () => {
    const r = one("위치\t가로(cm)\t세로(cm)\t수량\n거실\t120\t210\t2");
    expect([r.widthMm, r.heightMm]).toEqual([1200, 2100]);
    expect(r.notes.join()).toContain("mm로 바꿨습니다");
  });
  it("두 줄짜리 제목(규격 아래 가로·세로)에서 수량·이름을 잃지 않는다", () => {
    expect(brief("구분\t규격\t\t수량\n\t가로\t세로\t\n거실\t1200\t900\t3")).toEqual([["거실", 1200, 900, 3]]);
  });
  it("같은 규격 합치기는 메모가 다르면 합치지 않는다", () => {
    expect(mergeSame(read("1200x900 구멍 2개 3장\n1200x900 2장").rows)).toHaveLength(2);
  });
});
