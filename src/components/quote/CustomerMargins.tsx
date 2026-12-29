"use client";
/**
 * 거래처별 실제 마진 (대표 전용) — 원가·수익성 표와 견적 상세 카드가 같은 서버 계산을 쓴다.
 * 색은 좋고 나쁨이 아니라 방향: 황색 = 견적 때 예상보다 덜 남음 · 파랑 = 더 남음 (원가 정확도 막대와 같은 뜻)
 */
import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { MARGIN_MIN_N, rateOf, type CustomerMargin, type QuoteOutlook } from "@/lib/engine/margin";
import { man, pct, won } from "@/lib/client/format";
import { Section } from "@/components/common";
import { Badge, Button, Empty, KV, Notice, Tabs, cx } from "@/components/ui/ui";

const SEG: Record<string, string> = { WINDOW: "창호업체", CONSTRUCTION: "건설사", INTERIOR: "인테리어", INSTALLER: "유리 시공", DISTRIBUTOR: "유통", ETC: "기타" };
const FIRST = 8;
/** 마진율 차이는 %p로 (비율의 비율로 오해하지 않게) */
const points = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(1)}%p`;

/** 예상(빈 점) → 실제(채운 점). 모든 줄이 같은 눈금을 쓴다 */
function Dumbbell({ est, act, lo, hi }: { est: number; act: number; lo: number; hi: number }) {
  const at = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
  const worse = act < est;
  const tone = act === est ? "bg-ink-3" : worse ? "bg-warn" : "bg-[#315b9d]";
  return (
    <span className="relative mx-1.5 block h-3 min-w-[96px]" aria-hidden>
      <span className="absolute inset-x-[-6px] top-1/2 h-px bg-line" />
      <span className={cx("absolute top-1/2 h-0.5 -translate-y-1/2", tone)} style={{ left: at(Math.min(est, act)), width: `${(Math.abs(act - est) / (hi - lo)) * 100}%` }} />
      <span className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ink-3 bg-surface" style={{ left: at(est) }} />
      <span className={cx("absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface", tone)} style={{ left: at(act) }} />
    </span>
  );
}

/** 점의 뜻: 빈 점 = 예상 · 채운 점 = 실제 */
const DotKey = () => (
  <span className="inline-flex items-center gap-2 font-semibold">
    <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-full border-2 border-ink-3" aria-hidden />예상</span>
    <span className="inline-flex items-center gap-1"><i className="inline-block h-2 w-2 rounded-full bg-ink-3" aria-hidden />실제</span>
  </span>
);

export function CustomerMarginTable({ rows, demo }: { rows: CustomerMargin[]; demo: boolean }) {
  const [sort, setSort] = useState<"revenue" | "margin">("revenue");
  const [all, setAll] = useState(false);
  const usable = useMemo(() => rows.filter((r) => r.n > 0 && r.revenue > 0).map((r) => ({ ...r, em: rateOf(r.revenue, r.est) ?? 0, am: rateOf(r.revenue, r.actual) ?? 0 })), [rows]);
  const sorted = useMemo(() => (sort === "revenue" ? usable : [...usable].sort((a, b) => a.am - b.am)), [usable, sort]);
  const shown = all ? sorted : sorted.slice(0, FIRST);
  const ends = usable.flatMap((r) => [r.em, r.am]);
  // 눈금은 화면에 보이는 줄이 아니라 전체 거래처 기준 (더 보기를 눌러도 막대가 움직이지 않는다)
  const lo = Math.min(0, ...ends);
  const hi = Math.max(0.05, ...ends);
  const noCost = rows.filter((r) => r.n === 0).length;
  return (
    <Section
      title="거래처별 실제 마진"
      sub={`전체 정산 기준 · 견적 때 예상한 마진과 실제 마진${demo ? " (데모 가상 기록)" : ""}`}
      testid="customer-margins"
      right={usable.length > 1 ? <Tabs value={sort} onChange={setSort} items={[{ id: "revenue", label: "매출 큰 순" }, { id: "margin", label: "마진 낮은 순" }]} /> : undefined}
    >
      {usable.length === 0 ? (
        <Empty title="아직 비교할 정산이 없습니다." sub="주문이 전량 인수되면 거래처별로 예상 마진과 실제 마진을 자동으로 비교합니다." />
      ) : (
        <>
          {/* 휴대폰 카드에는 표 머리글이 없어 점의 뜻을 표 위에 적는다 */}
          <p className="mb-2 text-[0.76rem] text-ink-3 @2xl/main:hidden" data-testid="margin-key"><DotKey /></p>
          <div className="-mx-5 overflow-x-auto border-t border-line">
            <table className="tbl tbl-cards min-w-[680px]">
              <thead>
                <tr>
                  <th>거래처</th>
                  <th className="text-right">정산 매출</th>
                  <th className="text-right">실제 이익</th>
                  <th className="text-right">예상 → 실제 마진</th>
                  <th className="w-[22%]">
                    <DotKey />
                  </th>
                  <th>가장 벌어진 항목 (합계)</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.customerId} className="hov-row" title={`${r.name}: 예상 ${pct(r.em)} → 실제 ${pct(r.am)} (${points(r.am - r.em)}) · 정산 ${r.n}건`}>
                    <td data-c="full">
                      <Link href={`/ax/customers/${r.customerId}`} className="hov inline-flex min-h-[32px] items-center font-semibold text-tink hover:underline">{r.name}</Link>
                      <span className="block text-[0.72rem] text-ink-3">
                        {SEG[r.segment] ?? r.segment} · 정산 {r.n.toLocaleString()}건{r.excluded > 0 && ` · 원가 기록 부족 ${r.excluded.toLocaleString()}건 제외`}
                      </span>
                    </td>
                    <td className="num text-right" data-label="정산 매출">{man(r.revenue)}</td>
                    <td className={cx("num text-right font-semibold", r.revenue < r.actual && "text-bad")} data-label="실제 이익">{man(r.revenue - r.actual)}</td>
                    <td className="num whitespace-nowrap text-right" data-label="예상 → 실제">
                      {pct(r.em)} → <b className={cx(r.am < 0.08 && "text-bad")}>{pct(r.am)}</b>
                      <span className="block text-[0.72rem] text-ink-3">{r.n < MARGIN_MIN_N ? "표본 부족" : points(r.am - r.em)}</span>
                    </td>
                    <td className="self-center align-middle"><Dumbbell est={r.em} act={r.am} lo={lo} hi={hi} /></td>
                    <td data-c="full" className="text-[0.8rem] text-ink-2">
                      {r.top ? (
                        <>
                          <span className="text-ink-3 @2xl/main:hidden">가장 벌어진 항목 </span>
                          {r.top.label} <span className="num whitespace-nowrap text-ink-3">{r.top.diff > 0 ? "+" : "−"}{won(Math.abs(r.top.diff))}</span>
                        </>
                      ) : (
                        <span className="text-ink-3">차이 없음</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sorted.length > FIRST && !all && (
            <div className="-mx-5 flex justify-center border-t border-line px-4 py-3">
              <Button size="sm" variant="secondary" icon={<ChevronDown size={15} />} onClick={() => setAll(true)}>거래처 {sorted.length.toLocaleString()}곳 모두 보기</Button>
            </div>
          )}
          <p className="mt-3 text-[0.72rem] text-ink-3">
            정산 {MARGIN_MIN_N}건이 안 되는 거래처는 주문 한두 건에 크게 흔들려 흐름으로 보지 않습니다 (표본 부족).
            {noCost > 0 && ` 원판·잔재 원가 기록이 빠진 정산만 있는 거래처 ${noCost}곳은 넣지 않았습니다.`}
          </p>
        </>
      )}
    </Section>
  );
}

export interface CustomerHistory {
  dataClass: "DEMO" | "LIVE";
  past: CustomerMargin | null;
  outlook: QuoteOutlook;
}

/** 견적 상세(대표): 이 거래처의 지난 정산 → 이번 견적이 같은 만큼 벌어지면 마진이 얼마인가. 견적가는 바꾸지 않는다 */
export function CustomerHistoryCard({ h, customerId, customerName }: { h: CustomerHistory; customerId: string; customerName: string }) {
  const p = h.past;
  const o = h.outlook;
  const em = p?.n ? rateOf(p.revenue, p.est) : null;
  const am = p?.n ? rateOf(p.revenue, p.actual) : null;
  return (
    <Section
      navLabel="지난 정산"
      title="이 거래처의 지난 정산"
      sub={p?.n ? `${customerName} · 정산 ${p.n.toLocaleString()}건 · 대표만 보임${h.dataClass === "DEMO" ? " · 데모 가상 기록" : ""}` : `${customerName} · 대표만 보임`}
      right={<Link href={`/ax/customers/${customerId}`} className="hov inline-flex min-h-[44px] items-center text-[0.8rem] font-semibold text-tink hover:underline">거래처 보기</Link>}
      testid="customer-history"
    >
      {!p?.n || em === null || am === null ? (
        <>
        <p className="text-[0.84rem] text-ink-3">
          {o.state === "SETTLED" ? "이 견적 말고는 정산이 끝난 주문이 없습니다." : "아직 정산이 끝난 주문이 없어 견적이 실제로 얼마나 남았는지 비교할 수 없습니다."}{p && p.excluded > 0 && ` (원판·잔재 원가 기록이 빠진 정산 ${p.excluded}건은 쓰지 않습니다)`}
        </p>
        {o.state === "SETTLED" && <Outlook o={o} />}
        </>
      ) : (
        <>
          <KV
            cols={3}
            items={[
              ["견적 때 예상 마진", <span key="e" className="num">{pct(em)}</span>],
              ["실제 마진", <span key="a" className={cx("num font-bold", am < 0.08 && "text-bad")}>{pct(am)} <span className="font-normal text-ink-3">({points(am - em)})</span></span>],
              ["가장 벌어진 항목", p.top ? <span key="t">{p.top.label} <span className="num text-ink-3">{p.top.diff > 0 ? "+" : "−"}{won(Math.abs(p.top.diff))}</span></span> : "차이 없음"],
            ]}
          />
          <Outlook o={o} />
        </>
      )}
    </Section>
  );
}

function Outlook({ o }: { o: QuoteOutlook }) {
  if (o.state === "NONE") return null;
  if (o.state === "SHORT")
    return (
      <p className="mt-3 text-[0.8rem] text-ink-3" data-testid="history-short">
        <Badge>표본 부족</Badge> 정산 {o.minN}건이 쌓이면 이번 견적에 대 본 예상 마진을 함께 보여줍니다.
      </p>
    );
  if (o.state === "SETTLED")
    return (
      <p className="mt-3 text-[0.84rem] text-ink-2" data-testid="history-settled">
        {o.margin === null ? "이 견적의 주문은 정산이 끝났지만 원판·잔재 원가 기록이 빠져 실제 마진을 말할 수 없습니다." : <>이 견적의 주문은 정산이 끝났습니다. 실제 마진 <b className={cx("num", o.margin < 0.08 && "text-bad")}>{pct(o.margin)}</b></>}
      </p>
    );
  if (o.state === "COST_CHANGED")
    return (
      <p className="mt-3 text-[0.8rem] text-ink-3" data-testid="history-other-basis">
        지난 정산 중 이번과 같은 원가 설정·원판 단가로 견적한 것은 {o.same}건입니다. {o.minN}건부터 이번 견적에 대 본 마진을 보여줍니다 (기준이 다른 정산의 차이를 더하면 두 번 반영됩니다).
      </p>
    );
  const gap = o.ratio - 1;
  const how = `같은 원가 설정·원판 단가로 견적한 정산 ${o.same}건에서 실제 원가가 ${Math.abs(gap) < 0.0005 ? "예상과 거의 같았습니다" : `예상보다 ${pct(Math.abs(gap))} ${gap > 0 ? "더" : "덜"} 들었습니다`}.`;
  return (
    <div className="mt-3" data-testid="history-outlook">
      <Notice tone={o.below ? "warn" : "info"} title={`이번에도 같은 만큼 벌어지면 마진 ${pct(o.margin)}${o.below ? ` — 최저 마진 ${pct(o.floorMargin)} 아래` : ""}`}>
        {how} 견적가에는 반영하지 않은 참고값입니다. 거래처마다 되풀이된다면 원가·수익성의 보정 제안이나 가공 단가를 확인하세요.
      </Notice>
    </div>
  );
}
