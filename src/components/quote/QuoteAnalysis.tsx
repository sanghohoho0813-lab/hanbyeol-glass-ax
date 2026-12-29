"use client";
/**
 * 견적 엔진 결과 표시 — 판정 · 가격 · 원가 구성 · 통합 생산 비교 · 원판 배치(일반 방식 vs 최적화) · 강화로 · 일정 · 계산 근거
 * 모든 수치는 저장된 계산 스냅샷(quote_costings.result) 그대로이며, 화면에서 다시 계산하지 않는다.
 */
import { LateFeeChange } from "@/components/LateFee";
import type { FeeChange } from "@/lib/engine/lateFee";
import { useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, CircleSlash, Info, Lightbulb, ShieldAlert } from "lucide-react";
import type { QuoteResult } from "@/lib/engine/quoteEngine";
import type { MarginGrade } from "@/lib/engine/salesView";
import { lineTitle } from "@/lib/engine/specFix";
import { STAGE_LABEL, VERDICT } from "@/lib/client/labels";
import { day, num, pct, won } from "@/lib/client/format";
import { GradeBadge, HBars, SB, Section } from "@/components/common";
import { FIX_CHECK, FixCautions, FixChanges } from "@/components/quote/FixOffer";
import { NestingView, FurnaceBed } from "@/components/viz/NestingView";
import { Badge, Card, KV, Notice, Tabs, cx } from "@/components/ui/ui";

const LEVEL_ICON = { OK: CheckCircle2, INFO: Info, WARN: AlertTriangle, RISK: ShieldAlert, BLOCK: CircleSlash } as const;
const LEVEL_CLS = { OK: "text-ok", INFO: "text-info", WARN: "text-warn", RISK: "text-bad", BLOCK: "text-bad" } as const;
/** 영업용 결과(서버가 원가를 뺀 것)인가 */
export const isSales = (r: QuoteResult) => (r as QuoteResult & { scope?: string }).scope === "SALES";
const gradeOf = (r: QuoteResult) => (r.price as QuoteResult["price"] & { marginGrade?: MarginGrade; targetGrade?: MarginGrade | null });
export { GradeBadge };

const COST_LABEL: Record<string, string> = { material: "원판(재료)", remnantCredit: "잔재 환입(차감)", cutting: "재단", drilling: "타공·따내기", edging: "연마", furnace: "강화로", lamination: "접합", inspectPack: "검사·포장", delivery: "운송", breakage: "파손 예비", overhead: "간접비" };

export function DecisionCard({ r, override }: { r: QuoteResult; override?: { reason: string; byName: string; adjusted: number; marginRate?: number | null; grade?: MarginGrade | null; belowFloor: boolean } | null }) {
  const v = r.decision.verdict;
  const sales = isSales(r);
  return (
    <Card className={cx("overflow-hidden", v === "BLOCKED" ? "border-bad/40" : v === "RECOMMEND" ? "border-ok/30" : "border-warn/30")} data-tour="quote-decision" data-testid="quote-decision" data-nav-label="수주 판단">
      <div className={cx("flex flex-wrap items-center justify-between gap-3 px-5 py-4", v === "BLOCKED" ? "bg-bad-soft" : v === "RECOMMEND" ? "bg-ok-soft" : "bg-warn-soft")}>
        <div>
          <p className="text-[0.74rem] font-bold text-ink-3">수주 판단 (규칙 + 최적화 계산 · AI 모델 아님)</p>
          <p className="mt-0.5 text-[1.35rem] font-extrabold">
            <SB map={VERDICT} v={v} className="mr-2 align-middle text-[0.9rem]" />
            {v === "BLOCKED" ? "이 사양으로는 제작할 수 없습니다" : v === "RECOMMEND" ? "수주를 권장합니다" : v === "CONDITIONAL" ? "조건을 확인하고 수주하세요" : "검토가 필요합니다"}
          </p>
        </div>
        {v !== "BLOCKED" && (
          <div className="@2xl/main:text-right">
            <p className="num text-[1.5rem] font-extrabold">{won(override?.adjusted ?? r.price.recommended)}</p>
            <p className="text-[0.74rem] text-ink-3">
              {override ? "조정 공급가" : "추천 공급가"} ·{" "}
              {sales ? <GradeBadge g={override?.grade ?? gradeOf(r).marginGrade} /> : <>예상 마진 {pct(override?.marginRate ?? r.price.estMarginRate)}</>}
            </p>
          </div>
        )}
      </div>
      {v === "BLOCKED" ? (
        <BlockedBody r={r} />
      ) : (
      <div className="grid gap-4 px-5 py-4 @3xl:grid-cols-2">
        <div>
          <p className="mb-2 text-[0.8rem] font-bold text-ink-2">판단 근거</p>
          <ul className="space-y-1.5" data-testid="decision-reasons">
            {r.decision.reasons.map((x, i) => {
              const Icon = LEVEL_ICON[x.level];
              return (
                <li key={i} className="flex gap-2 text-[0.84rem]">
                  <Icon size={16} className={cx("mt-0.5 shrink-0", LEVEL_CLS[x.level])} aria-hidden />
                  <span className="text-ink-2">{x.text}</span>
                </li>
              );
            })}
          </ul>
          {r.violations.length > 0 && (
            <div className="mt-3 rounded-xl border border-line bg-surface-2 p-3">
              <p className="mb-1 text-[0.76rem] font-bold text-ink-2">제조조건 검사 ({r.violations.filter((x) => x.severity === "BLOCK").length} 차단 · {r.violations.filter((x) => x.severity === "WARN").length} 주의)</p>
              <ul className="space-y-1 text-[0.78rem]">
                {r.violations.map((x, i) => (
                  <li key={i}>
                    <Badge tone={x.severity === "BLOCK" ? "bad" : "warn"} className="mr-1">
                      {x.severity === "BLOCK" ? "차단" : "주의"}
                    </Badge>
                    {x.message}
                    <span className="block pl-1 text-[0.7rem] text-ink-3">
                      규칙: {x.rule}
                      {x.value !== undefined && ` · 값 ${x.value}`}
                      {x.limit !== undefined && ` · 한계 ${x.limit}`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
        <div>
          <p className="mb-2 text-[0.8rem] font-bold text-ink-2">대안</p>
          {r.decision.alternatives.length === 0 ? (
            <p className="text-[0.82rem] text-ink-3">추가 대안 없음</p>
          ) : (
            <ul className="space-y-2" data-testid="decision-alternatives">
              {r.decision.alternatives.map((a, i) => (
                <li key={i} className="rounded-xl border border-line bg-surface-2 p-3">
                  <p className="flex items-center gap-1.5 text-[0.84rem] font-bold">
                    <Lightbulb size={15} className="text-[var(--t-chart-2)]" aria-hidden /> {a.title}
                  </p>
                  <p className="mt-0.5 text-[0.78rem] text-ink-2">{a.detail}</p>
                  {(a.price !== undefined || a.saving !== undefined || a.shipDate) && (
                    <p className="num mt-1 text-[0.74rem] text-ink-3">
                      {a.price !== undefined && `공급가 ${won(a.price)} `}
                      {a.saving !== undefined && !sales && `· 절감 ${won(a.saving)} `}
                      {a.shipDate && `· 출하 ${day(a.shipDate)}`}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      )}
      {override && (
        <div className="border-t border-line bg-surface-2 px-5 py-2.5 text-[0.78rem] text-ink-2">
          <b>사람이 조정함</b> — {override.byName}: {override.reason} {override.belowFloor && <Badge tone="bad">최저가 미만 · 대표 승인 필요</Badge>}
        </div>
      )}
    </Card>
  );
}

/** 제조 불가: 왼쪽은 만들 수 없는 이유(한 번만), 오른쪽은 바꾸면 되는 것 — 결정과 관계없는 배치·일정 숫자는 보여주지 않는다 */
function BlockedBody({ r }: { r: QuoteResult }) {
  const many = new Set(r.violations.map((x) => x.lineKey)).size > 1 || r.price.lines.length > 1;
  const title = (key: string, text: string) => (many && key !== "-" ? `${lineTitle(key)}: ${text}` : text);
  const list = [...r.violations].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "BLOCK" ? -1 : 1));
  const f = r.fix;
  return (
    <div className="grid gap-5 px-5 py-4 @3xl:grid-cols-2">
      <div>
        <p className="mb-2 text-[0.88rem] font-bold">만들 수 없는 이유</p>
        <ul className="space-y-2" data-testid="decision-reasons">
          {list.map((x, i) => {
            const Icon = LEVEL_ICON[x.severity];
            return (
              <li key={i} className="flex gap-2 text-[0.86rem]">
                <Icon size={16} className={cx("mt-0.5 shrink-0", LEVEL_CLS[x.severity])} aria-hidden />
                <span className="min-w-0 text-ink-2">
                  {title(x.lineKey, x.message)}
                  <span className="block text-[0.74rem] text-ink-3">기준: {x.rule}</span>
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mt-3 text-[0.78rem] text-ink-3">안전·필수 제조조건이라 승인으로 넘길 수 없습니다 (제조조건 v{r.configVersion}{r.configStatus === "CONFIRMED" ? "" : " · 가설"}).</p>
      </div>
      <div data-testid="decision-fix">
        <p className="mb-2 text-[0.88rem] font-bold">{f?.solved ? "이렇게 바꾸면 만들 수 있습니다" : f ? "바꿔야 하는 것" : "대안"}</p>
        {!f && <p className="text-[0.84rem] text-ink-3">계산된 대안이 없습니다. &lsquo;다시 계산&rsquo;을 누르거나 치수·두께·구멍 위치를 거래처와 상의해주세요.</p>}
        {f && f.changes.length > 0 && <FixChanges changes={f.changes.map((c) => title(c.lineKey, c.text))} testid="decision-fix-changes" />}
        {f && f.hints.length > 0 && (
          <div className={f.changes.length ? "mt-3" : undefined}>
            {f.changes.length > 0 && <p className="mb-1 text-[0.8rem] font-semibold text-warn">나머지는 도면을 보고 사람이 정해야 합니다</p>}
            <ul className="space-y-1.5 text-[0.84rem] text-ink-2">
              {f.hints.map((h) => (
                <li key={h.lineKey + h.text} className="flex gap-2">
                  <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warn" aria-hidden />
                  <span>{title(h.lineKey, h.text)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {f?.solved && (
          <>
            <dl className="mt-3 flex flex-wrap gap-x-8 gap-y-2 rounded-xl bg-surface-2 px-4 py-3">
              <div>
                <dt className="text-[0.76rem] text-ink-3">바꾼 사양의 추천 공급가</dt>
                <dd className="num text-[1.15rem] font-extrabold">{won(f.price)}</dd>
              </div>
              <div>
                <dt className="text-[0.76rem] text-ink-3">출하 가능일</dt>
                <dd className="num text-[1.15rem] font-extrabold">{day(f.shipDate)}</dd>
              </div>
            </dl>
            <FixCautions items={f.cautions?.map((c) => title(c.lineKey, c.text))} title="보내기 전 확인할 점" />
            <p className="mt-2 text-[0.78rem] text-ink-3">{FIX_CHECK} 금액·날짜는 내부 참고용이며 회신에는 들어가지 않습니다.</p>
          </>
        )}
      </div>
    </div>
  );
}

export function PriceCard({ r }: { r: QuoteResult }) {
  if (isSales(r)) return <SalesPriceCard r={r} />;
  return (
    <Section primary title="가격 · 원가" sub={`원가 기준: ${r.cost.basis === "MERGED" ? "통합 생산 적용" : "단독 생산"} · 최저가 = 원가 ÷ (1 − 최소 마진)`}>
      <KV
        cols={3}
        items={[
          ["추천 공급가", <span key="a" className="num">{won(r.price.recommended)}</span>],
          ["최저가 (이 아래는 대표 승인)", <span key="b" className="num">{won(r.price.floor)}</span>],
          ["예상 원가", <span key="c" className="num">{won(r.price.estCost)}</span>],
          ["예상 마진율", <span key="d" className={cx("num", r.price.estMarginRate < 0.08 && "text-bad")}>{pct(r.price.estMarginRate)}</span>],
          ["부가세 포함", <span key="e" className="num">{won(r.price.totalWithVat)}</span>],
          ["거래처 희망가", r.price.targetPrice ? <span key="f" className="num">{won(r.price.targetPrice)} (마진 {pct(r.price.marginAtTarget ?? null)})</span> : "—"],
        ]}
      />
      <div className="-mx-5 mt-4 overflow-x-auto border-t border-line">
        <table className="tbl tbl-cards min-w-[560px]" data-cols="3">
          <thead>
            <tr>
              <th>품목</th>
              <th className="text-right">수량</th>
              <th className="text-right">면적</th>
              <th className="text-right">단가</th>
              <th className="text-right">금액</th>
              <th className="text-right">원가</th>
            </tr>
          </thead>
          <tbody>
            {r.price.lines.map((l) => (
              <tr key={l.key}>
                <td className="max-w-[260px] truncate" data-c="sub">{l.label || `품목 ${l.key.replace(/^L/, "")}`}</td>
                <td className="num text-right" data-label="수량">{l.qty}</td>
                <td className="num text-right" data-label="면적">{l.areaM2.toFixed(2)}㎡</td>
                <td className="num text-right" data-label="단가">{won(l.unitPrice)}</td>
                <td className="num text-right font-semibold" data-label="금액">{won(l.amount)}</td>
                <td className="num text-right text-ink-3" data-label="원가">{won(l.cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

/** 영업용 가격 카드: 판매가 기준선(추천가·하한가)과 마진 등급 — 원가·마진율·원가 열 없음 (서버가 보내지 않음) */
function SalesPriceCard({ r }: { r: QuoteResult }) {
  const g = gradeOf(r);
  return (
    <Section primary title="가격 기준선" sub={`추천가 = 목표 마진 · 하한가 = 최소 마진 (마진 기준·원가는 대표 전용) · ${r.cost.basis === "MERGED" ? "통합 생산 기준" : "단독 생산 기준"}`} testid="sales-price-card">
      <KV
        cols={3}
        items={[
          ["추천 공급가", <span key="a" className="num">{won(r.price.recommended)}</span>],
          ["하한가 (이 아래는 대표 승인)", <span key="b" className="num">{won(r.price.floor)}</span>],
          ["부가세 포함", <span key="e" className="num">{won(r.price.totalWithVat)}</span>],
          ["거래처 희망가", r.price.targetPrice ? <span key="f" className="num">{won(r.price.targetPrice)} <GradeBadge g={g.targetGrade} /></span> : "—"],
          ["추천가 등급", <GradeBadge key="g" g={g.marginGrade} />],
        ]}
      />
      <div className="-mx-5 mt-4 overflow-x-auto border-t border-line">
        <table className="tbl tbl-cards min-w-[480px]" data-cols="3">
          <thead>
            <tr>
              <th>품목</th>
              <th className="text-right">수량</th>
              <th className="text-right">면적</th>
              <th className="text-right">단가</th>
              <th className="text-right">금액</th>
            </tr>
          </thead>
          <tbody>
            {r.price.lines.map((l) => (
              <tr key={l.key}>
                <td className="max-w-[260px] truncate" data-c="sub">{l.label || `품목 ${l.key.replace(/^L/, "")}`}</td>
                <td className="num text-right" data-label="수량">{l.qty}</td>
                <td className="num text-right" data-label="면적">{l.areaM2.toFixed(2)}㎡</td>
                <td className="num text-right" data-label="단가">{won(l.unitPrice)}</td>
                <td className="num text-right font-semibold" data-label="금액">{won(l.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

export function CostMergeCard({ r }: { r: QuoteResult }) {
  const sales = isSales(r);
  const c = sales ? null : r.cost.basis === "MERGED" && r.cost.merged ? r.cost.merged : r.cost.standalone;
  const m = r.merge;
  return (
    <div className={cx("grid gap-5", c && "@4xl:grid-cols-2")}>
      {c && (
        <Section title="원가 구성" sub={`원판 ${c.sheets}장 · 강화로 ${c.loads}회 기준`}>
          <HBars items={Object.entries(COST_LABEL).map(([k, label]) => ({ label, value: Math.abs((c as unknown as Record<string, number>)[k] ?? 0), minus: k === "remnantCredit" })).filter((x) => x.value > 0)} format={(v) => won(v)} />
          <p className="num mt-3 border-t border-line pt-2 text-right text-[0.86rem] font-bold">합계 {won(c.total)}</p>
        </Section>
      )}
      <Section navLabel="통합 생산" title="단독 생산 vs 통합 생산" sub="같은 재질의 계획 전 주문과 한 번에 재단·강화할 때 (같은 엔진·같은 조건)" testid="merge-compare">
        {m.candidates.length === 0 ? (
          <p className="text-[0.84rem] text-ink-3">함께 생산할 수 있는 계획 전 주문이 없습니다.</p>
        ) : (
          <>
            <div className="-mx-5 overflow-x-auto border-y border-line">
              <table className="tbl tbl-fit min-w-[420px]">
                <thead>
                  <tr>
                    <th />
                    <th className="text-right">단독</th>
                    <th className="text-right">통합</th>
                    <th className="text-right">차이</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>원판 (전체)</td>
                    <td className="num text-right">{m.standaloneSheets}장</td>
                    <td className="num text-right">{m.mergedSheets}장</td>
                    <td className={cx("num text-right font-bold", m.mergedSheets < m.standaloneSheets && "text-ok")}>{m.mergedSheets - m.standaloneSheets}</td>
                  </tr>
                  <tr>
                    <td>강화로 가동</td>
                    <td className="num text-right">{m.standaloneLoads}회</td>
                    <td className="num text-right">{m.mergedLoads}회</td>
                    <td className={cx("num text-right font-bold", m.mergedLoads < m.standaloneLoads && "text-ok")}>{m.mergedLoads - m.standaloneLoads}</td>
                  </tr>
                  {!sales && <tr>
                    <td>원가 (전체 주문)</td>
                    <td className="num text-right">{won(m.standaloneCostAll)}</td>
                    <td className="num text-right">{won(m.mergedCostAll)}</td>
                    <td className={cx("num text-right font-bold", m.savingAll > 0 && "text-ok")}>{m.savingAll > 0 ? `−${won(m.savingAll)}` : won(-m.savingAll)}</td>
                  </tr>}
                </tbody>
              </table>
            </div>
            <ul className="mt-3 space-y-1 text-[0.8rem]">
              {m.candidates.map((x) => (
                <li key={x.orderId} className="flex items-start gap-2">
                  <Badge tone={x.compatible ? "ok" : "neutral"}>{x.compatible ? "함께 생산" : "제외"}</Badge>
                  <span>
                    {x.caseNo} {x.label} {x.promisedDate && <span className="text-ink-3">(약속 {day(x.promisedDate)})</span>} <span className="text-ink-3">— {x.reason}</span>
                  </span>
                </li>
              ))}
            </ul>
            {m.delayed.length > 0 && (
              <Notice tone="warn" title="통합하면 늦어지는 주문">
                {m.delayed.map((d) => `${d.caseNo} ${d.lateDays}일 (약속 ${day(d.promisedDate ?? null)} → ${day(d.shipDate)})`).join(" · ")}
              </Notice>
            )}
            <p className="mt-2 text-[0.74rem] text-ink-3">{sales ? `통합 생산 ${m.feasible ? "적용 가능" : "적용 불가"} · 원가 절감액은 대표 화면에서 확인` : `이 견적의 몫(면적 비중 배분): 통합 시 원가 ${won(m.newOrderMergedCost)} · 절감 ${won(m.newOrderSaving)} · ${m.feasible ? "적용 가능" : "적용 불가"}`}</p>
          </>
        )}
      </Section>
    </div>
  );
}

export function NestingCard({ r }: { r: QuoteResult }) {
  const [mat, setMat] = useState(r.nesting[0]?.materialId ?? "");
  const [view, setView] = useState<"withRemnants" | "optimized" | "baseline">("withRemnants");
  const n = r.nesting.find((x) => x.materialId === mat) ?? r.nesting[0];
  if (!n) return null;
  const rows: [string, keyof typeof n.baseline.metrics, (v: number) => string][] = [
    ["신규 원판", "newSheets", (v) => `${v}장`],
    ["사용 잔재", "remnantsUsed", (v) => `${v}장`],
    ["제품 면적", "productAreaM2", (v) => `${v.toFixed(2)}㎡`],
    ["사용률", "utilization", (v) => pct(v)],
    ["실질 사용률 (재사용 잔재 제외)", "effectiveUtilization", (v) => pct(v)],
    ["재사용 잔재 발생", "reusableRemnants", (v) => `${v}장`],
    ["폐기 면적", "scrapAreaM2", (v) => `${v.toFixed(2)}㎡`],
    ...(isSales(r) ? [] : ([["신규 원판 원가", "newSheetCost", (v: number) => won(v)]] as [string, keyof typeof n.baseline.metrics, (v: number) => string][])),
  ];
  const res = n[view];
  return (
    <Section title="원판·잔재 배치" sub="같은 조각·같은 원판·같은 칼날 두께로 일반 방식(선반형 FFDH 모사)과 최적화 배치를 비교 — 자동 검증 결과 포함" testid="nesting-card">
      {r.nesting.length > 1 && <Tabs className="mb-3" value={mat} onChange={setMat} items={r.nesting.map((x) => ({ id: x.materialId, label: `${x.materialName} (${x.pieces})` }))} />}
      <div className="-mx-5 overflow-x-auto border-y border-line">
        <table className="tbl tbl-fit min-w-[520px]">
          <thead>
            <tr>
              <th>{n.materialName}</th>
              <th className="text-right">일반 방식</th>
              <th className="text-right">최적화</th>
              <th className="text-right">최적화 + 잔재</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(([label, k, f]) => (
              <tr key={k}>
                <td>{label}</td>
                <td className="num text-right">{f(n.baseline.metrics[k] as number)}</td>
                <td className="num text-right">{f(n.optimized.metrics[k] as number)}</td>
                <td className="num text-right font-semibold">{f(n.withRemnants.metrics[k] as number)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Tabs value={view} onChange={setView} items={[{ id: "withRemnants", label: "최적화 + 잔재" }, { id: "optimized", label: "최적화" }, { id: "baseline", label: "일반 방식" }]} />
        {n.issues.length === 0 ? (
          <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <Badge tone="ok">자동 검증 통과</Badge>
            <span className="text-[0.72rem] text-ink-3">범위·겹침·칼날·회전·누락·중복·단두대 절단</span>
          </span>
        ) : (
          <Badge tone="bad">검증 문제 {n.issues.length}건</Badge>
        )}
      </div>
      {n.issues.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-[0.78rem] text-bad">
          {n.issues.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      )}
      <div className="mt-3">
        <NestingView stocks={res.stocks} max={6} width={210} />
      </div>
      <p className="mt-2 text-[0.72rem] text-ink-3">
        {res.strategy} · 시도 {res.attempts}회 · 시드 {res.seed}
      </p>
    </Section>
  );
}

export function FurnaceScheduleCard({ r, bed, fee }: { r: QuoteResult; bed?: { w: number; l: number }; /** 순서를 바꿀 때 다른 주문에 생기는 지체상금 */ fee?: FeeChange | null }) {
  const s = r.schedule.keepPlan;
  return (
    <div className="grid gap-5 @4xl:grid-cols-2">
      <Section title="강화로 적재" sub={`공정·두께·코팅이 같은 조각끼리 한 번에 · 총 ${r.furnace.totalLoads}회 · 평균 바닥 사용 ${pct(r.furnace.avgUtilization)}`}>
        {r.furnace.groups.length === 0 ? (
          <p className="text-[0.84rem] text-ink-3">열처리 공정이 없습니다.</p>
        ) : (
          <div className="space-y-3">
            {r.furnace.groups.map((g) => (
              <div key={g.key}>
                <p className="text-[0.8rem] font-semibold">
                  {g.process === "HS" ? "배강도" : "강화"} {g.thicknessMm}mm{g.coated ? " (코팅)" : ""} · {g.loads.length}회 · 1회 {Math.round(g.cycleSec / 60)}분
                </p>
                {bed && (
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {g.loads.slice(0, 3).map((l) => (
                      <FurnaceBed key={l.seq} placements={l.placements} bedW={bed.w} bedL={bed.l} width={170} title={`${l.seq}회차`} />
                    ))}
                  </div>
                )}
              </div>
            ))}
            {r.furnace.oversize.length > 0 && <Notice tone="bad">강화로 바닥보다 큰 조각: {r.furnace.oversize.join(", ")}</Notice>}
          </div>
        )}
      </Section>
      <Section navLabel="출하일 계산" title="출하 가능일 계산" sub={`유한용량 일정 · 기존 주문 순서 유지 · 착수 ${day(r.schedule.releaseDate)}`} testid="schedule-card">
        <ul className="space-y-1.5 text-[0.84rem]">
          {s.slots.map((x) => (
            <li key={x.stage} className="flex items-center justify-between gap-2">
              <span className="font-semibold">{STAGE_LABEL[x.stage] ?? x.stage}</span>
              <span className="num text-ink-2">
                {day(x.start)}
                {x.end !== x.start && ` → ${day(x.end)}`} <span className="text-ink-3">({Math.round(x.sec / 60)}분)</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 border-t border-line pt-2 text-[0.9rem] font-bold">
          출하 가능일 {day(s.shipDate)}
          {r.schedule.requestedDate && (s.shipDate <= r.schedule.requestedDate ? <Badge tone="ok" className="ml-2">희망일 충족</Badge> : <Badge tone="warn" className="ml-2">희망일 {day(r.schedule.requestedDate)} 초과</Badge>)}
        </p>
        {r.schedule.reprioritized.shipDate < s.shipDate && (
          <div className="mt-3 rounded-xl bg-surface-2 p-3 text-[0.8rem]">
            <p className="font-semibold">우선순위를 올리면 {day(r.schedule.reprioritized.shipDate)} 출하 가능</p>
            {r.schedule.impacts.filter((i) => i.slipDays > 0).length > 0 ? (
              <ul className="mt-1 text-ink-2">
                {r.schedule.impacts
                  .filter((i) => i.slipDays > 0)
                  .map((i) => (
                    <li key={i.id}>
                      {i.caseNo} {i.label}: {day(i.before)} → {day(i.after)} ({i.slipDays}일 지연{i.becameLate ? " · 약속일 초과" : ""})
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="text-ink-3">다른 주문 출하일 변화 없음</p>
            )}
            <div className="mt-2 empty:hidden">
              <LateFeeChange fee={fee} testid="quote-late-fee" />
            </div>
          </div>
        )}
        {r.schedule.shortage.length > 0 && (
          <Notice tone="warn" title="원판 재고 부족">
            {r.schedule.shortage.map((x) => `${x.label ?? x.skuId} ${x.short}장 부족 (필요 ${x.need} · 쓸 수 있음 ${x.available}${x.fromIncoming ? ` · 발주한 원판 ${x.fromIncoming}장으로 채움` : ""})`).join(" · ")}
            <span className="mt-0.5 block">쓸 수 있음 = 재고에서 확정된 다른 주문 몫을 뺀 장수 · 원판이 들어오는 {day(r.schedule.releaseDate)}부터 만드는 것으로 출하일을 계산했습니다.</span>
          </Notice>
        )}
      </Section>
    </div>
  );
}

export function CalcSteps({ r }: { r: QuoteResult }) {
  const [open, setOpen] = useState(false);
  const groups = [...new Set(r.calcSteps.map((s) => s.group))];
  return (
    <Card data-nav-label="계산 근거">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="hov flex w-full items-center justify-between gap-2 px-5 py-4 text-left">
        <span>
          <span className="block text-[1.02rem] font-bold">계산 근거 ({r.calcSteps.length}단계)</span>
          <span className="block text-[0.78rem] text-ink-3">
            {r.engineVersion} · 입력 지문 {r.inputDigest.slice(0, 12)} · 제조조건 v{r.configVersion} ({r.configStatus === "CONFIRMED" ? "공장 확인" : "가설"}) · 원가 설정 v{r.costVersion}
          </span>
        </span>
        <ChevronDown size={18} className={cx("shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="border-t border-line px-5 pb-5">
          {groups.map((g) => (
            <div key={g} className="mt-3">
              <p className="mb-1 text-[0.78rem] font-bold text-ink-2">{g}</p>
              <div className="overflow-x-auto">
                <table className="tbl tbl-cards min-w-[520px]">
                  <tbody>
                    {r.calcSteps
                      .filter((s) => s.group === g)
                      .map((s, i) => (
                        <tr key={i}>
                          <td className="w-[34%] text-[0.8rem]" data-c="title">{s.label}</td>
                          <td className="text-[0.74rem] text-ink-3" data-c="full">{s.formula}</td>
                          <td className="num whitespace-nowrap text-right text-[0.82rem] font-semibold" data-c="tag">
                            {num(s.value, s.unit === "원" ? 0 : 2)} {s.unit}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          <div className="mt-4 rounded-xl bg-surface-2 p-3 text-[0.76rem] text-ink-2">
            <p className="font-bold">계산의 한계</p>
            <ul className="mt-1 list-disc pl-5">
              {r.limits.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </Card>
  );
}
