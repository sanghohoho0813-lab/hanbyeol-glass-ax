/**
 * 공장 제조조건(FactoryConfig) · 원가 설정(CostParams) — 데모 기본값
 *
 * ⚠️ 아래 숫자는 모두 **데모 설정값(가설)** 이다. 한별강화의 실제 설비 규격·승인 제조조건·원가표가 아니다.
 * 일반적으로 알려진 유리 가공 가이드(예: 구멍 지름 ≥ 두께, 구멍-모서리 거리 ≥ 두께×2)를 참고해 둔 출발값이며,
 * 운영 시 대표 승인으로 새 버전을 만들어 교체한다 (DB: factory_configs / cost_params, 버전 관리).
 * 실제 승인된 제조조건이 확인되기 전에는 이 규칙을 "생산 안전 보장"으로 표현하지 않는다.
 */
import type { EdgeType, Interlayer, Material, SheetSku } from "./types";

export type ConfigStatus = "HYPOTHESIS" | "CONFIRMED";

export interface SizeLimit {
  minShortMm: number;
  minLongMm: number;
  maxShortMm: number;
  maxLongMm: number;
}

export type StageId = "CUT" | "DRILL" | "EDGE" | "TEMPER" | "LAMINATE" | "INSPECT";

export interface FactoryConfig {
  version: number;
  status: ConfigStatus;
  cutting: {
    /** 조각 사이 절단 여유 */
    kerfMm: number;
    /** 원판 가장자리 다듬기 여유 (사방) */
    trimMm: number;
    /** 잔재 재사용 시 가장자리 여유 (사방) */
    remnantTrimMm: number;
    /** 가장자리 가공 종류별 재단 추가 치수 (완성 치수 + 이 값 = 재단 치수, 가로·세로 각각) */
    cutAllowanceMm: Record<EdgeType, number>;
    /** 재사용 가능 잔재 최소 기준 */
    remnantMinShortMm: number;
    remnantMinLongMm: number;
    remnantMinAreaM2: number;
  };
  sizeLimits: {
    TEMPER: SizeLimit;
    HS: SizeLimit;
    ANNEALED: SizeLimit;
    LAMINATED: SizeLimit;
    /** 긴 변 ÷ 짧은 변 */
    maxAspectRatio: number;
    warnAspectRatio: number;
    /** 이 면적(m²) 이상 + 두께가 thinMaxMm 이하이면 경고 */
    thinLargeAreaM2: number;
    thinMaxMm: number;
    /** 로·원판 한계 대비 이 비율 이상이면 대형판 경고 */
    nearLimitRatio: number;
  };
  thickness: {
    TEMPER: number[];
    HS: number[];
    ANNEALED: number[];
    LAMINATE_PLY: number[];
  };
  holes: {
    /** 구멍 지름 ≥ 두께 × factor */
    minDiameterFactor: number;
    /** 구멍 가장자리 ~ 판 모서리 ≥ 두께 × factor */
    minEdgeFactor: number;
    /** 구멍 가장자리 사이 ≥ 두께 × factor */
    minSpacingFactor: number;
    /** 구멍 중심 ~ 판 꼭짓점 거리 경고 기준 (두께 × factor) */
    warnCornerFactor: number;
    maxPerPiece: number;
  };
  furnace: {
    bedWidthMm: number;
    bedLengthMm: number;
    gapMm: number;
    /** 가열 시간 (초/두께mm) */
    heatSecPerMm: number;
    /** 적재·배출 등 1회당 고정 시간 (초) */
    loadOverheadSec: number;
    /** 배강도는 서냉으로 1회당 추가 (초) */
    hsExtraSec: number;
    hoursPerDay: number;
    /** 실제 가동 가능 비율 (점검·교체 손실 반영) */
    availability: number;
    /** 견적·일정용 계획 적재율 (한 번 가동에 베드 면적의 몇 %가 채워진다고 보고 계획하는가) */
    planningUtilization: number;
    /** 코팅판과 비코팅판을 같이 적재할 수 있는가 */
    mixCoated: boolean;
  };
  laminating: {
    maxLayers: number;
    autoclaveCycleHours: number;
    /** 1회 오토클레이브 적재 면적 (m²) */
    autoclaveAreaM2: number;
    cyclesPerDay: number;
  };
  /** 공정별 일 처리능력 (데모 설정값) */
  capacity: {
    CUT: { hoursPerDay: number; m2PerHour: number };
    DRILL: { hoursPerDay: number; opsPerHour: number };
    EDGE: { hoursPerDay: number; mPerHour: number };
    INSPECT: { hoursPerDay: number; m2PerHour: number };
  };
  /** 앞 공정이 끝난 날로부터 이 공정을 시작하기까지 근무일 (0 = 같은 날 이어서) */
  handoffDays: Record<StageId, number>;
  /** 검사·포장 완료 후 출하까지 근무일 */
  shipLagDays: number;
  /** 희망일이 없거나 맞출 수 없을 때, 가장 빠른 출하일에 더해 약속하는 여유 근무일 (회사 정책 · 기본 0) */
  promiseBufferDays: number;
  /** 원판 재고 부족 시 추가 입고까지 근무일 */
  purchaseLeadDays: number;
  /** 근무 요일 (0=일 … 6=토) */
  workdays: number[];
  holidays: string[];
}

export interface CostParams {
  version: number;
  source: "DEMO_DEFAULT" | "MANUAL" | "COST_TABLE" | "CALIBRATION";
  /** 원가 값의 바탕 — 보정·마진 정책만 바꾼 버전은 앞 버전의 바탕을 그대로 따른다 */
  baseSource?: "DEMO_DEFAULT" | "MANUAL" | "COST_TABLE" | null;
  /** 원판 m² 단가 덮어쓰기 (재질 id → 원/m²). 비어 있으면 원판 매입단가 ÷ 원판 면적 */
  sheetPricePerM2: Record<string, number>;
  cutPerPiece: number;
  edgePerM: Record<EdgeType, number>;
  holeEach: number;
  notchEach: number;
  cutoutEach: number;
  /** 강화로 1회 가동 원가 (전력·인건비 등) */
  furnaceLoadCost: number;
  /** 배강도 가동 원가 배수 */
  hsLoadFactor: number;
  interlayerPerM2: Record<Interlayer, number>;
  layupPerM2: number;
  autoclaveCycleCost: number;
  inspectPackPerM2: number;
  packagingPerOrder: number;
  deliveryBase: number;
  deliveryPerKg: number;
  /** 직접원가 대비 간접비율 */
  overheadRate: number;
  /** 파손·재작업 예상 손실률 (직접원가 대비) */
  breakageRate: number;
  /** 원판 원가 보정률 (실적 보정으로 정해짐 — 배치 계획 대비 실제 원판 소비 차이) */
  materialContingencyRate: number;
  /** 재사용 잔재 원가 환입률 (잔재 원판가치 × 비율) — 잔재가 실제 재사용될지 불확실하므로 보수적으로 */
  remnantCreditRate: number;
  targetMarginRate: number;
  floorMarginRate: number;
  /** 견적가 반올림 단위 (원) */
  priceRounding: number;
  vatRate: number;
}

const thicknesses = [5, 6, 8, 10, 12];

export const DEMO_MATERIALS: Material[] = [
  ...thicknesses.map((t) => ({ id: `CL${t}`, code: `CL${t}`, name: `투명 ${t}mm`, base: "CLEAR" as const, thicknessMm: t, coated: false })),
  ...[8, 10, 12].map((t) => ({ id: `LI${t}`, code: `LI${t}`, name: `저철분 ${t}mm`, base: "LOW_IRON" as const, thicknessMm: t, coated: false })),
  ...[6, 8].map((t) => ({ id: `LE${t}`, code: `LE${t}`, name: `로이 ${t}mm`, base: "LOW_E" as const, thicknessMm: t, coated: true })),
  { id: "BR6", code: "BR6", name: "브론즈 6mm", base: "BRONZE", thicknessMm: 6, coated: false },
  { id: "GR8", code: "GR8", name: "그레이 8mm", base: "GRAY", thicknessMm: 8, coated: false },
];

/** 재질별 m² 기준가 (데모) → 원판 매입단가 계산용 */
const BASE_PER_MM_M2: Record<string, number> = { CLEAR: 1700, LOW_IRON: 2700, LOW_E: 3100, BRONZE: 2100, GRAY: 2100 };

function sku(materialId: string, w: number, h: number): SheetSku {
  const m = DEMO_MATERIALS.find((x) => x.id === materialId)!;
  const perM2 = BASE_PER_MM_M2[m.base] * m.thicknessMm;
  return { id: `${materialId}-${w}x${h}`, materialId, widthMm: w, heightMm: h, unitCost: Math.round((perM2 * w * h) / 1_000_000 / 100) * 100 };
}

export const DEMO_SHEET_SKUS: SheetSku[] = [
  ...DEMO_MATERIALS.map((m) => sku(m.id, 3660, 2440)),
  ...["CL5", "CL6", "CL8", "CL10"].map((id) => sku(id, 3300, 2140)),
];

export const DEMO_FACTORY_CONFIG: FactoryConfig = {
  version: 1,
  status: "HYPOTHESIS",
  cutting: {
    kerfMm: 4,
    trimMm: 10,
    remnantTrimMm: 5,
    cutAllowanceMm: { SEAMED: 0, FLAT_POLISH: 2, PENCIL_POLISH: 2 },
    remnantMinShortMm: 300,
    remnantMinLongMm: 500,
    remnantMinAreaM2: 0.2,
  },
  sizeLimits: {
    TEMPER: { minShortMm: 100, minLongMm: 200, maxShortMm: 2440, maxLongMm: 3660 },
    HS: { minShortMm: 150, minLongMm: 300, maxShortMm: 2440, maxLongMm: 3660 },
    ANNEALED: { minShortMm: 50, minLongMm: 50, maxShortMm: 2440, maxLongMm: 3660 },
    LAMINATED: { minShortMm: 150, minLongMm: 300, maxShortMm: 2400, maxLongMm: 3600 },
    maxAspectRatio: 10,
    warnAspectRatio: 6,
    thinLargeAreaM2: 3.0,
    thinMaxMm: 5,
    nearLimitRatio: 0.92,
  },
  thickness: {
    TEMPER: [5, 6, 8, 10, 12],
    HS: [6, 8, 10],
    ANNEALED: [5, 6, 8, 10, 12],
    LAMINATE_PLY: [5, 6, 8, 10],
  },
  holes: { minDiameterFactor: 1.0, minEdgeFactor: 2.0, minSpacingFactor: 2.0, warnCornerFactor: 6.5, maxPerPiece: 8 },
  furnace: {
    bedWidthMm: 2440,
    bedLengthMm: 4200,
    gapMm: 50,
    heatSecPerMm: 40,
    loadOverheadSec: 120,
    hsExtraSec: 90,
    hoursPerDay: 16,
    availability: 0.75,
    planningUtilization: 0.55,
    mixCoated: false,
  },
  laminating: { maxLayers: 3, autoclaveCycleHours: 4, autoclaveAreaM2: 28, cyclesPerDay: 2 },
  capacity: {
    CUT: { hoursPerDay: 16, m2PerHour: 22 },
    DRILL: { hoursPerDay: 8, opsPerHour: 40 },
    EDGE: { hoursPerDay: 16, mPerHour: 60 },
    INSPECT: { hoursPerDay: 16, m2PerHour: 30 },
  },
  handoffDays: { CUT: 0, DRILL: 0, EDGE: 0, TEMPER: 1, LAMINATE: 1, INSPECT: 0 },
  shipLagDays: 1,
  promiseBufferDays: 0,
  purchaseLeadDays: 3,
  workdays: [1, 2, 3, 4, 5],
  holidays: ["2026-12-25", "2027-01-01", "2027-02-16", "2027-02-17", "2027-02-18", "2027-03-01"],
};

export const DEMO_COST_PARAMS: CostParams = {
  version: 1,
  source: "DEMO_DEFAULT",
  sheetPricePerM2: {},
  cutPerPiece: 400,
  edgePerM: { SEAMED: 800, FLAT_POLISH: 2200, PENCIL_POLISH: 2600 },
  holeEach: 1500,
  notchEach: 3000,
  cutoutEach: 6000,
  furnaceLoadCost: 38000,
  hsLoadFactor: 1.25,
  interlayerPerM2: { PVB_076: 9000, PVB_152: 16000, SGP_152: 42000 },
  layupPerM2: 3500,
  autoclaveCycleCost: 120000,
  inspectPackPerM2: 900,
  packagingPerOrder: 15000,
  deliveryBase: 60000,
  deliveryPerKg: 25,
  overheadRate: 0.12,
  breakageRate: 0.02,
  materialContingencyRate: 0,
  remnantCreditRate: 0.5,
  targetMarginRate: 0.18,
  floorMarginRate: 0.08,
  priceRounding: 1000,
  vatRate: 0.1,
};

type CostSourceInfo = Pick<CostParams, "source" | "baseSource">;
const baseOf = (c: CostSourceInfo) => c.baseSource ?? (c.source === "CALIBRATION" ? "DEMO_DEFAULT" : c.source);

/** 실제 원가표로 확인한 설정인가 — 데모 기본값·수기 수정·그 위에 얹은 정산 보정은 아직 '확인 전' */
export const costConfirmed = (c: CostSourceInfo | null | undefined) => !!c && baseOf(c) === "COST_TABLE";

const BASE_LABEL = { DEMO_DEFAULT: "데모 기본값", MANUAL: "수기 수정 · 원가표 확인 전", COST_TABLE: "실제 원가표 확인" } as const;
export const costSourceLabel = (c: CostSourceInfo) => (c.source === "CALIBRATION" ? `정산 보정 · 바탕은 ${BASE_LABEL[baseOf(c)]}` : BASE_LABEL[baseOf(c)]);

/** 회사가 정하는 값 (원가 사실이 아님) — 이것만 바꾸면 원가표 확인 상태를 유지한다 */
export const COST_POLICY_KEYS = new Set(["targetMarginRate", "floorMarginRate", "priceRounding", "vatRate"]);

/** 원가 보정 대상 이름 (화면·코치 제목에 내부 키 대신) */
export const CALIBRATION_FACTOR_LABEL: Record<string, string> = { materialContingencyRate: "원판 예비율", breakageRate: "파손 예비율" };

export const PRODUCT_LABEL: Record<string, string> = {
  TEMPERED: "강화유리",
  HEAT_STRENGTHENED: "배강도유리",
  LAMINATED: "접합유리",
};
export const PROCESS_LABEL: Record<string, string> = { TEMPER: "강화", HS: "배강도", ANNEALED: "일반(비열처리)" };
export const EDGE_LABEL: Record<string, string> = { SEAMED: "면취(심 가공)", FLAT_POLISH: "평연마", PENCIL_POLISH: "둥근연마" };
export const INTERLAYER_LABEL: Record<string, string> = { PVB_076: "PVB 0.76mm", PVB_152: "PVB 1.52mm", SGP_152: "SGP 1.52mm" };

/** 재질 사전 */
export function materialMap(materials: Material[]): Map<string, Material> {
  return new Map(materials.map((m) => [m.id, m]));
}

/** 유리 무게 (kg) = 면적 × 두께(mm) × 2.5 */
export const GLASS_KG_PER_M2_MM = 2.5;
