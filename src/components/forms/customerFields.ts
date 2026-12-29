/** 거래처 등록·수정 입력 항목 (서버 customer.create/update 인자와 같은 이름) */
import { SEGMENT_LABEL } from "@/lib/client/labels";

export const CUSTOMER_FIELDS = [
  { k: "name", label: "거래처명", type: "text" as const },
  { k: "segment", label: "업종", type: "select" as const, options: Object.entries(SEGMENT_LABEL) },
  { k: "grade", label: "등급", type: "select" as const, options: [["A", "A"], ["B", "B"], ["C", "C"]] as [string, string][], initial: "B" },
  { k: "status", label: "상태", type: "select" as const, options: [["ACTIVE", "거래 중"], ["PROSPECT", "잠재"], ["INACTIVE", "중단"]] as [string, string][] },
  { k: "bizNo", label: "사업자등록번호", type: "text" as const, optional: true },
  { k: "phone", label: "전화", type: "text" as const, optional: true },
  { k: "email", label: "이메일", type: "email" as const, optional: true },
  { k: "region", label: "지역", type: "text" as const, optional: true },
  { k: "address", label: "주소", type: "text" as const, optional: true },
  { k: "paymentTermsDays", label: "결제 조건 (일)", type: "number" as const, initial: 30 },
  { k: "lateFeePct", label: "지체상금률 (하루 %)", type: "number" as const, step: "0.01", optional: true, hint: "계약서에 있을 때만. 예: 1/1000 → 0.1 · 없으면 0 · 모르면 비워두세요" },
  { k: "note", label: "메모 (내부)", type: "textarea" as const, optional: true },
];
