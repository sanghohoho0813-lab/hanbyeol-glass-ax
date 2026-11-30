/**
 * 원가 정보를 뺀 '영업용' 계산 결과 (서버가 만들어 영업·생산 역할에 보낸다 — 순수 함수)
 *
 * 남기는 것: 제조가능성 판정·근거, 추천가·하한가(판매가 기준선), 마진 '등급', 원판 배치 형상·장수·활용률, 강화로·일정·대안(판매가·출하일)
 * 빼는 것: 예상 원가·원가 구성·마진율·원판/잔재 단가·신규 원판 원가·절감 원가·원가 계산 단계·마진 기준(%)
 *
 * 하한가는 '이 아래는 대표 승인' 기준이므로 영업에 필요하다. 마진 기준(%)을 함께 주면 원가를 역산할 수 있으므로 주지 않는다.
 */
import type { NestMetrics, NestResult, UsedStock } from "./nesting";
import type { QuoteResult } from "./quoteEngine";

export type MarginGrade = "GOAL" | "ABOVE_FLOOR" | "BELOW_FLOOR";

export const MARGIN_GRADE_LABEL: Record<MarginGrade, string> = { GOAL: "목표 충족", ABOVE_FLOOR: "목표 미만 · 하한 이상", BELOW_FLOOR: "하한 미만 (대표 승인 필요)" };

/** 판매가의 마진 등급 — 추천가(목표 마진)·하한가(최소 마진)와 비교. 원가 없이 계산된다 */
export function marginGradeOf(price: number | null | undefined, recommended: number, floor: number): MarginGrade | null {
  if (price === null || price === undefined || !(recommended > 0)) return null;
  if (price >= recommended) return "GOAL";
  if (price >= floor) return "ABOVE_FLOOR";
  return "BELOW_FLOOR";
}

export type SalesQuoteResult = QuoteResult & { scope: "SALES"; price: QuoteResult["price"] & { marginGrade: MarginGrade; targetGrade: MarginGrade | null } };

const COST_TEXT = /(예상\s*원가|원가|마진율?|단가)\s*[^·,()]*?-?\d[\d,.]*\s*(원|%)/g;
/** 문장 속 원가·마진 수치 가리기 (규칙으로 다시 쓴 뒤 남은 것에 대한 안전장치) */
export function scrubCostText(s: string): string {
  return s.replace(COST_TEXT, "(대표 전용)");
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function stripMetrics(m: NestMetrics): NestMetrics {
  const c = { ...m } as Partial<Mutable<NestMetrics>>;
  delete c.newSheetCost;
  return c as NestMetrics;
}
function stripStock(s: UsedStock): UsedStock {
  const c = { ...s } as Partial<Mutable<UsedStock>>;
  delete c.unitCost;
  return c as UsedStock;
}
export function stripNestCost(n: NestResult): NestResult {
  return { ...n, stocks: n.stocks.map(stripStock), metrics: stripMetrics(n.metrics) };
}

export function toSalesView(r: QuoteResult): SalesQuoteResult {
  const won = (n: number) => `${Math.round(n).toLocaleString("ko-KR")}원`;
  const target = r.price.targetPrice;
  const targetGrade = marginGradeOf(target, r.price.recommended, r.price.floor);
  const priceLines = r.price.lines.map(({ cost: _c, ...l }) => l) as QuoteResult["price"]["lines"];
  const { estCost: _e, estMarginRate: _m, marginAtTarget: _t, ...price } = r.price;
  const merge = { ...r.merge } as Partial<Mutable<QuoteResult["merge"]>>;
  delete merge.standaloneCostAll;
  delete merge.mergedCostAll;
  delete merge.savingAll;
  delete merge.newOrderMergedCost;
  delete merge.newOrderSaving;
  merge.nesting = r.merge.nesting.map((x) => ({ materialId: x.materialId, result: stripNestCost(x.result) }));
  const reasons = r.decision.reasons.map((x) => {
    switch (x.code) {
      case "MARGIN":
        return { ...x, text: `적정가 ${won(r.price.recommended)} · 하한가 ${won(r.price.floor)} (${r.cost.basis === "MERGED" ? "통합 생산" : "개별 생산"} 기준)` };
      case "TARGET_BELOW_FLOOR":
        return { ...x, text: `거래처 희망가 ${won(target ?? 0)} — 하한가 ${won(r.price.floor)} 미만 (이 가격은 대표 승인 필요)` };
      case "TARGET_BELOW_GOAL":
        return { ...x, text: `거래처 희망가 ${won(target ?? 0)} — 적정가 미만 · 하한가 이상` };
      case "TARGET_OK":
        return { ...x, text: `거래처 희망가 ${won(target ?? 0)} — 적정가 이상` };
      default:
        return { ...x, text: scrubCostText(x.text) };
    }
  });
  const alternatives = r.decision.alternatives.map((a) => {
    const { saving: _s, ...rest } = a;
    switch (a.code) {
      case "PRICE_FLOOR":
        return { ...rest, detail: `하한 마진을 적용한 최저 제안가 ${won(r.price.floor)} — 이 아래는 대표 승인` };
      case "MERGE":
        return { ...rest, detail: `${r.merge.applied.join(", ")}와 함께 생산 → 원판 ${r.merge.standaloneSheets}→${r.merge.mergedSheets}장 · 강화로 ${r.merge.standaloneLoads}→${r.merge.mergedLoads}회${r.merge.delayed.length ? ` · ${r.merge.delayed.map((d) => `${d.caseNo} ${d.lateDays}일 지연`).join(", ")}` : ""}` };
      case "ROTATION":
        return { ...rest, detail: "결 방향 지정이 없어도 되는 품목의 회전을 허용하면 원판 사용을 줄일 수 있습니다." };
      case "REMNANT":
        return { ...rest, detail: "재고 잔재를 쓰면 신규 원판 사용이 줄어듭니다 (생산 확정 시 잔재 예약)." };
      default:
        return { ...rest, detail: scrubCostText(rest.detail) };
    }
  });
  // 계산 단계: 수량·면적·배치·강화로·일정과 판매가 기준선만 (원가 구성·마진 기준 % 제외)
  const KEEP = new Set(["입력", "원판 배치", "강화로", "일정"]);
  const calcSteps = r.calcSteps
    .filter((s) => KEEP.has(s.group) || (s.group === "가격" && (s.label === "적정 견적가" || s.label === "하한가")))
    .filter((s) => !/원가|마진|단가/.test(s.label))
    .map((s) => (s.group === "가격" ? { ...s, formula: s.label === "하한가" ? "하한 마진 기준 (대표 설정)" : "목표 마진 기준 (대표 설정) · 단가 10원 올림" } : s));
  return {
    ...r,
    scope: "SALES",
    cost: { basis: r.cost.basis } as QuoteResult["cost"],
    price: { ...price, lines: priceLines, marginGrade: "GOAL", targetGrade } as SalesQuoteResult["price"],
    merge: merge as QuoteResult["merge"],
    nesting: r.nesting.map((n) => ({ ...n, baseline: stripNestCost(n.baseline), optimized: stripNestCost(n.optimized), withRemnants: stripNestCost(n.withRemnants) })),
    decision: { ...r.decision, reasons, alternatives },
    calcSteps,
    limits: r.limits.map(scrubCostText),
  };
}
