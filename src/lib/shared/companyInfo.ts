/**
 * 출력 문서(견적서·거래명세서)에 찍히는 회사 정보 — 대표가 설정에서 직접 입력한다.
 * 확인되지 않은 값은 지어내지 않는다: 비어 있으면 거래처 문서에서는 줄을 빼고, 내부 화면에서는 '미입력'으로 알려준다.
 */
export interface CompanyInfo {
  ceoName: string;
  address: string;
  phone: string;
  fax: string;
  email: string;
  bizType: string;
  bizItem: string;
  bankAccount: string;
}

export const COMPANY_INFO_FIELDS: { k: keyof CompanyInfo | "bizNo"; label: string; max: number; hint?: string; required?: boolean; inputMode?: "numeric" | "tel" | "email" }[] = [
  { k: "bizNo", label: "사업자등록번호", max: 20, required: true, inputMode: "numeric" },
  { k: "ceoName", label: "대표자명", max: 40, required: true },
  { k: "address", label: "사업장 주소", max: 160, required: true },
  { k: "phone", label: "대표 전화", max: 30, required: true, inputMode: "tel" },
  { k: "fax", label: "팩스", max: 30, inputMode: "tel" },
  { k: "email", label: "대표 이메일", max: 120, inputMode: "email" },
  { k: "bizType", label: "업태", max: 60 },
  { k: "bizItem", label: "종목", max: 60 },
  { k: "bankAccount", label: "입금 계좌", max: 100, hint: "예: ○○은행 000-000-000000 (예금주) — 견적서·거래명세서에 표시" },
];

const KEYS: (keyof CompanyInfo)[] = ["ceoName", "address", "phone", "fax", "email", "bizType", "bizItem", "bankAccount"];

/** 저장된 값에서 알려진 항목만 문자열로 (다른 값이 섞여 있어도 문서로 나가지 않게) */
export function pickCompanyInfo(raw: unknown): CompanyInfo {
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(KEYS.map((k) => [k, typeof o[k] === "string" ? (o[k] as string).trim() : ""])) as unknown as CompanyInfo;
}

/** 거래 문서에 꼭 필요한데 비어 있는 항목 이름 */
export function missingCompanyInfo(bizNo: string, info: CompanyInfo): string[] {
  return COMPANY_INFO_FIELDS.filter((f) => f.required && !(f.k === "bizNo" ? bizNo.trim() : info[f.k])).map((f) => f.label);
}
