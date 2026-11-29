/** 자료 이관 순수 함수: CSV 해석 · 열 추정 · 행 검증 · 거래처 중복 판단 */
import { describe, expect, it } from "vitest";
import { applyMapping, customerDuplicates, guessMapping, normalizeCompanyName, normalizeDate, parseCsv, validateRow } from "@/lib/shared/importer";

describe("CSV 해석", () => {
  it("BOM·따옴표·쉼표·줄바꿈이 든 칸·CRLF·빈 줄", () => {
    const t = '﻿거래처명,전화,메모\r\n"한빛창호, 본사",010-1234-5678,"두 줄\n메모"\r\n\r\n"따옴표 ""인용""",,끝\n';
    expect(parseCsv(t)).toEqual([
      ["거래처명", "전화", "메모"],
      ["한빛창호, 본사", "010-1234-5678", "두 줄\n메모"],
      ['따옴표 "인용"', "", "끝"],
    ]);
  });
  it("마지막 줄 줄바꿈 없어도 · 빈 칸만 있는 줄은 버림", () => {
    expect(parseCsv("a,b\n1,2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a,b\n,\n1,2\n")).toEqual([["a", "b"], ["1", "2"]]);
  });
});

describe("열 추정 · 매핑", () => {
  it("한국어 머리글에서 필드를 찾고 같은 열을 두 번 쓰지 않는다", () => {
    const m = guessMapping(["상호", "사업자등록번호", "대표 전화", "담당자", "담당자 연락처", "비고"], "CUSTOMERS");
    expect(m).toMatchObject({ name: 0, bizNo: 1, phone: 2, contactName: 3, contactPhone: 4, note: 5 });
    const s = guessMapping(["재질", "가로(mm)", "세로(mm)", "재고수량", "매입단가", "LOT번호"], "SHEET_STOCK");
    expect(s).toMatchObject({ material: 0, widthMm: 1, heightMm: 2, qty: 3, unitCost: 4, lotNo: 5, receivedOn: null });
  });
  it("매핑 적용 — 없는 열은 빼고 앞뒤 공백 제거", () => {
    expect(applyMapping([[" A ", "B"]], { name: 0, phone: null })).toEqual([{ name: "A" }]);
  });
});

describe("행 검증", () => {
  it("필수·숫자·범위·날짜", () => {
    const r = validateRow("SHEET_STOCK", { material: "CL8", widthMm: "3,660", heightMm: "2440mm", qty: "0", unitCost: "52,000원", receivedOn: "2026.11.3" });
    expect(r.value).toMatchObject({ widthMm: 3660, heightMm: 2440, qty: 0, unitCost: 52000, receivedOn: "2026-11-03" });
    expect(r.errors).toEqual(["수량(장): 1~5000 범위가 아닙니다 (0)"]);
    expect(validateRow("SHEET_STOCK", { material: "", widthMm: "abc", heightMm: "2440", qty: "1", unitCost: "1", receivedOn: "2026-02-30" }).errors).toEqual(["재질 코드: 비어 있습니다", "가로(mm): 숫자가 아닙니다 (abc)", "입고일: 날짜 형식이 아닙니다 (2026-02-30)"]);
  });
  it("0과 빈 값을 구분 · '-'는 빈 값", () => {
    const r = validateRow("CUSTOMERS", { name: "가", paymentTermsDays: "0", phone: "-" });
    expect(r.value.paymentTermsDays).toBe(0);
    expect(r.value.phone).toBeNull();
    expect(validateRow("CUSTOMERS", { name: "가" }).value.paymentTermsDays).toBeNull();
  });
  it("업종 낱말 → 코드 · 수식처럼 보이는 값 거부 · 국제 전화번호는 허용", () => {
    expect(validateRow("CUSTOMERS", { name: "가", segment: "창호 제조" }).value.segment).toBe("WINDOW");
    expect(validateRow("CUSTOMERS", { name: "가", segment: "기계" }).value.segment).toBe("ETC");
    expect(validateRow("CUSTOMERS", { name: "=HYPERLINK(\"x\")" }).errors[0]).toMatch(/수식/);
    expect(validateRow("CUSTOMERS", { name: "가", note: "+SUM(A1)" }).errors[0]).toMatch(/수식/);
    expect(validateRow("CUSTOMERS", { name: "가", phone: "+82-10-1234-5678" }).errors).toEqual([]);
  });
  it("날짜 표기 통일", () => {
    expect(normalizeDate("2026/1/5")).toBe("2026-01-05");
    expect(normalizeDate("20260105")).toBe("2026-01-05");
  });
});

describe("거래처 중복 판단", () => {
  const existing = [
    { id: "c1", name: "㈜한빛창호", bizNo: "123-45-67890", phone: "02-111-2222" },
    { id: "c2", name: "도담 종합건설", bizNo: "", phone: "010-9999-8888" },
  ];
  it("사업자번호가 같으면 차단(같은 회사) · 이름(㈜·공백 무시)·전화가 같으면 경고", () => {
    expect(customerDuplicates({ name: "다른이름", bizNo: "1234567890" }, existing)).toEqual([{ id: "c1", name: "㈜한빛창호", reason: "BIZ_NO", hard: true }]);
    expect(customerDuplicates({ name: "한빛창호 (주)" }, existing)[0]).toMatchObject({ id: "c1", reason: "NAME", hard: false });
    expect(customerDuplicates({ name: "도담종합건설" }, existing)[0]).toMatchObject({ id: "c2", reason: "NAME" });
    expect(customerDuplicates({ name: "새 업체", phone: "01099998888" }, existing)[0]).toMatchObject({ id: "c2", reason: "PHONE" });
    expect(customerDuplicates({ name: "새 업체", phone: "1234" }, existing)).toEqual([]);
  });
  it("자기 자신은 중복이 아니다 · 짧은 사업자번호는 비교하지 않는다", () => {
    expect(customerDuplicates({ id: "c1", name: "㈜한빛창호", bizNo: "1234567890" }, existing)).toEqual([]);
    expect(customerDuplicates({ name: "x", bizNo: "123" }, [{ id: "z", name: "y", bizNo: "123" }])).toEqual([]);
  });
  it("회사명 정규화", () => {
    expect(normalizeCompanyName("주식회사 한빛 창호")).toBe(normalizeCompanyName("(주)한빛창호"));
  });
});
