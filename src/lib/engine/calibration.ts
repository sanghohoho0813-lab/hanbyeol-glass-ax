/**
 * 원가 기준 보정 — 예상(견적) ↔ 실제(정산) 비교 (통계 집계 · 학습형 아님)
 *
 * 보정률은 "보정하지 않은 예상"과 비교해 구한다: 견적에 이미 보정률이 들어 있으면 그만큼 되돌린 뒤 비교한다.
 * (되돌리지 않으면 보정을 적용한 다음부터 비율이 1에 가까워져 '보정 0'을 제안하고, 적용할 때마다 옛 오차로 돌아간다)
 */

/** 이 기록이 빠진 정산은 비교 표본에서 뺀다 (0원 원판이 비율을 끌어내리지 않게) */
export const UNUSABLE_CLOSEOUT = ["재단 계획", "잔재 원가", "단가 확인 전"];
export const usableCloseout = (missing: string[] | undefined) => !missing?.some((m) => UNUSABLE_CLOSEOUT.some((u) => m.includes(u)));

export interface MaterialSample {
  estMaterial: number;
  actualMaterial: number;
  /** 그 견적을 계산할 때 쓴 원가 설정의 원판 보정률 */
  appliedRate: number;
}

/** 실제 원판 ÷ 보정 전 예상 원판 */
export const materialRatio = (s: MaterialSample) => s.actualMaterial / (s.estMaterial / (1 + s.appliedRate));

export function stats(xs: number[]) {
  const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, xs.length - 1));
  return { mean, sd };
}

export interface VersionAccuracy {
  version: number;
  source: string;
  /** 정산된 주문 수 (비교할 수 있는 기록만) */
  n: number;
  /** 평균 (실제 − 예상) ÷ 예상 — 한쪽으로 치우친 정도 */
  bias: number;
  /** 평균 |실제 − 예상| ÷ 예상 — 빗나간 크기 */
  abs: number;
}

export type CalibrationEffect =
  | { state: "NONE" }
  | { state: "WAITING"; version: number }
  /** 그 사이 원가표·수기 수정도 있었다 — 어느 쪽 덕분인지 가를 수 없다 */
  | { state: "MIXED"; before: VersionAccuracy; after: VersionAccuracy; version: number }
  | { state: "SHORT" | "DEMO" | "BETTER" | "WORSE" | "SAME"; before: VersionAccuracy; after: VersionAccuracy; minN: number };

/**
 * 보정 전후 비교: 마지막 보정 버전 뒤에 견적·정산된 주문과, 그 전 버전의 정산을 견준다.
 * 운영(LIVE) 기록이고 양쪽 표본이 모두 최소 수를 넘을 때만 나아졌다/나빠졌다고 말한다.
 * 비교하는 두 버전 사이에 보정 말고 원가 값이 바뀐 적이 있으면(원가표 교체·수기 수정) 보정 효과라고 하지 않는다.
 * costKey = 마진·반올림 같은 정책값을 뺀 원가 값의 지문. 없으면 보정이 아닌 버전은 모두 원가가 바뀐 것으로 본다.
 */
export function calibrationEffect(versions: { version: number; source: string; costKey?: string }[], acc: VersionAccuracy[], minN: number, live: boolean): CalibrationEffect {
  const lastCal = Math.max(0, ...versions.filter((v) => v.source === "CALIBRATION").map((v) => v.version));
  if (!lastCal) return { state: "NONE" };
  const withData = acc.filter((a) => a.n > 0).sort((a, b) => a.version - b.version);
  const after = withData.filter((a) => a.version >= lastCal).at(-1);
  if (!after) return { state: "WAITING", version: lastCal };
  // 연달아 적용한 보정(원판 → 파손)은 한 번의 보정으로 본다: 보정 버전이 이어지기 시작한 곳의 바로 앞과 비교
  let start = lastCal;
  while (versions.find((v) => v.version === start - 1)?.source === "CALIBRATION" && !withData.some((a) => a.version === start - 1)) start--;
  const before = withData.filter((a) => a.version < start).at(-1);
  if (!before) return { state: "WAITING", version: lastCal };
  const by = new Map(versions.map((v) => [v.version, v]));
  const mixed = versions.find((v) => v.version > before.version && v.version <= after.version && v.source !== "CALIBRATION" && (v.costKey === undefined || v.costKey !== by.get(v.version - 1)?.costKey));
  if (mixed) return { state: "MIXED", before, after, version: mixed.version };
  const short = before.n < minN || after.n < minN;
  const d = after.abs - before.abs;
  return { state: !live ? "DEMO" : short ? "SHORT" : Math.abs(d) < 0.005 ? "SAME" : d < 0 ? "BETTER" : "WORSE", before, after, minN };
}

/** 정산 항목 (화면 순서) — 원판은 잔재 공제를 합쳐서 본다 */
export const COST_PARTS = [
  { key: "material", label: "원판 (잔재 공제 포함)" },
  { key: "processing", label: "재단·연마·구멍·포장" },
  { key: "furnace", label: "강화로" },
  { key: "lamination", label: "접합" },
  { key: "rework", label: "파손·재작업" },
  { key: "delivery", label: "운송" },
  { key: "overhead", label: "간접비" },
] as const;
export type CostPartKey = (typeof COST_PARTS)[number]["key"];
