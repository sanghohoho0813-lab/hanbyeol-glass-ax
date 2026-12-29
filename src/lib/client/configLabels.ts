/** 설정 화면의 항목 이름 — 새 설정값을 넣고 이름을 빠뜨리면 tests/unit/configLabels.test.ts 가 막는다 (화면에 영문 코드 노출 방지) */
import { EDGE_LABEL, STAGE_LABEL } from "./labels";

const LABEL: Record<string, string> = {
  kerfMm: "칼날 두께 (mm)",
  trimMm: "원판 가장자리 다듬기 (mm)",
  remnantTrimMm: "잔재 가장자리 여유 (mm)",
  remnantMinShortMm: "잔재 최소 짧은 변 (mm)",
  remnantMinLongMm: "잔재 최소 긴 변 (mm)",
  remnantMinAreaM2: "잔재 최소 면적 (㎡)",
  maxAspectRatio: "최대 가로세로 비",
  warnAspectRatio: "주의 가로세로 비",
  thinLargeAreaM2: "얇은 대형판 경고 면적 (㎡)",
  thinMaxMm: "얇은 판 기준 두께 (mm)",
  nearLimitRatio: "한계 근접 경고 비율",
  minDiameterFactor: "구멍 지름 ≥ 두께 ×",
  minEdgeFactor: "구멍~모서리 ≥ 두께 ×",
  minSpacingFactor: "구멍 사이 ≥ 두께 ×",
  warnCornerFactor: "꼭짓점 근접 경고 (두께 ×)",
  maxPerPiece: "판당 최대 구멍 수",
  bedWidthMm: "강화로 바닥 폭 (mm)",
  bedLengthMm: "강화로 바닥 길이 (mm)",
  gapMm: "적재 간격 (mm)",
  heatSecPerMm: "가열 시간 (초/두께mm)",
  loadOverheadSec: "1회 적재·배출 시간 (초)",
  hsExtraSec: "배강도 추가 서냉 (초)",
  hoursPerDay: "하루 가동 시간",
  availability: "가동률 (0~1)",
  planningUtilization: "계획 적재율 (0~1)",
  maxLayers: "최대 접합 장수",
  autoclaveCycleHours: "오토클레이브 1회 (시간)",
  autoclaveAreaM2: "오토클레이브 1회 면적 (㎡)",
  cyclesPerDay: "하루 오토클레이브 횟수",
  m2PerHour: "시간당 ㎡",
  opsPerHour: "시간당 작업 수",
  mPerHour: "시간당 m",
  shipLagDays: "검사 후 출하까지 (근무일)",
  purchaseLeadDays: "원판 추가 입고 (근무일)",
  promiseBufferDays: "약속 여유 (근무일)",
  minShortMm: "최소 짧은 변",
  minLongMm: "최소 긴 변",
  maxShortMm: "최대 짧은 변",
  maxLongMm: "최대 긴 변",
};
export const FACTORY_GROUP: Record<string, string> = { cutting: "재단", sizeLimits: "크기 한계", "sizeLimits.TEMPER": "강화 크기", "sizeLimits.HS": "배강도 크기", "sizeLimits.ANNEALED": "일반 크기", "sizeLimits.LAMINATED": "접합 크기", holes: "타공", furnace: "강화로", laminating: "접합", "capacity.CUT": "재단 능력", "capacity.DRILL": "타공 능력", "capacity.EDGE": "연마 능력", "capacity.INSPECT": "검사 능력", handoffDays: "공정 간 대기 (근무일)", schedule: "출하 약속", "cutting.cutAllowanceMm": "연마 여유 (mm)" };
export const COST_LABEL: Record<string, string> = {
  cutPerPiece: "재단 (조각당 원)",
  holeEach: "타공 (개당)",
  notchEach: "따내기 (개당)",
  cutoutEach: "도려내기 (개당)",
  furnaceLoadCost: "강화로 1회 가동비",
  hsLoadFactor: "배강도 가동비 배율",
  layupPerM2: "접합 적층 (㎡당)",
  autoclaveCycleCost: "오토클레이브 1회",
  inspectPackPerM2: "검사·포장 (㎡당)",
  packagingPerOrder: "주문당 포장",
  deliveryBase: "운송 기본",
  deliveryPerKg: "운송 (kg당)",
  overheadRate: "간접비율 (%)",
  breakageRate: "파손 예비율 (%)",
  materialContingencyRate: "원판 예비율 (%)",
  remnantCreditRate: "잔재 환입률 (%)",
  targetMarginRate: "목표 마진 (%)",
  floorMarginRate: "최소 마진 (%)",
  priceRounding: "가격 반올림 단위",
  vatRate: "부가세율 (%)",
};

/** "묶음.하위.항목" 키의 화면 이름 (공정 코드는 공정 이름으로) */
export function factoryLabel(key: string): string {
  const k = key.split(".").pop()!;
  return LABEL[k] ?? STAGE_LABEL[k] ?? (EDGE_LABEL as Record<string, string>)[k] ?? k;
}

/** 설정 객체에서 숫자 항목만 평평하게 (묶음.항목 / 묶음.하위.항목) */
export function flatNums(obj: Record<string, unknown>, prefix = ""): [string, number][] {
  const out: [string, number][] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "number") out.push([prefix + k, v]);
    else if (v && typeof v === "object" && !Array.isArray(v)) out.push(...flatNums(v as Record<string, unknown>, `${prefix}${k}.`));
  }
  return out;
}
