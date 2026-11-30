/**
 * HANBYEOL GLASS AX — 계산 엔진 공통 타입
 * 엔진은 순수 함수다 (DB·브라우저·시간 의존 없음). 같은 입력 → 같은 출력 (견적 스냅샷 재현성).
 * 길이 단위 mm(정수), 면적 m², 금액 원(KRW, 정수).
 */

export const ENGINE_VERSION = "HB-ENGINE 1.0.0";

export type ProductKind = "TEMPERED" | "HEAT_STRENGTHENED" | "LAMINATED";
/** 판(ply) 한 장의 열처리 공정 */
export type Process = "TEMPER" | "HS" | "ANNEALED";
export type EdgeType = "SEAMED" | "FLAT_POLISH" | "PENCIL_POLISH";
export type Interlayer = "PVB_076" | "PVB_152" | "SGP_152";
export type MaterialBase = "CLEAR" | "LOW_IRON" | "BRONZE" | "GRAY" | "LOW_E";

export interface Material {
  id: string;
  code: string;
  name: string;
  base: MaterialBase;
  thicknessMm: number;
  coated: boolean;
}

export interface SheetSku {
  id: string;
  materialId: string;
  widthMm: number;
  heightMm: number;
  /** 원판 1장 매입 단가 (원) */
  unitCost: number;
  /** 단가 확인 상태: 실제 매입 단가로 확인(CONFIRMED) / 데모·추정값(HYPOTHESIS) */
  priceStatus?: "HYPOTHESIS" | "CONFIRMED";
}

/** 재고에 있는 재사용 잔재 1장 */
export interface RemnantStock {
  id: string;
  materialId: string;
  widthMm: number;
  heightMm: number;
}

export interface Hole {
  diameterMm: number;
  /** 판 왼쪽 위 기준 구멍 중심 좌표 */
  xMm: number;
  yMm: number;
}

export interface Ply {
  materialId: string;
  process: Process;
}

/** 견적 요청 한 줄 (같은 사양 × 수량) */
export interface LineSpec {
  key: string;
  label?: string;
  kind: ProductKind;
  /** 단판(강화·배강도)은 1장, 접합은 2장 이상 */
  plies: Ply[];
  interlayer?: Interlayer;
  widthMm: number;
  heightMm: number;
  qty: number;
  edge: EdgeType;
  holes: Hole[];
  notches: number;
  cutouts: number;
  /** 결 방향·패턴이 없어 90° 회전 배치를 허용하는가 */
  rotationAllowed: boolean;
}

export type Severity = "BLOCK" | "WARN";

export interface Violation {
  code: string;
  severity: Severity;
  lineKey: string;
  message: string;
  /** 근거: 어떤 규칙의 어떤 한계와 비교했는가 */
  rule: string;
  value?: number | string;
  limit?: number | string;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 엔진이 보여주는 계산 단계 (견적 스냅샷에 그대로 저장) */
export interface CalcStep {
  group: string;
  label: string;
  formula: string;
  value: number;
  unit: string;
  lineKey?: string;
}

export function sum(xs: number[]): number {
  let s = 0;
  for (const x of xs) s += x;
  return s;
}

export function round(n: number, digits = 0): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function areaM2(wMm: number, hMm: number): number {
  return (wMm * hMm) / 1_000_000;
}

/** 결정적 의사난수 (시드 고정 → 같은 입력이면 같은 배치) */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 문자열 → 32bit 해시 (FNV-1a) */
export function hash32(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
