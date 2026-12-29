"use client";
/** 오늘의 업무 — 처리할 일 · 근거가 붙은 제안 · 견적 판단 대기 · 납기 위험 · 공정 부하 · 매출·기회 · KPI */
import Link from "next/link";
import { useGlass } from "@/lib/client/glass";
import { useState } from "react";
import { AlertTriangle, ArrowRight, Inbox, Info, Siren, Target } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { ORDER_STATUS_LABEL, ORDER_TONE, STAGE_LABEL, VERDICT } from "@/lib/client/labels";
import { day, man, pct, won } from "@/lib/client/format";
import { LATE_FEE_NOTE } from "@/lib/engine/lateFee";
import type { KpiValue } from "@/lib/engine/kpi";
import { CaseNo, DueBadge, GradeBadge, HBars, KpiCard, Q, SB, Section, TableWrap, VBars } from "@/components/common";
import type { MarginGrade } from "@/lib/engine/salesView";
import { Badge, Card, Empty, PageHead, Stat, cx } from "@/components/ui/ui";
import { Disclose, SimpleOnly, revealTarget } from "@/components/view";
import { SectionNav } from "@/components/SectionNav";
import { AiButton } from "@/components/ai/AiAction";
import { useView } from "@/lib/client/view";

interface InboxRow {
  kind: "RFQ" | "INQUIRY";
  id: string;
  case_no: string | null;
  title: string;
  customer_name: string;
  status: string;
  assignee_name: string | null;
  reply_due_at: string | null;
  dueState: string;
  mine: boolean;
  next: { key: string; label: string; side: string };
  route: string;
}
interface Dash {
  today: string;
  inbox: InboxRow[];
  topActions: { kind: string; title: string; reason: string; expectedEffect: string; route: string }[];
  role: string;
  queue: Record<string, number>;
  pendingQuotes: { rfq_id: string; case_no: string; created_at: string; requested_date: string | null; customer_name: string; quote_id: string; supply_amount: number | null; ship_date: string; verdict: string; margin_grade: MarginGrade | null }[];
  lateRisk: { id: string; case_no: string; promised_date: string; planned_ship_date: string | null; forecast_ship: string | null; no_sheet: number; status: string; customer_name: string; late_days: number; late_fee?: number | null }[];
  /** 늦는 주문 전체 (목록은 약속일이 이른 8건) */
  lateSum: { count: number; fee?: number; feeUnknown?: number };
  dueSoon: { id: string; case_no: string; promised_date: string; planned_ship_date: string | null; forecast_ship: string | null; status: string; customer_name: string }[];
  remnants: { materialId: string; n: number; area: number }[];
  insights: { level: "info" | "warn" | "risk"; title: string; detail: string; route: string; basis: string }[];
  revenue: { month: string; revenue: number }[];
  opportunities: { customerId: string; name: string; orders: number; avgDays: number; lastDate: string; nextDate: string; avgAmount: number; due: boolean; hasOpen: boolean }[];
  followups: { id: string; case_no: string; sent_at: string; valid_until: string; supply_amount: number; customer_name: string; customer_id: string }[];
  kpis: KpiValue[];
  quality: { passed: number; failed: number };
  loadNext: { stage: string; sec: number }[];
  furnaceCapacitySecPerDay: number;
  sampleClass: string;
}

export default function TodayPage() {
  const glass = useGlass();
  const { me } = useSession();
  const q = useQuery<Dash>("ax.dashboard", {});
  const priceOk = me?.role !== "production";
  const { simple } = useView();
  return (
    <div data-nav-scope>
      <PageHead kicker={day(q.data?.today ?? null)} right={<AiButton actionId="AX_TODAY_BRIEFING" />} title={`${me?.name ?? ""}님, 오늘 처리할 일입니다`} sub={simple ? "지금 할 일과 핵심 숫자만 먼저 보여줍니다. 나머지는 ‘전체 현황 보기’에 있습니다." : "숫자를 누르면 해당 목록으로 이동합니다. 모든 수치는 이 시스템에 기록된 데이터로 계산합니다."} />
      <Q q={q} rows={8}>
        {(d) => (
          <div className="space-y-5">
            {/* 긴 대시보드 목차 (휴대폰 기본 보기에서 특히 김) — 이 묶음의 직계 자식이어야 상단에 붙는다 */}
            <SectionNav topLabel="맨 위" />
            <TopActions rows={d.topActions} />
            <SimpleOnly>
              <SimpleToday d={d} priceOk={priceOk} />
            </SimpleOnly>
            <Disclose label="전체 현황 보기" hint="처리할 일 6종 · 거래처 요청 접수함 · 확인 신호 · 견적 판단 대기 · 납기 · 공정 부하 · 매출 · 핵심 지표" reveals={["today-queue", "today-insights", "inbox"]} testid="today-more">
            <section data-tour="today-queue" aria-label="처리할 일" data-nav-label="처리할 일" className="rise grid grid-cols-2 gap-3 @2xl/main:grid-cols-3 @5xl/main:grid-cols-6">
              {priceOk && <Stat label="견적 판단 대기" value={d.queue.rfqPending} sub={d.queue.blocked ? `제조 불가 ${d.queue.blocked}건 포함` : "접수·검토·변경 요청"} tone={d.queue.rfqPending ? "warn" : undefined} href="/ax/quotes?status=open" testid="q-rfq" />}
              {priceOk && <Stat label="회신 기다리는 견적" value={d.queue.quotesOpen} sub={d.queue.shipPassed ? `출하일 지남 ${d.queue.shipPassed}건 — 새 출하일로 다시 견적` : "발송 후 거래처 결정 대기"} tone={d.queue.shipPassed ? "warn" : undefined} href="/ax/quotes?status=QUOTED" testid="q-quotes-open" />}
              <Stat label="계획 전 주문" value={d.queue.toPlan} sub="발주 확정 · 생산계획 필요" tone={d.queue.toPlan ? "warn" : undefined} href="/ax/production" testid="q-toplan" />
              <Stat label="작업 지시 · 강화로 대기" value={`${d.queue.plansReleased} · ${d.queue.loadsPlanned}`} sub="재단 대기 계획 · 적재 대기 로드" href="/ax/production" />
              <Stat label="재작업" value={d.queue.reworkOpen} sub="검사 불합격 처리 대기" tone={d.queue.reworkOpen ? "bad" : undefined} href="/ax/quality" />
              <Stat label="출하 대기" value={d.queue.readyToShip} sub={priceOk ? `미청구 ${d.queue.unbilled} · 연체 ${d.queue.overdue}` : "검사 합격 · 출하 가능"} tone={d.queue.overdue ? "bad" : undefined} href="/ax/finance" />
            </section>

            {priceOk && <InboxSection rows={d.inbox} overdue={d.queue.overdueReplies ?? 0} />}

            {d.insights.length > 0 && (
              <Section title="확인이 필요한 신호" sub="규칙·통계·최적화 계산 결과입니다 (학습된 AI 모델이 아닙니다). 근거를 함께 표시합니다." tour="today-insights">
                <ul className="grid gap-2.5 @3xl/main:grid-cols-2">
                  {d.insights.map((it, i) => (
                    <li key={i}>
                      <Link href={it.route} className={cx("hov hov-lift press flex h-full gap-3 rounded-2xl border p-3.5", it.level === "risk" ? "border-bad/25 bg-bad-soft/50" : it.level === "warn" ? "border-warn/25 bg-warn-soft/50" : "border-line bg-surface-2")}>
                        <span className={cx("mt-0.5 shrink-0", it.level === "risk" ? "text-bad" : it.level === "warn" ? "text-warn" : "text-info")}>{it.level === "risk" ? <Siren size={19} /> : it.level === "warn" ? <AlertTriangle size={19} /> : <Info size={19} />}</span>
                        <span className="min-w-0">
                          <span className="block text-[0.9rem] font-bold text-ink">{it.title}</span>
                          <span className="mt-0.5 block text-[0.8rem] text-ink-2">{it.detail}</span>
                          <span className="mt-1.5 block text-[0.68rem] font-semibold text-ink-3">근거 · {it.basis}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </Section>
            )}

            <div className="grid gap-5 @5xl/main:grid-cols-[1.35fr_1fr]">
              {priceOk ? (
                <Section title="견적 판단 대기" sub="접수 즉시 계산된 결과 — 열어서 근거를 확인하고 승인·발송하세요" right={<Link href="/ax/quotes" className="hov text-[0.8rem] font-semibold text-tink hover:underline">전체 보기</Link>}>
                  {d.pendingQuotes.length === 0 ? (
                    <Empty title="판단할 견적이 없습니다." />
                  ) : (
                    <>
                    {/* 좁은 화면: 같은 내용을 카드로 (표의 사건번호가 두 줄로 깨지지 않게) */}
                    <ul className="-mx-5 divide-y divide-line border-t border-line @2xl/main:hidden" data-testid="pending-cards">
                      {d.pendingQuotes.map((p) => (
                        <li key={p.rfq_id}>
                          <Link href={`/ax/quotes/${p.rfq_id}`} className="hov hov-row press block px-5 py-3">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="num whitespace-nowrap rounded-md bg-surface-2 px-1.5 py-0.5 text-[0.74rem] font-bold text-ink-2">{p.case_no}</span>
                              <b className="min-w-0 truncate">{p.customer_name}</b>
                              <SB map={VERDICT} v={p.verdict} />
                            </span>
                            <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8rem] text-ink-3">
                              {p.verdict !== "BLOCKED" && <span className="num font-bold text-ink">{won(p.supply_amount)}</span>}
                              {p.verdict !== "BLOCKED" && <GradeBadge g={p.margin_grade} />}
                              <span className="num">출하 {day(p.ship_date)}</span>
                              {p.requested_date && p.ship_date > p.requested_date && <Badge tone="warn">희망일 초과</Badge>}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                    <TableWrap className="hidden @2xl/main:block">
                      <table className="tbl min-w-[640px]">
                        <thead>
                          <tr>
                            <th>사건</th>
                            <th>거래처</th>
                            <th>판정</th>
                            <th className="text-right">추천 공급가</th>
                            <th className="text-right">마진 등급</th>
                            <th>출하 가능</th>
                          </tr>
                        </thead>
                        <tbody>
                          {d.pendingQuotes.map((p) => (
                            <tr key={p.rfq_id} className="hov-row">
                              <td>
                                <CaseNo v={p.case_no} href={`/ax/quotes/${p.rfq_id}`} />
                              </td>
                              <td className="font-semibold">
                                <Link href={`/ax/quotes/${p.rfq_id}`} className="hover:underline">
                                  {p.customer_name}
                                </Link>
                              </td>
                              <td>
                                <SB map={VERDICT} v={p.verdict} />
                              </td>
                              <td className="num text-right">{p.verdict === "BLOCKED" ? "—" : won(p.supply_amount)}</td>
                              <td className="text-right">{p.verdict === "BLOCKED" ? "—" : <GradeBadge g={p.margin_grade} />}</td>
                              <td className="num">
                                {day(p.ship_date)}
                                {p.requested_date && p.ship_date > p.requested_date && <Badge tone="warn" className="ml-1">희망일 초과</Badge>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </TableWrap>
                    </>
                  )}
                </Section>
              ) : (
                <Section title="다가오는 납기 (7일)" sub="약속 출하일 기준">
                  <DueList rows={d.dueSoon} />
                </Section>
              )}
              <Section title="납기 지연 위험" sub="지금부터 남은 작업을 진행할 때 약속일을 넘기는 주문 (설비 가용시간으로 매번 다시 계산)">
                {d.lateRisk.length === 0 ? (
                  <Empty title="지연 위험 주문이 없습니다." />
                ) : (
                  <ul className="divide-y divide-line">
                    {d.lateRisk.map((o) => (
                      <li key={o.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <p className="text-[0.88rem] font-semibold">
                            <CaseNo v={o.case_no} href={`/ax/orders/${o.id}`} /> {o.customer_name}
                          </p>
                          <p className="text-[0.74rem] text-ink-3">
                            약속 {day(o.promised_date)} → {o.no_sheet > 0 ? <b className="text-bad">맞는 원판 규격이 없어 출하일 계산 불가</b> : <>예상 <b className="text-bad">{day(o.forecast_ship)}</b> ({o.late_days}일 늦음)</>}
                          </p>
                          {o.late_fee !== undefined && <p className="num text-[0.74rem] text-ink-2">{o.late_fee === null ? "지체상금 조건 미입력" : o.late_fee === 0 ? "지체상금 없음" : `예상 지체상금 ${won(o.late_fee)}`}</p>}
                        </div>
                        <Link href={`/ax/production?rush=${o.id}`} className="hov press inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[0.78rem] font-semibold text-tink hover:bg-active-soft">
                          영향 보기 <ArrowRight size={14} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {d.lateSum.count > 0 && (
                  <p className="num mt-2 border-t border-line pt-2 text-[0.76rem] text-ink-3" data-testid="late-sum">
                    전체 {d.lateSum.count}건{d.lateSum.count > d.lateRisk.length && ` 중 약속일이 이른 ${d.lateRisk.length}건`}
                    {d.lateSum.fee !== undefined && (d.lateSum.feeUnknown === d.lateSum.count ? " · 지체상금 조건이 입력된 거래처 없음" : ` · 예상 지체상금 합계 ${won(d.lateSum.fee)}${d.lateSum.feeUnknown ? ` (조건 미입력 ${d.lateSum.feeUnknown}건 제외)` : ""}`)}
                    {!!d.lateSum.fee && <span className="mt-0.5 block text-[0.72rem]">{LATE_FEE_NOTE}</span>}
                  </p>
                )}
              </Section>
            </div>

            <div className="grid gap-5 @3xl/main:grid-cols-3">
              <Section title="공정 부하 (앞으로 7일)" sub="저장된 생산 일정 기준 · 강화로 하루 가용시간 대비">
                <HBars
                  items={d.loadNext.map((l) => ({ label: STAGE_LABEL[l.stage] ?? l.stage, value: Math.round(l.sec / 3600), sub: l.stage === "TEMPER" ? `/ 하루 ${Math.round(d.furnaceCapacitySecPerDay / 3600)}시간` : undefined }))}
                  unit="시간"
                />
              </Section>
              <Section title="재사용 잔재" sub="재고에 있는 잔재 (재질별)">
                <HBars items={d.remnants.map((r) => ({ label: glass.name(r.materialId), value: Math.round(r.area * 10) / 10, sub: `${r.n}장` }))} unit="㎡" tone="ok" />
              </Section>
              <Section title="최근 30일 검사" sub="합격 / 불합격 수량">
                <div className="flex items-end gap-6">
                  <div>
                    <p className="num text-[1.6rem] font-extrabold">{d.quality.passed}</p>
                    <p className="text-[0.74rem] text-ink-3">합격</p>
                  </div>
                  <div>
                    <p className={cx("num text-[1.6rem] font-extrabold", d.quality.failed ? "text-bad" : "")}>{d.quality.failed}</p>
                    <p className="text-[0.74rem] text-ink-3">불합격</p>
                  </div>
                  <div>
                    <p className="num text-[1.6rem] font-extrabold">{d.quality.passed + d.quality.failed ? pct(d.quality.failed / (d.quality.passed + d.quality.failed)) : "—"}</p>
                    <p className="text-[0.74rem] text-ink-3">불량률</p>
                  </div>
                </div>
              </Section>
            </div>

            {priceOk && (
              <div className="grid gap-5 @3xl/main:grid-cols-[1.2fr_1fr]">
                <Section title="월별 출하 매출" sub="출하 기준 공급가 합계 (청구·입금과 별도)">
                  <VBars items={[...d.revenue].reverse().map((r) => ({ label: r.month.slice(2), value: r.revenue }))} format={(v) => man(v)} />
                </Section>
                <Section title="매출 기회" sub="재주문 주기 기반 (통계) · 회신 대기 견적">
                  <ul className="divide-y divide-line">
                    {d.opportunities.map((o) => (
                      <li key={o.customerId} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <Link href={`/ax/customers/${o.customerId}`} className="truncate text-[0.86rem] font-semibold hover:underline">
                            {o.name}
                          </Link>
                          <p className="text-[0.72rem] text-ink-3">
                            평균 {o.avgDays}일 주기 · 마지막 {day(o.lastDate)} · 평균 {man(o.avgAmount)}
                          </p>
                        </div>
                        {o.due ? <Badge tone="warn">재주문 시점</Badge> : o.hasOpen ? <Badge tone="info">진행 중 요청</Badge> : <Badge>예상 {day(o.nextDate)}</Badge>}
                      </li>
                    ))}
                    {d.followups.map((f) => (
                      <li key={f.id} className="flex items-center justify-between gap-2 py-2">
                        <div className="min-w-0">
                          <p className="truncate text-[0.86rem] font-semibold">
                            <CaseNo v={f.case_no} /> {f.customer_name}
                          </p>
                          <p className="text-[0.72rem] text-ink-3">
                            견적 발송 {day(f.sent_at)} · 유효 {day(f.valid_until)} · {won(f.supply_amount)}
                          </p>
                        </div>
                        <Badge tone={f.valid_until < d.today ? "bad" : "theme"}>{f.valid_until < d.today ? "만료" : "회신 대기"}</Badge>
                      </li>
                    ))}
                    {!d.opportunities.length && !d.followups.length && <Empty title="표시할 기회가 없습니다." />}
                  </ul>
                </Section>
              </div>
            )}

            {priceOk && <DueSoonCard rows={d.dueSoon} />}

            <Card className="p-5">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
                <div>
                  <h2 className="text-[1.02rem] font-bold">핵심 지표 (최근 90일)</h2>
                  <p className="text-[0.78rem] text-ink-3">정의·표본·제외 기준은 실증·성과 화면에 있습니다. {d.sampleClass === "DEMO" && "이 배포의 수치는 데모 데이터입니다."}</p>
                </div>
                <Link href="/ax/evidence" className="hov text-[0.8rem] font-semibold text-tink hover:underline">
                  지표 정의 보기
                </Link>
              </div>
              <div className="grid gap-3 @2xl/main:grid-cols-2 @3xl/main:grid-cols-4">
                {d.kpis.map((k) => (
                  <KpiCard key={k.key} k={k} />
                ))}
              </div>
            </Card>
            </Disclose>
          </div>
        )}
      </Q>
    </div>
  );
}

/** 간편하게 보기: 핵심 숫자 4개 + 놓치면 안 되는 경고(접지 않음) — 전체 내용은 '전체 현황 보기'에 그대로 있다 */
function SimpleToday({ d, priceOk }: { d: Dash; priceOk: boolean }) {
  const q = d.queue;
  const cards = priceOk
    ? [
        { label: "견적 판단 대기", value: q.rfqPending, sub: q.blocked ? `제조 불가 ${q.blocked}건 포함` : "열어서 승인·발송", href: "/ax/quotes?status=open", tone: q.rfqPending ? "warn" : undefined },
        { label: "계획 전 주문", value: q.toPlan, sub: "생산계획 필요", href: "/ax/production", tone: q.toPlan ? "warn" : undefined },
        { label: "재작업", value: q.reworkOpen, sub: "불합격 처리 대기", href: "/ax/quality", tone: q.reworkOpen ? "bad" : undefined },
        { label: "출하 대기", value: q.readyToShip, sub: `미청구 ${q.unbilled} · 연체 ${q.overdue}`, href: "/ax/finance", tone: q.overdue ? "bad" : undefined },
      ]
    : [
        { label: "계획 전 주문", value: q.toPlan, sub: "생산계획 필요", href: "/ax/production", tone: q.toPlan ? "warn" : undefined },
        { label: "작업 지시 · 강화로", value: `${q.plansReleased} · ${q.loadsPlanned}`, sub: "재단 대기 · 적재 대기", href: "/ax/production", tone: undefined },
        { label: "재작업", value: q.reworkOpen, sub: "불합격 처리 대기", href: "/ax/quality", tone: q.reworkOpen ? "bad" : undefined },
        { label: "출하 대기", value: q.readyToShip, sub: "검사 합격 · 출하 가능", href: "/ax/finance", tone: undefined },
      ];
  // 간편 보기에서도 경고(위험·주의)는 접지 않는다 — 납기 지연·불량률 등 (정보성 제안만 '전체 현황'으로)
  const risks = d.insights.filter((i) => i.level === "risk" || i.level === "warn").sort((a, b) => (a.level === "risk" ? 0 : 1) - (b.level === "risk" ? 0 : 1));
  const overdue = priceOk ? (q.overdueReplies ?? 0) : 0;
  return (
    <div className="space-y-3" data-testid="simple-today">
      {overdue > 0 && (
        <button
          type="button"
          onClick={() => {
            revealTarget("inbox");
            setTimeout(() => document.querySelector("[data-testid=inbox]")?.scrollIntoView({ block: "center", behavior: "smooth" }), 120);
          }}
          className="hov press flex min-h-[48px] w-full items-center gap-2.5 rounded-[var(--radius-card)] border border-bad/30 bg-bad-soft/60 px-4 py-3 text-left"
          data-testid="simple-overdue"
        >
          <Siren size={18} className="shrink-0 text-bad" aria-hidden />
          <span className="min-w-0 flex-1 text-[0.88rem] font-bold text-ink">회신 기한이 지난 거래처 요청 {overdue}건</span>
          <span className="shrink-0 text-[0.78rem] font-semibold text-bad">접수함 열기</span>
        </button>
      )}
      <section aria-label="핵심 숫자" className="grid grid-cols-2 gap-3 @5xl/main:grid-cols-4">
        {cards.map((c) => (
          <Stat key={c.label} label={c.label} value={c.value} sub={c.sub} href={c.href} tone={c.tone as "warn" | "bad" | undefined} />
        ))}
      </section>
      {risks.map((it, i) => (
        <Link key={i} href={it.route} className={cx("hov press flex gap-3 rounded-[var(--radius-card)] border p-3.5", it.level === "risk" ? "border-bad/25 bg-bad-soft/50" : "border-warn/25 bg-warn-soft/50")} data-testid="simple-risk">
          {it.level === "risk" ? <Siren size={18} className="mt-0.5 shrink-0 text-bad" aria-hidden /> : <AlertTriangle size={18} className="mt-0.5 shrink-0 text-warn" aria-hidden />}
          <span className="min-w-0">
            <span className="block text-[0.9rem] font-bold text-ink">{it.title}</span>
            <span className="mt-0.5 block text-[0.8rem] text-ink-2">{it.detail}</span>
            <span className="mt-0.5 block text-[0.68rem] font-semibold text-ink-3">근거 · {it.basis}</span>
          </span>
        </Link>
      ))}
    </div>
  );
}

function DueList({ rows }: { rows: Dash["dueSoon"] }) {
  if (!rows.length) return <Empty title="7일 안에 약속된 출하가 없습니다." />;
  return (
    <ul className="divide-y divide-line">
      {rows.map((o) => (
        <li key={o.id} className="flex items-center justify-between gap-2 py-2.5">
          <div className="min-w-0">
            <p className="truncate text-[0.86rem] font-semibold">
              <CaseNo v={o.case_no} href={`/ax/orders/${o.id}`} /> {o.customer_name}
            </p>
            <p className="text-[0.72rem] text-ink-3">
              약속 {day(o.promised_date)} · 예상 {o.forecast_ship ? day(o.forecast_ship) : "보류 중"}
            </p>
          </div>
          <Badge tone={ORDER_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status as keyof typeof ORDER_STATUS_LABEL] ?? o.status}</Badge>
        </li>
      ))}
    </ul>
  );
}

function DueSoonCard({ rows }: { rows: Dash["dueSoon"] }) {
  return (
    <Section title="다가오는 납기 (7일)" sub="약속 출하일 기준">
      <DueList rows={rows} />
    </Section>
  );
}

/** 지금 먼저 할 일 (최대 3) — AX 코치와 같은 후보 계산 · 실제 처리 이벤트가 있어야 코치에서 완료로 기록 */
function TopActions({ rows }: { rows: Dash["topActions"] }) {
  if (!rows.length) return null;
  return (
    <section aria-label="지금 먼저 할 일" data-nav-label="지금 할 일" className="rise rounded-[var(--radius-card)] border border-active/25 bg-active-soft/40 p-3.5" data-testid="top-actions">
      <div className="mb-2 flex items-center gap-2 text-[0.82rem] font-bold text-tink">
        <Target size={16} aria-hidden /> 지금 먼저 할 일
        <Link href="/ax/coach" className="hov ml-auto text-[0.76rem] font-semibold text-tink hover:underline">
          AX 코치에서 시작
        </Link>
      </div>
      <ol className="grid gap-2 @3xl/main:grid-cols-3">
        {rows.map((a, i) => (
          <li key={i}>
            <Link href={a.route} className="hov hov-lift press flex h-full min-h-[48px] gap-2.5 rounded-xl border border-line bg-surface p-3">
              <span className="num grid size-6 shrink-0 place-items-center rounded-full bg-cta text-[0.74rem] font-bold text-white">{i + 1}</span>
              <span className="min-w-0">
                <span className="block text-[0.86rem] font-bold leading-snug text-ink">{a.title}</span>
                <span className="mt-0.5 block text-[0.74rem] text-ink-3">{a.reason}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** 거래처 요청 접수함 — 회신 기다리는 요청·문의 (담당자·회신 기한·다음 행동) */
function InboxSection({ rows, overdue }: { rows: InboxRow[]; overdue: number }) {
  const [mine, setMine] = useState(false);
  const list = mine ? rows.filter((r) => r.mine) : rows;
  return (
    <Section
      title="거래처 요청 접수함"
      sub="거래처가 보낸 요청은 접수 즉시 담당자와 회신 기한(업무시간)이 정해집니다."
      right={
        <div className="flex items-center gap-2">
          {overdue > 0 && <Badge tone="bad">기한 지남 {overdue}</Badge>}
          <button type="button" onClick={() => setMine(!mine)} aria-pressed={mine} className={cx("hov press min-h-[36px] rounded-lg border px-2.5 text-[0.78rem] font-semibold", mine ? "border-active bg-active-soft text-tink" : "border-line text-ink-2")} data-testid="inbox-mine">
            내 담당만
          </button>
        </div>
      }
    >
      {list.length === 0 ? (
        <Empty title={mine ? "내가 담당한 대기 요청이 없습니다." : "회신을 기다리는 요청이 없습니다."} icon={<Inbox size={26} />} />
      ) : (
        <ul className="divide-y divide-line" data-testid="inbox">
          {list.slice(0, 8).map((r) => (
            <li key={`${r.kind}-${r.id}`}>
              <Link href={r.route} className="hov hov-row flex min-h-[48px] flex-wrap items-center gap-x-3 gap-y-1.5 py-3 @2xl/main:py-2.5" data-testid="inbox-row">
                <Badge tone={r.kind === "RFQ" ? "info" : "neutral"}>{r.kind === "RFQ" ? "견적 요청" : "문의"}</Badge>
                {/* 좁은 화면: 종류·기한을 첫 줄에, 제목은 아래 줄 전체 폭으로 (한 단어씩 세로로 쪼개지던 결함) */}
                <span className="order-3 w-full min-w-0 @2xl/main:order-none @2xl/main:w-auto @2xl/main:flex-1">
                  <span className="block text-[0.88rem] font-semibold @2xl/main:truncate">
                    {r.case_no && <span className="num mr-1 text-ink-3">{r.case_no}</span>}
                    {r.customer_name} · {r.title}
                  </span>
                  <span className="block text-[0.74rem] text-ink-3">
                    다음: <b className="text-ink-2">{r.next.label}</b> · 담당 {r.assignee_name ?? "미지정"}
                  </span>
                </span>
                <span className="ml-auto flex items-center gap-2 @2xl/main:ml-0">
                  <DueBadge at={r.reply_due_at} state={r.dueState} />
                  <ArrowRight size={15} className="text-ink-3" aria-hidden />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
