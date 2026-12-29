"use client";
/** 거래처 포털 홈 — 가공 품목(판매 품목)을 먼저 · 도착한 견적 알림 · 내 거래 현황(결정할 견적 · 진행 중 주문 · 출하 · 보낸 요청) */
import { ArrowRight, Plus, Truck } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { CUSTOMER_STAGE_LABEL } from "@/lib/client/labels";
import { ago, day, dt, won } from "@/lib/client/format";
import { shipOutlook, validLeftLabel } from "@/lib/shared/quoteDates";
import type { CustomerStage } from "@/lib/engine/progress";
import { Q } from "@/components/common";
import { ShipWhen } from "@/components/portal/ShipWhen";
import { Steps } from "@/components/portal/Steps";
import { ProductCatalog } from "@/components/portal/Products";
import { PortalLink, usePortal } from "@/components/shell/PortalShell";
import { Badge, Card, Empty, cx } from "@/components/ui/ui";
import { Disclose } from "@/components/view";
import { useView } from "@/lib/client/view";

interface Home {
  customer: { id: string; name: string };
  rfqs: { id: string; case_no: string; status: string; site_name: string; created_at: string; requested_date: string | null; decline_reason: string; offered: boolean; label: string; replyBy: string | null }[];
  quotes: { id: string; rfq_id: string; case_no: string; status: string; supply_amount: number; total: number; valid_until: string; ship_date: string; sent_at: string; expired: boolean; shipPassed?: boolean; revision: number }[];
  orders: { id: string; case_no: string; status: string; customer_stage: CustomerStage; promised_date: string | null; planned_ship_date: string | null; ship_unknown: boolean; due_changed_at: string | null; site_name: string; total: number; confirmed_at: string; step: number; steps: string[] }[];
  shipments: { id: string; shipment_no: string; status: string; planned_date: string; dispatched_at: string | null; vehicle: string; case_no: string }[];
  openInquiries: number;
  today: string;
}

export default function PortalHome() {
  const q = useQuery<Home>("portal.home", {});
  const { readOnly } = usePortal();
  const { simple } = useView();
  return (
    <Q q={q} rows={8}>
      {(d) => {
        const toDecide = d.quotes.filter((x) => x.status === "SENT" && !x.expired);
        // 보류·출하 예정이 약속일보다 늦은 주문을 먼저 (간편 보기에서 앞 2건만 바로 보여도 놓치지 않게)
        const attention = (o: Home["orders"][number]) => (o.customer_stage === "ON_HOLD" ? 0 : ["PAST", "CHECKING", "LATER"].includes(shipOutlook(o, d.today).kind) ? 1 : 2);
        const active = d.orders.filter((o) => !["CLOSED", "CANCELLED"].includes(o.status)).sort((a, b) => attention(a) - attention(b));
        const pending = d.rfqs.filter((r) => ["SUBMITTED", "IN_REVIEW", "CHANGE_REQUESTED"].includes(r.status));
        const declined = d.rfqs.filter((r) => r.status === "DECLINED");
        return (
          <div className="space-y-5">
            <div className="rise flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[0.8rem] font-bold text-tink">㈜한별강화 강화·배강도·접합유리 가공</p>
                <h1 className="mt-0.5 text-[1.6rem] font-extrabold tracking-tight">어떤 유리가 필요하세요?</h1>
                <p className="mt-0.5 text-[0.84rem] text-ink-3" data-testid="portal-benefit">
                  {simple ? "품목을 고르고 규격을 적으면 제작 가능 여부와 견적을 회신드립니다." : "규격(치수·수량·가공)이나 도면을 보내면 제작 가능 여부·견적·출하 가능일을 회신받고, 생산·출하 진행을 전화 없이 확인합니다."}
                </p>
              </div>
              {!readOnly && (
                <PortalLink href="/portal/request" className="hov press inline-flex h-12 items-center gap-2 rounded-2xl bg-cta px-5 text-[0.95rem] font-bold text-white shadow-sm" testid="portal-new-request">
                  <Plus size={18} aria-hidden /> 견적 요청하기
                </PortalLink>
              )}
            </div>

            {toDecide.length > 0 && (
              <PortalLink href={`/portal/rfq/${toDecide[0].rfq_id}`} className="hov press flex min-h-[52px] items-center gap-3 rounded-[var(--radius-card)] border border-[var(--t-active)]/40 bg-active-soft px-4 py-3" testid="portal-quote-alert">
                <span className="min-w-0 flex-1 text-[0.92rem] font-bold text-ink">
                  견적이 도착했습니다 · {toDecide.length}건 <span className="font-normal text-ink-2">— {toDecide.every((x) => x.shipPassed) ? "출하 가능일이 지나 새 출하일 요청이 필요합니다" : "금액·출하 가능일을 확인하고 결정하세요"}</span>
                </span>
                <ArrowRight size={17} className="shrink-0 text-tink" aria-hidden />
              </PortalLink>
            )}

            <ProductCatalog compact={simple} />

            <h2 className="pt-2 text-[1.15rem] font-extrabold tracking-tight">내 거래 현황</h2>

            {toDecide.length > 0 && (
              <section aria-label="결정할 견적">
                <h3 className="mb-2 text-[1rem] font-bold">결정할 견적 · {toDecide.length}건</h3>
                <div className="grid gap-3 @2xl/main:grid-cols-2">
                  {toDecide.map((x) => (
                    <PortalLink key={x.id} href={`/portal/rfq/${x.rfq_id}`} className="hov hov-lift press block rounded-[var(--radius-card)] border-2 border-[var(--t-active)]/40 bg-surface p-4" testid="portal-quote-card">
                      <div className="flex items-center justify-between gap-2">
                        <span className="num text-[0.78rem] font-bold text-ink-3">{x.case_no}</span>
                        {x.shipPassed ? <Badge tone="warn">출하일 지남 · 새 출하일 필요</Badge> : <Badge tone="theme">견적 확인 필요</Badge>}
                      </div>
                      <p className="num mt-2 text-[1.5rem] font-extrabold">{won(x.total)}</p>
                      <p className="text-[0.78rem] text-ink-3">
                        부가세 포함 · <span className={x.shipPassed ? "font-semibold text-bad" : undefined}>출하 가능 {day(x.ship_date)}{x.shipPassed && " (지남)"}</span> · 유효 {day(x.valid_until)}까지
                      </p>
                      <ValidLeft validUntil={x.valid_until} today={d.today} />
                      <span className="mt-2 inline-flex items-center gap-1 text-[0.84rem] font-semibold text-tink">
                        {x.shipPassed ? "새 출하일 요청하기" : "확인하고 발주하기"} <ArrowRight size={15} aria-hidden />
                      </span>
                    </PortalLink>
                  ))}
                </div>
              </section>
            )}

            <section aria-label="진행 중 주문">
              <h3 className="mb-2 text-[1rem] font-bold">진행 중 주문 · {active.length}건</h3>
              {active.length === 0 ? (
                <Card>
                  <Empty title="진행 중인 주문이 없습니다." />
                </Card>
              ) : (
                <div className="space-y-3">
                  {(simple ? active.slice(0, 2) : active).map((o) => (
                    <OrderCard key={o.id} o={o} today={d.today} />
                  ))}
                  {simple && active.length > 2 && (
                    // 간편 보기: 나머지 주문도 같은 카드(진행 단계·출하 예정·보류 안내)로 이 자리에서 펼친다
                    <Disclose label={`진행 중 주문 ${active.length - 2}건 더 보기`} hint="같은 진행 단계·출하 예정일" testid="portal-orders-more">
                      {active.slice(2).map((o) => (
                        <OrderCard key={o.id} o={o} today={d.today} />
                      ))}
                    </Disclose>
                  )}
                </div>
              )}
            </section>

            <Disclose label="출하 · 보낸 견적 요청 보기" hint={`출하 예정·운송 중 ${d.shipments.length}건 · 답변 기다리는 요청 ${pending.length}건${declined.length ? ` · 제작 불가 회신 ${declined.length}건` : ""}`} testid="portal-more">

            {d.shipments.length > 0 && (
              <section aria-label="출하">
                <h3 className="mb-2 text-[1rem] font-bold">출하 예정 · 운송 중</h3>
                <Card>
                  <ul className="divide-y divide-line">
                    {d.shipments.map((s) => (
                      <li key={s.id} className="flex items-center justify-between gap-2 px-4 py-3 text-[0.86rem]">
                        <span className="inline-flex items-center gap-2">
                          <Truck size={17} className="text-ink-3" aria-hidden />
                          <span>
                            <b>{s.case_no}</b> · {s.shipment_no}
                            <span className="block text-[0.74rem] text-ink-3">{s.dispatched_at ? `출발 ${ago(s.dispatched_at)}${s.vehicle ? ` · ${s.vehicle}` : ""}` : `예정 ${day(s.planned_date)}`}</span>
                          </span>
                        </span>
                        <Badge tone={s.status === "DISPATCHED" ? "warn" : "info"}>{s.status === "DISPATCHED" ? "운송 중" : "출하 예정"}</Badge>
                      </li>
                    ))}
                  </ul>
                </Card>
              </section>
            )}

            {(pending.length > 0 || declined.length > 0) && (
              <section aria-label="견적 요청">
                <h3 className="mb-2 text-[1rem] font-bold">보낸 견적 요청</h3>
                <Card>
                  <ul className="divide-y divide-line">
                    {[...pending, ...declined].map((r) => (
                      <li key={r.id}>
                        <PortalLink href={`/portal/rfq/${r.id}`} className="hov hov-row flex items-center justify-between gap-2 px-4 py-3 text-[0.86rem]">
                          <span className="min-w-0">
                            <span className="num font-bold">{r.case_no}</span> · {r.site_name || "현장 미기재"}
                            <span className="block text-[0.74rem] text-ink-3">
                              {ago(r.created_at)} 요청{r.replyBy && <> · 회신 예정 <b className="text-ink-2">{dt(r.replyBy)}</b></>}
                            </span>
                          </span>
                          <Badge tone={r.offered && r.status === "DECLINED" ? "theme" : r.status === "DECLINED" ? "bad" : "info"}>{r.label}</Badge>
                        </PortalLink>
                      </li>
                    ))}
                  </ul>
                </Card>
              </section>
            )}
            </Disclose>
            {d.openInquiries > 0 && (
              <PortalLink href="/portal/inquiries" className={cx("hov block rounded-2xl border border-line bg-surface px-4 py-3 text-[0.86rem] font-semibold")}>
                진행 중인 문의 {d.openInquiries}건 →
              </PortalLink>
            )}
          </div>
        );
      }}
    </Q>
  );
}

function OrderCard({ o, today }: { o: Home["orders"][number]; today: string }) {
  return (
    <PortalLink href={`/portal/orders/${o.id}`} className="hov hov-lift press block rounded-[var(--radius-card)] border border-line bg-surface p-4" testid="portal-order-card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="num text-[0.76rem] font-bold text-ink-3">{o.case_no}</p>
          <p className="truncate text-[0.98rem] font-bold">{o.site_name || "현장 미기재"}</p>
        </div>
        <div className="text-right">
          <Badge tone={o.customer_stage === "ON_HOLD" ? "warn" : "theme"}>{CUSTOMER_STAGE_LABEL[o.customer_stage]}</Badge>
          <p className="mt-1 text-[0.74rem] text-ink-3"><ShipWhen o={o} today={today} /></p>
        </div>
      </div>
      <Steps steps={o.steps} step={o.step} special={o.customer_stage === "ON_HOLD" ? "일시 보류 중입니다 — 한별강화 담당자가 연락드립니다." : null} />
    </PortalLink>
  );
}

/** 견적 유효기간 남은 날 (서버의 오늘 날짜 기준 · 3일 이하는 강조) */
function ValidLeft({ validUntil, today }: { validUntil: string; today: string }) {
  const v = validLeftLabel(validUntil, today);
  if (!v) return null;
  return (
    <span className={`mt-1.5 inline-flex rounded-full px-2 py-0.5 text-[0.72rem] font-bold ${v.urgent ? "bg-warn-soft text-warn" : "bg-surface-2 text-ink-3"}`} data-testid="valid-left">
      유효기간 {v.label}
    </span>
  );
}
