/**
 * 운영 자료 이관 (CSV) — 화면·서버 공통 순수 함수
 *
 * 흐름: 파일 읽기(UTF-8 / EUC-KR) → CSV 해석 → 열 매핑(머리글 자동 추정, 사람이 수정) → 행 검증 → 서버 미리보기(중복·참조 확인)
 *       → 저장(오류가 1건이라도 있으면 전체 저장 안 함) → 필요하면 묶음 단위 되돌리기
 * 서버는 미리보기 결과를 믿지 않고 저장할 때 같은 검사를 다시 한다.
 */

export type ImportKind = "CUSTOMERS" | "SHEET_STOCK" | "REMNANTS";

export interface ImportField {
  key: string;
  label: string;
  required?: boolean;
  type: "text" | "int" | "date" | "segment";
  min?: number;
  max?: number;
  maxLen?: number;
  /** 머리글 자동 추정용 이름들 (공백·대소문자 무시) */
  synonyms: string[];
  hint?: string;
}

export const MAX_IMPORT_ROWS = 1000;

export const IMPORT_KINDS: Record<ImportKind, { label: string; desc: string; roles: ("ceo" | "office" | "production")[]; fields: ImportField[] }> = {
  CUSTOMERS: {
    label: "거래처",
    desc: "기존 거래처 목록 (엑셀·회계 프로그램에서 CSV로 저장)",
    roles: ["ceo", "office"],
    fields: [
      { key: "name", label: "거래처명", required: true, type: "text", maxLen: 80, synonyms: ["거래처명", "거래처", "상호", "회사명", "업체명", "name", "company"] },
      { key: "bizNo", label: "사업자번호", type: "text", maxLen: 20, synonyms: ["사업자번호", "사업자등록번호", "사업자", "bizno", "brn"] },
      { key: "phone", label: "대표 전화", type: "text", maxLen: 30, synonyms: ["전화", "전화번호", "대표전화", "연락처", "phone", "tel"] },
      { key: "email", label: "이메일", type: "text", maxLen: 120, synonyms: ["이메일", "메일", "email", "e-mail"] },
      { key: "address", label: "주소", type: "text", maxLen: 200, synonyms: ["주소", "사업장주소", "address"] },
      { key: "region", label: "지역", type: "text", maxLen: 40, synonyms: ["지역", "시도", "region"] },
      { key: "segment", label: "업종", type: "segment", synonyms: ["업종", "구분", "업태", "segment", "type"], hint: "창호·건설·인테리어·시공·유통·기타 (모르면 기타)" },
      { key: "paymentTermsDays", label: "결제 조건(일)", type: "int", min: 0, max: 180, synonyms: ["결제조건", "결제일", "결제기간", "외상기간", "terms"] },
      { key: "contactName", label: "담당자 이름", type: "text", maxLen: 40, synonyms: ["담당자", "담당자명", "담당", "contact"] },
      { key: "contactPhone", label: "담당자 연락처", type: "text", maxLen: 30, synonyms: ["담당자연락처", "담당자전화", "휴대폰", "핸드폰", "mobile"] },
      { key: "note", label: "메모", type: "text", maxLen: 1000, synonyms: ["메모", "비고", "note", "memo"] },
    ],
  },
  SHEET_STOCK: {
    label: "원판 재고",
    desc: "현재 보유 원판 (재질·규격·수량 · 장당 단가는 대표만)",
    roles: ["ceo", "office"],
    fields: [
      { key: "material", label: "재질 코드", required: true, type: "text", maxLen: 20, synonyms: ["재질", "재질코드", "품목", "원판", "material"], hint: "예: CL8 (설정 → 재질 목록의 코드)" },
      { key: "widthMm", label: "가로(mm)", required: true, type: "int", min: 300, max: 6000, synonyms: ["가로", "폭", "width", "w"] },
      { key: "heightMm", label: "세로(mm)", required: true, type: "int", min: 300, max: 4000, synonyms: ["세로", "높이", "길이", "height", "h"] },
      { key: "qty", label: "수량(장)", required: true, type: "int", min: 1, max: 5000, synonyms: ["수량", "재고", "재고수량", "장수", "qty", "quantity"] },
      { key: "unitCost", label: "장당 단가(원)", type: "int", min: 0, max: 10_000_000, synonyms: ["단가", "장당단가", "매입단가", "unitcost", "cost"], hint: "대표 계정만 반영 · 비우거나 사무실 계정이면 원판 규격의 기준 단가" },
      { key: "lotNo", label: "LOT 번호", type: "text", maxLen: 60, synonyms: ["lot", "lot번호", "로트", "로트번호", "lotno"], hint: "비우면 자동 번호" },
      { key: "receivedOn", label: "입고일", type: "date", synonyms: ["입고일", "입고일자", "날짜", "date"], hint: "YYYY-MM-DD · 비우면 오늘" },
      { key: "supplier", label: "공급사", type: "text", maxLen: 80, synonyms: ["공급사", "매입처", "거래처", "supplier"] },
    ],
  },
  REMNANTS: {
    label: "잔재",
    desc: "재사용 가능한 잔재 (재질·크기·보관 위치)",
    roles: ["ceo", "office"],
    fields: [
      { key: "material", label: "재질 코드", required: true, type: "text", maxLen: 20, synonyms: ["재질", "재질코드", "material"] },
      { key: "widthMm", label: "가로(mm)", required: true, type: "int", min: 50, max: 4000, synonyms: ["가로", "폭", "width", "w"] },
      { key: "heightMm", label: "세로(mm)", required: true, type: "int", min: 50, max: 4000, synonyms: ["세로", "높이", "길이", "height", "h"] },
      { key: "location", label: "보관 위치", type: "text", maxLen: 60, synonyms: ["위치", "보관위치", "랙", "location"] },
    ],
  },
};

const SEGMENT_WORDS: [string, RegExp][] = [
  ["WINDOW", /창호|샤시|새시|window/i],
  ["CONSTRUCTION", /건설|건축|시행|construction/i],
  ["INTERIOR", /인테리어|interior/i],
  ["INSTALLER", /시공|설치|installer/i],
  ["DISTRIBUTOR", /유통|도매|대리점|distributor/i],
];

/** RFC 4180 CSV (따옴표·쉼표·줄바꿈 포함 칸) — 빈 줄 제외 */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === "") q = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.trim() !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== "")) rows.push(row);
  return rows;
}

const norm = (h: string) => h.toLowerCase().replace(/[\s_\-()（）[\]·.:/]/g, "");

/** 머리글 → 필드 매핑 추정 (같은 열을 두 필드에 쓰지 않음) */
export function guessMapping(headers: string[], kind: ImportKind): Record<string, number | null> {
  const used = new Set<number>();
  const out: Record<string, number | null> = {};
  for (const f of IMPORT_KINDS[kind].fields) {
    const syn = f.synonyms.map(norm);
    let hit: number | null = null;
    // 완전 일치 우선, 그다음 포함
    headers.forEach((h, i) => {
      if (hit === null && !used.has(i) && syn.includes(norm(h))) hit = i;
    });
    if (hit === null)
      headers.forEach((h, i) => {
        const n = norm(h);
        if (hit === null && !used.has(i) && n && syn.some((x) => x.length >= 2 && n.includes(x))) hit = i;
      });
    if (hit !== null) used.add(hit);
    out[f.key] = hit;
  }
  return out;
}

/** 매핑을 적용해 행 객체로 (값은 문자열 그대로 — 검증은 validateRow) */
export function applyMapping(rows: string[][], mapping: Record<string, number | null>): Record<string, string>[] {
  return rows.map((r) => {
    const o: Record<string, string> = {};
    for (const [k, idx] of Object.entries(mapping)) if (idx !== null && idx !== undefined) o[k] = (r[idx] ?? "").trim();
    return o;
  });
}

export function digits(s: string | null | undefined): string {
  return (s ?? "").replace(/\D/g, "");
}

/** 회사명 비교용: ㈜·(주)·주식회사·공백·괄호 제거, 소문자 */
export function normalizeCompanyName(s: string | null | undefined): string {
  return (s ?? "")
    .replace(/㈜|\(주\)|（주）|주식회사|\(유\)|유한회사|\(합\)|합자회사/g, "")
    .replace(/[\s()（）[\].,·\-_'"]/g, "")
    .toLowerCase();
}

export interface CustomerLike {
  id?: string;
  name: string;
  bizNo?: string;
  phone?: string;
}

export interface DuplicateHit {
  id: string;
  name: string;
  reason: "BIZ_NO" | "NAME" | "PHONE";
  /** 같은 사업자번호는 같은 회사로 보고 차단, 이름·전화는 경고 */
  hard: boolean;
}

/** 거래처 중복 후보 (사업자번호 > 이름 > 전화) */
export function customerDuplicates(c: CustomerLike, existing: (CustomerLike & { id: string })[]): DuplicateHit[] {
  const out: DuplicateHit[] = [];
  const b = digits(c.bizNo);
  const n = normalizeCompanyName(c.name);
  const p = digits(c.phone);
  for (const e of existing) {
    if (c.id && e.id === c.id) continue;
    if (b.length >= 10 && digits(e.bizNo) === b) out.push({ id: e.id, name: e.name, reason: "BIZ_NO", hard: true });
    else if (n && normalizeCompanyName(e.name) === n) out.push({ id: e.id, name: e.name, reason: "NAME", hard: false });
    else if (p.length >= 9 && digits(e.phone) === p) out.push({ id: e.id, name: e.name, reason: "PHONE", hard: false });
  }
  return out;
}

export const DUP_REASON_LABEL: Record<DuplicateHit["reason"], string> = { BIZ_NO: "같은 사업자번호", NAME: "같은 거래처명", PHONE: "같은 전화번호" };

function isDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** 날짜 표기 통일: 2026.11.3 · 2026/11/03 · 20261103 → 2026-11-03 */
export function normalizeDate(s: string): string {
  const t = s.trim();
  let m = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return t;
}

export interface RowCheck {
  value: Record<string, string | number | null>;
  errors: string[];
}

/** 형식 검증 (참조·중복은 서버가 DB와 대조) — 0과 빈 값을 구분한다 */
export function validateRow(kind: ImportKind, raw: Record<string, string>): RowCheck {
  const errors: string[] = [];
  const value: Record<string, string | number | null> = {};
  for (const f of IMPORT_KINDS[kind].fields) {
    const t = (raw[f.key] ?? "").trim();
    // 엑셀에서 흔히 쓰는 빈칸 표시('-')는 빈 값
    const s = t === "-" || t === "—" ? "" : t;
    if (!s) {
      if (f.required) errors.push(`${f.label}: 비어 있습니다`);
      value[f.key] = null;
      continue;
    }
    if (f.type === "int") {
      // 천 단위 쉼표·공백·뒤에 붙은 단위(원·장·mm·일·개)는 허용
      const cleaned = s.replace(/[,\s]/g, "").replace(/(원|장|mm|일|개)$/i, "");
      if (!/^-?\d+$/.test(cleaned)) {
        errors.push(`${f.label}: 숫자가 아닙니다 (${s.slice(0, 20)})`);
        value[f.key] = null;
        continue;
      }
      const n = Number(cleaned);
      if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) errors.push(`${f.label}: ${f.min}~${f.max} 범위가 아닙니다 (${n})`);
      value[f.key] = n;
    } else if (f.type === "date") {
      const d = normalizeDate(s);
      if (!isDate(d)) errors.push(`${f.label}: 날짜 형식이 아닙니다 (${s.slice(0, 20)})`);
      value[f.key] = d;
    } else if (f.type === "segment") {
      value[f.key] = /^(WINDOW|CONSTRUCTION|INTERIOR|INSTALLER|DISTRIBUTOR|ETC)$/.test(s) ? s : (SEGMENT_WORDS.find(([, re]) => re.test(s))?.[0] ?? "ETC");
    } else {
      if (f.maxLen && s.length > f.maxLen) errors.push(`${f.label}: ${f.maxLen}자를 넘습니다`);
      // 수식 주입 방지: 엑셀 수식처럼 시작하는 값은 그대로 저장하지 않는다
      if (/^[=@]/.test(s) || /^[+-][^\d\s-]/.test(s)) errors.push(`${f.label}: 수식처럼 보이는 값은 저장할 수 없습니다`);
      value[f.key] = s;
    }
  }
  return { value, errors };
}
