"use client";
/** 견적 상세 — 판단 근거 확인 → 조정 → 승인·발송 → (거래처) 수락 → 발주 확정. 제조 불가(BLOCK)는 승인 버튼이 없다(서버도 거부). */
import { dayText } from "@/lib/shared/dateText";
import Link from "next/link";
import type { FeeChange } from "@/lib/engine/lateFee";
import { useGlass } from "@/lib/client/glass";
import { useFreshOpen } from "@/lib/client/freshOpen";
import { use, useMemo, useState } from "react";
import { ArrowRight, Calculator, FileDown, PencilLine, Printer, Send, ShieldX } from "lucide-react";
import type { QuoteResult } from "@/lib/engine/quoteEngine";
import { movedText } from "@/lib/client/moved";
import { useCommand, useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { CHANNEL_LABEL, EDGE_LABEL, INTERLAYER_LABEL, PROCESS_LABEL, PRODUCT_LABEL, QUOTE_STATUS, RFQ_STATUS, ORDER_STATUS_LABEL } from "@/lib/client/labels";
import { day, dt, pct, won } from "@/lib/client/format";
import { CaseNo, CaseTimeline, DueBadge, GradeBadge, Q, SB, Section, type EventRow } from "@/components/common";
import { CmdButton, ReasonButton } from "@/components/actions";
import { CalcSteps, CostMergeCard, DecisionCard, FurnaceScheduleCard, NestingCard, PriceCard } from "@/components/quote/QuoteAnalysis";
import { FixCautions, FixChanges, type Offer } from "@/components/quote/FixOffer";
import { lineTitle } from "@/lib/engine/specFix";
import { marginGradeOf } from "@/lib/engine/salesView";
import { Modal, useToast } from "@/components/ui/overlay";
import { Badge, Button, Card, ErrorBox, Field, Input, KV, LinkButton, Notice, PageHead, Select, Textarea, Toggle, cx } from "@/components/ui/ui";
import { Disclose, StepBar } from "@/components/view";
import { SectionNav } from "@/components/SectionNav";
import { AiButton } from "@/components/ai/AiAction";
import { usePageCrumb } from "@/components/shell/crumb";
import { CustomerHistoryCard, type CustomerHistory } from "@/components/quote/CustomerMargins";

/** 견적 업무 단계 — 접수 → 판단·승인 → 발송 → 거래처 결정 → 발주 (현재 단계는 서버 상태로만 정한다) */
const QUOTE_STEPS = ["접수", "판단·승인", "발송", "거래처 결정", "발주"];
function quoteStep(d: { rfq: { status: string }; quotes: { status: string }[]; order: unknown }): number {
  const latest = d.quotes[0]?.status;
  if (d.order || d.rfq.status === "CONVERTED") return QUOTE_STEPS.length;
  if (d.rfq.status === "QUOTED" || latest === "SENT" || latest === "ACCEPTED") return 3;
  if (latest === "APPROVED") return 2;
  return 1;
}

interface Detail {
  routing: { assigneeId: string | null; assigneeName: string | null; replyDueAt: string | null; dueState: string; next: { key: string; label: string; side: string } };
  staff: { id: string; name: string; role: string }[];
  rfq: Record<string, unknown> & { offered_fix?: Offer | null; id: string; case_no: string; status: string; version: number; customer_name: string; customer_id: string; channel: string; site_name: string; ship_to: string; requested_date: string | null; target_price: number | null; include_delivery: boolean; note: string; decline_reason: string; created_at: string; submitted_by_name: string | null };
  lines: { line_no: number; label: string; kind: string; plies: { materialId: string; process: string }[]; interlayer: string | null; width_mm: number; height_mm: number; qty: number; edge: string; holes: unknown[]; notches: number; cutouts: number; rotation_allowed: boolean; note: string }[];
  files: { id: string; name: string; size: number; from_source?: boolean }[];
  quotes: { id: string; status: string; revision: number; supply_amount: number | null; vat: number | null; total: number | null; valid_until: string; ship_date: string; customer_note: string; sent_at: string | null; created_at: string; version: number; created_by_name: string | null; approved_by_name: string | null; decision_note: string }[];
  quoteLines: { line_no: number; description: string; qty: number; area_m2: number; unit_price: number; amount: number }[];
  lateFee?: FeeChange | null;
  /** 이 거래처의 지난 정산 — 대표에게만 온다 */
  history?: CustomerHistory | null;
  costing: { scope?: "SALES"; verdict: string; est_cost?: number; est_margin_rate?: number; recommended_price: number; floor_price: number; override: { reason: string; byName: string; adjusted: number; marginRate: number; belowFloor: boolean } | null; result: QuoteResult; created_at: string } | null;
  order: { id: string; status: string; case_no: string; promised_date: string | null } | null;
  events: EventRow[];
  canPrice: boolean;
  /** 발송한 견적의 출하 가능일이 이미 지남 — 그대로는 발주 불가 (서버 판정 · 한국 날짜) */
  shipPassed?: boolean;
  /** 제작 불가 회신의 대안 사양으로 이어진 요청 (앞·뒤) */
  source: { id: string; case_no: string; changed: boolean } | null;
  followUp: { id: string; case_no: string } | null;
}
interface Cfg {
  config: { furnace: { bedWidthMm: number; bedLengthMm: number } };
}

/** 거래처가 품목에 적은 메모 — 가공처럼 원가에 영향을 줄 수 있는 말인데 입력된 가공이 없으면 확인을 부탁한다 (글자 규칙) */
function LineNote({ note, processed }: { note: string; processed: boolean }) {
  const maybeWork = !processed && /구멍|타공|홀|노치|따내기|모따기|코너|경첩|힌지|Ø/i.test(note);
  return (
    <p className="mt-0.5 wrap-any text-[0.8rem] font-semibold text-ink-2" data-testid="line-note">
      메모: {note}
      {maybeWork && <span className="ml-1.5 text-warn">— 견적에 가공이 들어 있지 않습니다. 도면을 확인해 주세요</span>}
    </p>
  );
}

export default function QuoteDetailPage({ params }: { params: Promise<{ rfqId: string }> }) {
  const glass = useGlass();
  const { rfqId } = use(params);
  const q = useQuery<Detail>("rfq.detail", { rfqId });
  const cfg = useQuery<Cfg>("settings.get", {});
  const { me } = useSession();
  const biz = me?.role === "ceo" || me?.role === "office";
  usePageCrumb(q.data ? `견적 ${q.data.rfq.case_no}` : null);
  return (
    <Q q={q} rows={10}>
      {(d) => {
        const latest = d.quotes[0];
        const r = d.costing?.result;
        return (
          <div data-nav-scope>
            <PageHead
              kicker={
                <span className="inline-flex flex-wrap items-center gap-2">
                  <Link href="/ax/quotes" className="hover:underline">
                    견적·수주
                  </Link>
                  <span aria-hidden>›</span> <CaseNo v={d.rfq.case_no} /> <SB map={RFQ_STATUS} v={d.rfq.status} />
                  {latest && <SB map={QUOTE_STATUS} v={latest.status} />}
                </span>
              }
              title={`${d.rfq.customer_name}${d.rfq.site_name ? ` · ${d.rfq.site_name}` : ""}`}
              sub={`${CHANNEL_LABEL[d.rfq.channel] ?? d.rfq.channel} 접수 ${dt(d.rfq.created_at)}${d.rfq.submitted_by_name ? ` · ${d.rfq.submitted_by_name}` : ""}${latest ? ` · 견적 ${latest.revision}차` : ""}`}
              right={
                biz && (
                  <>
                    <AiButton actionId="QUOTE_DECISION_ANALYSIS" targetId={d.rfq.id} />
                    {latest && (latest.supply_amount ?? 0) > 0 && (
                      <LinkButton href={`/ax/quotes/${d.rfq.id}/print/${latest.id}`} icon={<Printer size={16} />} testid="quote-print">
                        견적서
                      </LinkButton>
                    )}
                    <Actions d={d} />
                  </>
                )
              }
            />
            {d.order && (
              <Notice tone="ok" title={`발주 확정 — ${ORDER_STATUS_LABEL[d.order.status as keyof typeof ORDER_STATUS_LABEL] ?? d.order.status}`}>
                약속 출하일 {day(d.order.promised_date)} ·{" "}
                <Link href={`/ax/orders/${d.order.id}`} className="font-semibold underline">
                  주문 진행 보기
                </Link>
              </Notice>
            )}
            {d.source && (
              <p className="mt-1 text-[0.84rem] text-ink-3" data-testid="fix-source">
                <Link href={`/ax/quotes/${d.source.id}`} className="num inline-flex min-h-[44px] items-center font-semibold text-tink underline">
                  {d.source.case_no}
                </Link>{" "}
                {d.source.changed ? "제작 불가 회신을 받고 거래처가 사양을 고쳐 다시 보낸 요청입니다." : "제작 불가 회신의 대안 사양으로 다시 들어온 요청입니다."}
              </p>
            )}
            {d.rfq.status === "DECLINED" && (
              <Notice tone="bad" title={d.rfq.offered_fix ? "제작 불가 — 대안 사양과 함께 회신함" : "제작 불가로 회신함"}>
                <p className="whitespace-pre-line wrap-any">{d.rfq.decline_reason}</p>
                {d.rfq.offered_fix && (
                  <div className="mt-3 text-ink" data-testid="sent-offer">
                    <p className="mb-1 text-[0.82rem] font-bold">거래처에 보낸 대안</p>
                    <FixChanges changes={d.rfq.offered_fix.changes} />
                    <FixCautions items={d.rfq.offered_fix.cautions} />
                    <div className="mt-3">
                      {d.followUp ? (
                        <LinkButton href={`/ax/quotes/${d.followUp.id}`} testid="fix-followup">
                          다시 들어온 요청 {d.followUp.case_no} 보기
                        </LinkButton>
                      ) : biz ? (
                        <LinkButton href={`/ax/quotes/new?fix=${d.rfq.id}`} testid="fix-by-phone">
                          전화로 동의받음 — 바꾼 사양으로 요청 입력
                        </LinkButton>
                      ) : null}
                    </div>
                  </div>
                )}
              </Notice>
            )}
            {d.shipPassed && latest && (
              <div className="mt-3" data-testid="quote-ship-passed-notice">
                {latest.status === "DRAFT" || latest.status === "APPROVED" ? (
                  <Notice tone="warn" title={`계산된 출하 가능일(${day(latest.ship_date)})이 지났습니다 — 이대로는 승인·발송할 수 없습니다`}>
                    {biz ? "'다시 계산'으로 지금 재고·일정의 출하일을 계산한 뒤 승인·발송하세요. 받자마자 발주할 수 없는 견적을 보내지 않도록 막아 두었습니다." : "대표·사무실이 다시 계산해야 합니다."}
                  </Notice>
                ) : (
                  <Notice tone="warn" title={`출하 가능일(${day(latest.ship_date)})이 지났습니다 — 이 견적으로는 발주할 수 없습니다`}>
                    지난 날짜를 약속 출하일로 만들지 않도록 거래처 포털에서도 발주가 막혀 있습니다. {biz ? "'새 출하일로 다시 견적'을 누르면 지금 재고·일정으로 다시 계산한 새 차수가 만들어집니다 (이전 금액 조정은 이어지지 않으니 확인하세요). 확인한 뒤 승인·발송하세요." : "대표·사무실이 새 출하일로 다시 견적해야 합니다."}
                  </Notice>
                )}
              </div>
            )}
            {!["DECLINED", "WITHDRAWN", "EXPIRED"].includes(d.rfq.status) && (
              <div className="mt-3">
                <StepBar steps={QUOTE_STEPS} current={quoteStep(d)} label="견적 진행 단계" testid="quote-steps" />
              </div>
            )}
            {/* 목차는 긴 화면 전체(data-nav-scope)의 직계 자식이어야 상단에 붙어 있다 (sticky) */}
            <SectionNav className="mt-3" />
            <div className="mt-3 grid gap-5 @3xl/main:grid-cols-[minmax(0,1fr)_300px] @3xl/main:grid-rows-[auto_1fr] @5xl/main:grid-cols-[minmax(0,1fr)_340px]">
              <div className="@container min-w-0 space-y-5">
                {!d.canPrice && <Notice tone="info" title="생산 담당 화면">판매가·원가·마진은 대표·사무실만 볼 수 있습니다 (서버에서 제외됨).</Notice>}
                {r && (
                  <>
                    <DecisionCard r={r} override={d.costing?.override} />
                    {r.decision.verdict !== "BLOCKED" && <PriceCard r={r} />}
                    {d.history && <CustomerHistoryCard h={d.history} customerId={d.rfq.customer_id} customerName={d.rfq.customer_name} />}
                    {r.decision.verdict !== "BLOCKED" && (
                    <Disclose label="상세 계산 보기" hint="단독 vs 통합 생산 원가 · 원판 배치 · 강화로 일정 · 계산 단계" testid="quote-more" reveals={["plan-layout"]}>
                      <CostMergeCard r={r} />
                      <NestingCard r={r} />
                      <FurnaceScheduleCard r={r} fee={d.lateFee} bed={cfg.data ? { w: cfg.data.config.furnace.bedWidthMm, l: cfg.data.config.furnace.bedLengthMm } : undefined} />
                      <CalcSteps r={r} />
                    </Disclose>
                    )}
                  </>
                )}
                {d.canPrice && !r && (
                  <Card className="p-5">
                    <p className="font-semibold">아직 계산된 견적이 없습니다.</p>
                    <p className="mt-1 text-[0.84rem] text-ink-3">자동 접수 계산이 실패했거나 요청이 수정되었습니다. 오른쪽 위 &lsquo;다시 계산&rsquo;을 누르세요.</p>
                  </Card>
                )}
              </div>
              <div className="min-w-0 space-y-5 @3xl/main:row-span-2">
                <RoutingCard d={d} canEdit={biz} />
                <Section navLabel="요청 내용" title="요청 내용" sub={`희망 출하 ${day(d.rfq.requested_date)} · ${d.rfq.include_delivery ? "배송 포함" : "거래처 직접 수령"}${d.files.length ? ` · 첨부 ${d.files.length}개` : ""}`}>
                  <KV
                    cols={1}
                    items={[
                      ["납품지", d.rfq.ship_to || "—"],
                      ["희망 출하일", day(d.rfq.requested_date)],
                      ...(d.canPrice ? ([["희망 금액", d.rfq.target_price ? won(d.rfq.target_price) : "—"]] as [string, string][]) : []),
                      ["배송", d.rfq.include_delivery ? "포함" : "거래처 직접 수령"],
                      ["메모", d.rfq.note || "—"],
                    ]}
                  />
                  {d.files.length > 0 && (
                    <ul className="mt-3 space-y-1">
                      {d.files.map((f) => (
                        <li key={f.id}>
                          <a href={`/api/files/${f.id}`} className="hov inline-flex items-center gap-1.5 rounded-lg px-1 text-[0.82rem] font-semibold text-tink hover:underline">
                            <FileDown size={15} aria-hidden /> {f.name}
                            {f.from_source && <span className="font-normal text-ink-3">(이전 요청)</span>}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section primary navLabel="품목" title={`품목 ${d.lines.length}종`}>
                  <ul className="divide-y divide-line">
                    {d.lines.map((l) => (
                      <li key={l.line_no} className="py-2.5 text-[0.84rem]">
                        <p className="font-semibold">
                          {l.line_no}. {l.label || PRODUCT_LABEL[l.kind]} <span className="num font-normal text-ink-3">× {l.qty}장</span>
                        </p>
                        <p className="num text-ink-2">
                          {l.width_mm}×{l.height_mm}mm · {l.plies.map((p) => glass.name(p.materialId)).join(" + ")} · {PRODUCT_LABEL[l.kind]}
                          {l.kind === "LAMINATED" && ` (${PROCESS_LABEL[l.plies[0]?.process]} · ${INTERLAYER_LABEL[l.interlayer ?? ""] ?? ""})`}
                        </p>
                        <p className="text-[0.76rem] text-ink-3">
                          {EDGE_LABEL[l.edge]} · 타공 {l.holes.length} · 따내기 {l.notches} · 도려내기 {l.cutouts} · {l.rotation_allowed ? "회전 허용" : "회전 금지"}
                        </p>
                        {l.note && <LineNote note={l.note} processed={l.holes.length + l.notches + l.cutouts > 0} />}
                      </li>
                    ))}
                  </ul>
                </Section>
              </div>
              <div className="min-w-0 space-y-5">
                <Disclose label="견적 이력 · 사건 기록 보기" hint="견적 차수별 금액·승인·발송 · 같은 사건번호의 모든 업무 기록" testid="quote-history">
                {d.canPrice && d.quotes.length > 0 && (
                  <Section title="견적 이력">
                    <ul className="space-y-2">
                      {d.quotes.map((x) => (
                        <li key={x.id} className="rounded-xl border border-line p-3 text-[0.82rem]">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold">{x.revision}차</span>
                            <SB map={QUOTE_STATUS} v={x.status} />
                          </div>
                          <p className="num mt-1">
                            {(x.supply_amount ?? 0) > 0 ? <>{won(x.supply_amount)} · 출하 {day(x.ship_date)} · 유효 {day(x.valid_until)}</> : "제조 불가 — 금액 없음"}
                          </p>
                          <p className="text-[0.72rem] text-ink-3">
                            {x.approved_by_name ? `승인 ${x.approved_by_name}` : `작성 ${x.created_by_name ?? "자동 접수"}`}
                            {x.sent_at && ` · 발송 ${dt(x.sent_at)}`}
                          </p>
                          {(x.supply_amount ?? 0) > 0 && (
                            <LinkButton href={`/ax/quotes/${d.rfq.id}/print/${x.id}`} size="sm" variant="ghost" className="mt-1 -ml-2" icon={<Printer size={14} />} label={`${x.revision}차 견적서 보기`}>
                              견적서 보기
                            </LinkButton>
                          )}
                          {x.decision_note && <p className="mt-1 text-[0.76rem] text-ink-2">거래처: {x.decision_note}</p>}
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}
                <CaseTimeline events={d.events} />
                </Disclose>
              </div>
            </div>
          </div>
        );
      }}
    </Q>
  );
}

function Actions({ d }: { d: Detail }) {
  const latest = d.quotes[0];
  const { me } = useSession();
  // 운영 배포에서 제조조건·원가가 아직 가설(데모 설정값)이면 대표만, 확인하고 발송할 수 있다 (서버가 같은 규칙으로 막는다)
  const shell = useQuery<{ mode: string; config: { status: string }; cost: { confirmed: boolean } | null }>("ax.shell", {});
  const hyp = shell.data?.mode === "live" && (shell.data.config.status !== "CONFIRMED" || shell.data.cost?.confirmed === false);
  const ack = hyp && me?.role === "ceo";
  const hypNotice = hyp && <Notice tone="warn">제조조건·원가 설정이 아직 가설(데모 설정값)입니다. {me?.role === "ceo" ? "이 가격을 거래처에 보내도 되는지 확인한 뒤 발송하세요 (확인 기록이 남습니다)." : "대표가 확인해야 발송할 수 있습니다."}</Notice>;
  const blocked = d.costing?.verdict === "BLOCKED";
  const rfqOpen = ["SUBMITTED", "IN_REVIEW", "CHANGE_REQUESTED", "QUOTED", "EXPIRED"].includes(d.rfq.status);
  const recompute = rfqOpen && (!latest || ["DRAFT", "CHANGE_REQUESTED", "EXPIRED", "REJECTED"].includes(latest.status) || (latest.status === "APPROVED" && d.shipPassed)) && (
    <CmdButton name="quote.compute" args={{ rfqId: d.rfq.id }} icon={<Calculator size={16} />} done="최신 재고·일정·원가로 다시 계산했습니다." testid="quote-recompute">
      다시 계산
    </CmdButton>
  );
  const decline = rfqOpen && !d.order && (
    <DeclineButton d={d} blocked={blocked} />
  );
  if (!latest) return <>{recompute}</>;
  if (latest.status === "DRAFT")
    return (
      <>
        {decline}
        {recompute}
        {!blocked && <AdjustButton d={d} />}
        {blocked ? (
          <Button variant="secondary" disabled title="안전·필수 제조조건 위반 — 승인할 수 없습니다" icon={<ShieldX size={16} />} data-testid="quote-approve-blocked">
            승인 불가 (제조 불가)
          </Button>
        ) : d.shipPassed ? (
          <Button variant="secondary" disabled title="계산된 출하 가능일이 지났습니다 — 다시 계산한 뒤 승인하세요" icon={<Send size={16} />} data-testid="quote-approve-stale">
            승인 불가 (출하일 지남)
          </Button>
        ) : (
          <CmdButton
            name="quote.approve"
            args={{ quoteId: latest.id, expectedVersion: latest.version, send: true, hypothesisAck: ack }}
            variant="primary"
            icon={<Send size={16} />}
            confirm={{
              title: "승인하고 거래처에 발송",
              ok: "승인·발송",
              body: (
                <>
                  <p>
                    공급가 <b className="num">{won(latest.supply_amount)}</b> · 출하 {day(latest.ship_date)} · 유효기간 {day(latest.valid_until)}
                  </p>
                  <p className="text-[0.8rem] text-ink-3">지금의 계산 결과(엔진 버전·제조조건·원가 설정·입력값)가 승인 스냅샷으로 고정되고, 거래처 포털에 견적이 나타납니다.</p>
                  {d.costing?.override?.belowFloor && <Notice tone="warn">최저가 미만 — 대표만 승인할 수 있습니다.</Notice>}
                  {hypNotice}
                </>
              ),
            }}
            done="승인하고 거래처에 발송했습니다."
            testid="quote-approve"
          >
            승인 후 발송
          </CmdButton>
        )}
      </>
    );
  if (latest.status === "APPROVED" && d.shipPassed) return <>{recompute}</>;
  if (latest.status === "APPROVED")
    return (
      <CmdButton name="quote.send" args={{ quoteId: latest.id, expectedVersion: latest.version, hypothesisAck: ack }} variant="primary" icon={<Send size={16} />} done="발송했습니다." testid="quote-send" confirm={hyp ? { title: "거래처에 발송", ok: "확인하고 발송", body: hypNotice } : undefined}>
        거래처에 발송
      </CmdButton>
    );
  // 출하 가능일이 지난 발송 견적: 발주 대신 재견적이 주 행동 (발주 버튼은 서버가 어차피 거부)
  if ((latest.status === "SENT" || latest.status === "ACCEPTED") && d.shipPassed && !d.order)
    return (
      <>
        <ReasonButton name="quote.reject" args={{ quoteId: latest.id, expectedVersion: latest.version }} title="거래처 거절 기록" label="거절 사유 (전화로 들은 내용)" variant="ghost" done="거절로 기록했습니다.">
          거절 기록
        </ReasonButton>
        <ReQuoteButton d={d} />
      </>
    );
  if (latest.status === "SENT")
    return (
      <>
        <ReasonButton name="quote.reject" args={{ quoteId: latest.id, expectedVersion: latest.version }} title="거래처 거절 기록" label="거절 사유 (전화로 들은 내용)" variant="ghost" done="거절로 기록했습니다.">
          거절 기록
        </ReasonButton>
        <ReasonButton name="quote.requestChange" args={{ quoteId: latest.id, expectedVersion: latest.version }} field="message" title="변경 요청 기록" label="변경 요청 내용" done="변경 요청으로 기록했습니다. 다시 계산하세요.">
          변경 요청 기록
        </ReasonButton>
        <PhoneOrderButton d={d} />
      </>
    );
  if (latest.status === "ACCEPTED" && !d.order) return <PhoneOrderButton d={d} acceptedAlready />;
  if (d.order)
    return (
      <LinkButton href={`/ax/orders/${d.order.id}`} variant="primary" icon={<ArrowRight size={16} />}>
        주문 진행
      </LinkButton>
    );
  return <>{recompute}</>;
}

/**
 * 제작 불가 회신 — 이유는 계산된 문장으로 미리 채우고, 대안 사양이 있으면 함께 보낸다 (끌 수 있다)
 * 대안의 금액·출하일은 보내지 않는다: 금액은 다시 요청받아 승인한 견적으로만 나간다.
 */
function DeclineButton({ d, blocked }: { d: Detail; blocked: boolean }) {
  const cmd = useCommand();
  const toast = useToast();
  const r = d.costing?.result;
  const fix = blocked && r?.fix?.solved ? r.fix : null;
  // 운영 자료에서 제조조건이 아직 가설이면 '만들 수 있다'는 답은 대표가 확인하고 보낸다 (서버도 같은 규칙으로 거부)
  const { me } = useSession();
  const shell = useQuery<{ mode: string; config: { status: string } }>("ax.shell", {});
  const hyp = shell.data?.mode === "live" && shell.data.config.status !== "CONFIRMED";
  const canOffer = !!fix && (!hyp || me?.role === "ceo");
  const label = (n: { lineKey: string; text: string }) => (one || n.lineKey === "-" ? n.text : `${lineTitle(n.lineKey)}: ${n.text}`);
  const one = d.lines.length === 1;
  const why = () =>
    blocked
      ? (r?.violations ?? [])
          .filter((x) => x.severity === "BLOCK" && x.lineKey !== "-")
          .map((x) => (one ? x.message : `${lineTitle(x.lineKey)}: ${x.message}`))
          .join("\n")
          .slice(0, 500)
      : "";
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [offer, setOffer] = useState(true);
  async function go() {
    const res = await cmd.run<{ offered: boolean }>("rfq.decline", { rfqId: d.rfq.id, expectedVersion: d.rfq.version, reason: reason.trim(), offerFix: canOffer && offer, hypothesisAck: hyp && canOffer && offer });
    if (!res) return;
    setOpen(false);
    toast("ok", res.offered ? "만들 수 있는 사양과 함께 회신했습니다." : "제작 불가로 회신했습니다.");
  }
  return (
    <>
      <Button
        variant={fix ? "primary" : blocked ? "secondary" : "ghost"}
        className={blocked && !fix ? "!text-bad" : undefined}
        icon={fix ? <Send size={16} /> : <ShieldX size={16} />}
        onClick={() => {
          setReason(why());
          setOffer(true);
          cmd.setError(null);
          setOpen(true);
        }}
        data-testid="rfq-decline"
      >
        {fix ? "대안과 함께 회신" : "제작 불가 회신"}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={fix ? "대안 사양과 함께 회신" : "제작 불가 회신"}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              닫기
            </Button>
            <Button variant={canOffer && offer ? "primary" : "danger"} busy={cmd.busy} disabled={reason.trim().length < 2} onClick={go} data-testid="rfq-decline-ok">
              {canOffer && offer ? "대안과 함께 보내기" : "제작 불가로 회신"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="거래처에 보낼 이유" required htmlFor="decline-reason" hint="거래처 포털에 그대로 보입니다. 고쳐 쓸 수 있습니다.">
            <Textarea id="decline-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={Math.min(9, Math.max(4, reason.split("\n").length * 2))} maxLength={500} data-testid="rfq-decline-text" />
          </Field>
          {fix && (
            <div className="rounded-xl border border-line p-4">
              {canOffer && <Toggle checked={offer} onChange={setOffer} label="만들 수 있는 사양을 함께 보내기" id="decline-offer" />}
              <div className={cx(canOffer && "mt-3", !(canOffer && offer) && "opacity-60")}>
                <FixChanges changes={fix.changes.map(label)} testid="decline-changes" />
                <FixCautions items={fix.cautions?.map(label)} title="보내기 전 확인할 점 (거래처에도 보입니다)" testid="decline-cautions" />
              </div>
              {hyp && (
                <div className="mt-3" data-testid="decline-hypothesis">
                  <Notice tone="warn">
                    제조조건이 아직 공장 확인 전 값(가설)입니다. {canOffer ? "이 사양을 정말 만들 수 있는지 확인한 뒤 보내세요 (확인 기록이 남습니다)." : "이 사양은 대표가 확인한 뒤 보낼 수 있습니다. 이유만 적어 회신하는 것은 지금 할 수 있습니다."}
                  </Notice>
                </div>
              )}
              {canOffer && <p className="mt-3 text-[0.78rem] text-ink-3">거래처는 버튼 한 번으로 이 사양이 채워진 요청서를 열어 다시 보낼 수 있습니다. 금액·출하일은 보내지 않습니다.</p>}
            </div>
          )}
          {blocked && !fix && <p className="text-[0.82rem] text-ink-3">자동으로 정할 수 있는 대안이 없습니다. 맞춰야 할 기준을 이유에 적어 주시면 다시 요청받기 쉽습니다.</p>}
          <ErrorBox error={cmd.error} />
        </div>
      </Modal>
    </>
  );
}

/** 출하 가능일이 지난 견적 → 변경 요청으로 기록하고 지금 재고·일정으로 다시 계산 (새 차수 초안 · 승인·발송은 사람이) */
function ReQuoteButton({ d }: { d: Detail }) {
  const latest = d.quotes[0];
  const change = useCommand();
  const compute = useCommand();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  async function go() {
    // 실패하면 창을 닫지 않고 아래 오류 상자에 이유를 보여준다
    const r = await change.run("quote.requestChange", { quoteId: latest.id, expectedVersion: latest.version, message: `출하 가능일 ${dayText(latest.ship_date)}이 지나 새 출하일로 다시 견적` });
    if (!r) return;
    const c = await compute.run("quote.compute", { rfqId: d.rfq.id });
    if (!c) return toast("warn", "변경 요청으로 기록했습니다. 다시 계산은 실패했습니다 — 아래 이유를 확인하고 '다시 계산'을 눌러주세요.");
    setOpen(false);
    toast("ok", "지금 재고·일정으로 다시 계산했습니다. 새 출하일을 확인하고 승인·발송하세요.");
  }
  return (
    <>
      <Button variant="primary" icon={<Calculator size={16} />} onClick={() => setOpen(true)} data-testid="quote-requote">
        새 출하일로 다시 견적
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="새 출하일로 다시 견적"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              닫기
            </Button>
            <Button busy={change.busy || compute.busy} onClick={go} data-testid="quote-requote-ok">
              기록하고 다시 계산
            </Button>
          </>
        }
      >
        <p className="text-[0.86rem] text-ink-2">
          {latest.revision}차 견적(출하 {day(latest.ship_date)})을 &lsquo;변경 요청&rsquo;으로 기록하고, 지금 재고·일정·원가로 {latest.revision + 1}차 초안을 계산합니다. 거래처에는 아직 아무것도 보내지 않습니다 — 새 출하일을 확인한 뒤 승인·발송하세요.
        </p>
        <p className="mt-2 text-[0.8rem] text-ink-3">이전 차수에서 조정한 금액·날짜는 이어지지 않습니다 — 새 계산 결과를 보고 필요하면 다시 조정하세요.</p>
        <ErrorBox error={change.error ?? compute.error} />
      </Modal>
    </>
  );
}

/** 전화·메일로 받은 발주를 거래처 대신 기록: 수락 → 발주 확정 (두 명령 · 각각 기록) */
function PhoneOrderButton({ d, acceptedAlready }: { d: Detail; acceptedAlready?: boolean }) {
  const latest = d.quotes[0];
  const accept = useCommand();
  const confirm = useCommand();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [po, setPo] = useState("");
  async function go() {
    if (!acceptedAlready) {
      const r = await accept.run<{ status: string; expired: boolean }>("quote.accept", { quoteId: latest.id, expectedVersion: latest.version });
      if (!r) return;
      if (r.expired) {
        toast("warn", "유효기간이 지나 견적이 만료되었습니다. 다시 계산해 새 견적을 보내세요.");
        setOpen(false);
        return;
      }
    }
    const o = await confirm.run<{ orderId: string }>("order.confirm", { quoteId: latest.id, poNo: po });
    if (o) {
      setOpen(false);
      const m = movedText("발주 확정 — 생산계획 대기 목록에 올렸습니다.", o);
      toast(m.tone, m.text);
    }
  }
  return (
    <>
      <Button variant="primary" onClick={() => setOpen(true)} data-testid="phone-order">
        {acceptedAlready ? "발주 확정" : "발주 받음 (대신 기록)"}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="발주 확정"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              닫기
            </Button>
            <Button busy={accept.busy || confirm.busy} onClick={go} data-testid="phone-order-ok">
              발주 확정
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-[0.86rem] text-ink-2">
            {d.rfq.customer_name}의 {latest.revision}차 견적 <b className="num">{won(latest.supply_amount)}</b>로 발주를 확정합니다. 약속 출하일은 견적의 출하일({day(latest.ship_date)})입니다.
          </p>
          <Field label="거래처 발주 번호 (선택)" htmlFor="po-no">
            <Input id="po-no" value={po} onChange={(e) => setPo(e.target.value)} maxLength={60} />
          </Field>
          <ErrorBox error={accept.error ?? confirm.error} />
        </div>
      </Modal>
    </>
  );
}

function AdjustButton({ d }: { d: Detail }) {
  const glass = useGlass();
  const latest = d.quotes[0];
  const cmd = useCommand();
  const toast = useToast();
  const [prices, setPrices] = useState<Record<number, number>>({});
  const [ship, setShip] = useState(latest.ship_date);
  const [valid, setValid] = useState(latest.valid_until);
  const [note, setNote] = useState(latest.customer_note ?? "");
  const [reason, setReason] = useState("");
  // 견적이 다시 계산되면(버전이 바뀌면) 예전에 적어 둔 금액·날짜를 버리고 지금 견적에서 다시 시작한다
  const { open, close, openFresh } = useFreshOpen([latest.id, latest.version], () => {
    setPrices({});
    setShip(latest.ship_date);
    setValid(latest.valid_until);
    setNote(latest.customer_note ?? "");
    setReason("");
  });
  const supply = useMemo(() => d.quoteLines.reduce((s, l) => s + (prices[l.line_no] ?? l.unit_price) * l.qty, 0), [d.quoteLines, prices]);
  // 대표: 예상 원가로 마진율 미리보기 · 영업: 원가 없이 추천가·하한가로 등급만
  const est = d.costing?.est_cost ?? null;
  const floor = d.costing?.floor_price ?? 0;
  const margin = est !== null && supply > 0 ? (supply - est) / supply : null;
  const grade = marginGradeOf(supply, d.costing?.recommended_price ?? 0, floor);
  async function go() {
    const r = await cmd.run("quote.adjust", { quoteId: latest.id, expectedVersion: latest.version, lines: Object.entries(prices).map(([k, v]) => ({ lineNo: Number(k), unitPrice: v })), shipDate: ship, validUntil: valid, customerNote: note, reason });
    if (r) {
      close();
      toast("ok", "조정했습니다. 사유와 조정 전 금액이 기록되었습니다.");
    }
  }
  return (
    <>
      <Button variant="secondary" icon={<PencilLine size={16} />} onClick={openFresh} data-testid="quote-adjust">
        금액·날짜 조정
      </Button>
      <Modal
        open={open}
        onClose={close}
        title="견적 조정"
        wide
        footer={
          <>
            <Button variant="secondary" onClick={close}>
              닫기
            </Button>
            <Button busy={cmd.busy} disabled={reason.trim().length < 2} onClick={go} data-testid="quote-adjust-ok">
              조정 저장
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="overflow-x-auto">
            <table className="tbl tbl-cards min-w-[520px]" data-cols="3">
              <thead>
                <tr>
                  <th>품목</th>
                  <th className="text-right">수량</th>
                  <th className="text-right">추천 단가</th>
                  <th className="text-right">조정 단가</th>
                </tr>
              </thead>
              <tbody>
                {d.quoteLines.map((l) => (
                  <tr key={l.line_no}>
                    <td className="max-w-[240px] truncate text-[0.84rem]" data-c="sub">{glass.text(l.description)}</td>
                    <td className="num text-right" data-label="수량">{l.qty}</td>
                    <td className="num text-right text-ink-3" data-label="추천 단가">{won(l.unit_price)}</td>
                    <td className="text-right" data-label="조정 단가">
                      <Input type="number" min={0} className="h-9 w-32 text-right" value={prices[l.line_no] ?? l.unit_price} onChange={(e) => setPrices({ ...prices, [l.line_no]: Math.max(0, Number(e.target.value) || 0) })} aria-label={`${l.line_no}번 품목 단가`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className={cx("grid grid-cols-3 gap-3 rounded-xl p-3 text-[0.84rem]", supply < floor ? "bg-bad-soft" : "bg-surface-2")}>
            <div>
              <p className="text-ink-3">조정 공급가</p>
              <p className="num font-bold">{won(supply)}</p>
            </div>
            <div>
              <p className="text-ink-3">{margin !== null ? "예상 마진" : "마진 등급"}</p>
              {margin !== null ? <p className={cx("num font-bold", margin < 0.08 && "text-bad")}>{pct(margin)}</p> : <GradeBadge g={grade} />}
            </div>
            <div>
              <p className="text-ink-3">최저가</p>
              <p className="num font-bold">{won(floor)}</p>
            </div>
          </div>
          {supply < floor && <Notice tone="bad">최저가 미만입니다. 저장은 되지만 승인은 대표만 할 수 있습니다.</Notice>}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="출하 예정일" hint={`계산된 출하 가능일 ${day(d.costing?.result.schedule.keepPlan.shipDate ?? null)} — 앞당기면 납기 위험`} htmlFor="adj-ship">
              <Input id="adj-ship" type="date" value={ship} onChange={(e) => setShip(e.target.value)} />
            </Field>
            <Field label="견적 유효기간" htmlFor="adj-valid">
              <Input id="adj-valid" type="date" value={valid} onChange={(e) => setValid(e.target.value)} />
            </Field>
          </div>
          {d.costing?.result.schedule.keepPlan.shipDate && ship < d.costing.result.schedule.keepPlan.shipDate && <Notice tone="warn">계산된 출하 가능일보다 이릅니다. 다른 주문 일정에 영향이 있을 수 있습니다.</Notice>}
          <Field label="거래처에 보이는 메모" htmlFor="adj-note">
            <Textarea id="adj-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
          </Field>
          <Field label="조정 사유 (내부 기록)" required htmlFor="adj-reason">
            <Input id="adj-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="예: 장기 거래처 단가 협의" data-testid="quote-adjust-reason" />
          </Field>
          <ErrorBox error={cmd.error} />
          <Badge tone="neutral">조정 전 추천가·원가·마진은 그대로 보존되어 비교됩니다</Badge>
        </div>
      </Modal>
    </>
  );
}

/** 접수 담당 · 회신 기한 · 다음 행동 (거래처 요청이 들어오면 자동으로 정해짐) */
function RoutingCard({ d, canEdit }: { d: Detail; canEdit: boolean }) {
  const cmd = useCommand();
  const toast = useToast();
  // 담당자가 바뀌면(다른 사람이 바꾼 경우 포함) 고르던 값 대신 지금 담당자에서 시작
  const [pick, setTo] = useState<{ from: string; to: string } | null>(null);
  const cur = d.routing.assigneeId ?? "";
  const to = pick && pick.from === cur ? pick.to : cur;
  const open = ["SUBMITTED", "IN_REVIEW", "CHANGE_REQUESTED", "QUOTED", "EXPIRED"].includes(d.rfq.status);
  async function save() {
    const r = await cmd.run("intake.assign", { kind: "RFQ", id: d.rfq.id, memberId: to, expectedVersion: d.rfq.version });
    if (r) toast("ok", "담당자를 바꿨습니다.");
  }
  return (
    <Section primary navLabel="담당" title="접수 담당 · 다음 행동">
      <div className="space-y-2 text-[0.86rem]" data-testid="routing-card">
        <p>
          다음 행동: <b data-testid="routing-next">{d.routing.next.label}</b>
        </p>
        <p className="flex flex-wrap items-center gap-2">
          담당 <b data-testid="routing-assignee">{d.routing.assigneeName ?? "미지정"}</b>
          <DueBadge at={d.routing.replyDueAt} state={d.routing.dueState} />
        </p>
        {canEdit && open && d.staff.length > 1 && (
          <div className="flex flex-wrap items-end gap-2 pt-1">
            <label className="sr-only" htmlFor="routing-to">
              담당자 변경
            </label>
            <Select id="routing-to" value={to} onChange={(e) => setTo({ from: cur, to: e.target.value })} className="w-auto min-w-[9rem]">
              {d.staff.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.role === "ceo" ? "대표" : "사무실"})
                </option>
              ))}
            </Select>
            <Button size="sm" variant="soft" busy={cmd.busy} disabled={!to || to === d.routing.assigneeId} onClick={save} data-testid="routing-save">
              담당 변경
            </Button>
          </div>
        )}
        <ErrorBox error={cmd.error} />
      </div>
    </Section>
  );
}
