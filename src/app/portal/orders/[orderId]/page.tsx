"use client";
/** 거래처: 주문 진행 — 9단계 진행 · 품목별 수량(생산·합격·출하) · 출하·인수 확인 · 청구·입금 · 취소 요청 · 재주문 */
import { use } from "react";
import { useRouter } from "next/navigation";
import { Printer, RotateCcw, Truck } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { CUSTOMER_STAGE_LABEL, INVOICE_STATUS, SHIP_STATUS } from "@/lib/client/labels";
import { day, dt, won } from "@/lib/client/format";
import type { CustomerStage } from "@/lib/engine/progress";
import { shipOutlook } from "@/lib/shared/quoteDates";
import { Q, SB, Section } from "@/components/common";
import { Attachments } from "@/components/files/Attachments";
import { CmdButton, ReasonButton } from "@/components/actions";
import { Steps } from "@/components/portal/Steps";
import { ReadOnlyGuard, usePortal } from "@/components/shell/PortalShell";
import { Badge, Card, KV, LinkButton, Meter, Notice } from "@/components/ui/ui";

interface OD {
  today: string;
  order: { id: string; case_no: string; status: string; customer_stage: CustomerStage; promised_date: string | null; planned_ship_date: string | null; ship_unknown: boolean; site_name: string; ship_to: string; po_no: string; supply_amount: number; vat: number; total: number; confirmed_at: string; cancel_requested: boolean; version: number; due_prev: string | null; due_note: string; due_changed_at: string | null; step: number; steps: string[] };
  lines: { id: string; line_no: number; description: string; qty: number; unit_price: number; amount: number; cut_qty: number; passed_qty: number; shipped_qty: number }[];
  shipments: { id: string; shipment_no: string; status: string; planned_date: string; dispatched_at: string | null; delivered_at: string | null; vehicle: string; received_by: string; lines: { orderLineId: string; qty: number }[]; version: number }[];
  invoices: { id: string; invoice_no: string; issued_on: string; due_on: string; total: number; status: string; paid: number }[];
  history: { label: string; at: string }[];
}

/** 출하 예정일 — 지난 날짜는 예정일로 보여 주지 않고 확인 중이라고 알린다 */
function ShipLine({ o, today }: { o: OD["order"]; today: string }) {
  const s = shipOutlook(o, today);
  if (s.kind === "CANCELLED") return <>취소된 주문입니다.</>;
  if (s.kind === "DONE") return <>출하를 마쳤습니다.</>;
  if (s.kind === "HOLD")
    return (
      <span data-testid="ship-hold">
        출하 일정 <b className="text-warn">미정</b>
        <span className="ml-2">보류가 풀리면 새 일정을 안내해 드립니다</span>
      </span>
    );
  if (s.kind === "CHECKING")
    return (
      <span data-testid="ship-checking">
        출하 일정 <b className="text-warn">확인 중</b>
        <span className="ml-2">담당자가 일정을 확인해 연락드립니다</span>
      </span>
    );
  if (s.kind === "PAST")
    return (
      <span data-testid="ship-past">
        출하 일정 <b className="text-warn">확인 중</b>
        <span className="ml-2">예정일({day(s.date)})이 지나 담당자가 새 일정을 확인해 연락드립니다</span>
      </span>
    );
  return (
    <>
      출하 예정일 <b data-testid="ship-date">{day(s.date)}</b>
      {s.kind === "LATER" && <span className="ml-2 font-semibold text-warn">약속일보다 늦어질 수 있습니다 — 담당자가 연락드립니다</span>}
    </>
  );
}

export default function PortalOrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = use(params);
  const q = useQuery<OD>("portal.order", { orderId });
  const router = useRouter();
  const { href, readOnly } = usePortal();
  return (
    <Q q={q} rows={8}>
      {(d) => {
        const o = d.order;
        const special = o.customer_stage === "ON_HOLD" ? "일시 보류 중입니다 — 한별강화 담당자가 연락드립니다." : o.customer_stage === "CANCELLED" ? "취소된 주문입니다." : null;
        const canCancel = !["SHIPPED", "CLOSED", "CANCELLED"].includes(o.status) && !o.cancel_requested;
        return (
          <div className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="num text-[0.8rem] font-bold text-ink-3">
                  {o.case_no}
                  {o.po_no && ` · PO ${o.po_no}`}
                </p>
                <h1 className="text-[1.5rem] font-extrabold tracking-tight">{o.site_name || "주문"}</h1>
                <p className="mt-1 text-[0.84rem] text-ink-3">발주 {dt(o.confirmed_at)} · 약속 출하일 {day(o.promised_date)}</p>
              </div>
              <Badge tone={special ? "warn" : "theme"} className="text-[0.86rem]">
                {CUSTOMER_STAGE_LABEL[o.customer_stage]}
              </Badge>
            </div>
            {o.due_changed_at && !["DONE", "CANCELLED"].includes(shipOutlook(o, d.today).kind) && (
              <Notice tone="info" title={`약속 출하일이 ${day(o.promised_date)}로 바뀌었습니다`}>
                <span data-testid="due-changed">
                  {o.due_prev && <>이전 {day(o.due_prev)} · </>}
                  {dt(o.due_changed_at)} 변경{o.due_note && <> — {o.due_note}</>}
                </span>
              </Notice>
            )}
            <Card className="p-5">
              <Steps steps={o.steps} step={o.step} special={special} />
              <p className="mt-4 text-[0.84rem] text-ink-2">
                <ShipLine o={o} today={d.today} />
              </p>
            </Card>
            {o.cancel_requested && <Notice tone="warn" title="취소 요청을 보냈습니다">한별강화 담당자가 생산 진행 상황을 확인한 뒤 연락드립니다.</Notice>}
            <Section primary title="품목별 진행">
              <ul className="space-y-3">
                {d.lines.map((l) => (
                  <li key={l.id}>
                    <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2 text-[0.86rem]">
                      <span className="font-semibold">
                        {l.line_no}. {l.description}
                      </span>
                      <span className="num text-ink-3">
                        {l.qty}장 · {won(l.amount)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-[0.74rem]">
                      <div>
                        <p className="mb-0.5 flex justify-between text-ink-3">
                          <span>품질 검사 합격</span>
                          <span className="num font-semibold text-ink">
                            {l.passed_qty}/{l.qty}
                          </span>
                        </p>
                        <Meter value={l.passed_qty} max={l.qty} tone={l.passed_qty >= l.qty ? "ok" : "theme"} label="검사 합격" />
                      </div>
                      <div>
                        <p className="mb-0.5 flex justify-between text-ink-3">
                          <span>출하</span>
                          <span className="num font-semibold text-ink">
                            {l.shipped_qty}/{l.qty}
                          </span>
                        </p>
                        <Meter value={l.shipped_qty} max={l.qty} tone={l.shipped_qty >= l.qty ? "ok" : "theme"} label="출하" />
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="mt-4 border-t border-line pt-3">
                <KV cols={3} items={[["공급가", won(o.supply_amount)], ["부가세", won(o.vat)], ["합계", won(o.total)]]} />
              </div>
            </Section>
            {d.shipments.length > 0 && (
              <Section primary title="출하">
                <ul className="space-y-2">
                  {d.shipments.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line px-3 py-2.5 text-[0.86rem]">
                      <span className="inline-flex items-center gap-2">
                        <Truck size={17} className="text-ink-3" aria-hidden />
                        <span>
                          {s.shipment_no} · {s.lines.reduce((t, x) => t + x.qty, 0)}장
                          <span className="block text-[0.74rem] text-ink-3">
                            {s.delivered_at ? `인수 ${dt(s.delivered_at)}${s.received_by ? ` · ${s.received_by}` : ""}` : s.dispatched_at ? `출발 ${dt(s.dispatched_at)}${s.vehicle ? ` · ${s.vehicle}` : ""}` : shipOutlook(o, d.today).kind === "HOLD" ? "보류 중 — 일정 미정" : s.planned_date < d.today ? "일정 확인 중" : `예정 ${day(s.planned_date)}`}
                          </span>
                        </span>
                      </span>
                      <span className="flex items-center gap-2">
                        <SB map={SHIP_STATUS} v={s.status} />
                        {["DISPATCHED", "DELIVERED"].includes(s.status) && (
                          <LinkButton href={href(`/portal/orders/${o.id}/print/${s.id}`)} size="sm" variant="ghost" icon={<Printer size={14} />} testid="portal-shipment-print" label={`${s.shipment_no} 거래명세서 보기`}>
                            거래명세서
                          </LinkButton>
                        )}
                        {s.status === "DISPATCHED" && (
                          <ReadOnlyGuard>
                            <CmdButton name="shipment.deliver" args={{ shipmentId: s.id, expectedVersion: s.version, receivedBy: "" }} size="sm" variant="primary" done="인수 완료로 기록했습니다." confirm={{ title: "인수 확인", body: "현장에서 물건을 받으셨나요? 인수 완료로 기록합니다.", ok: "받았습니다" }} testid="portal-deliver">
                              인수 확인
                            </CmdButton>
                          </ReadOnlyGuard>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            {d.invoices.length > 0 && (
              <Section primary title="청구 · 입금">
                <ul className="divide-y divide-line">
                  {d.invoices.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[0.86rem]">
                      <span className="num">
                        {i.invoice_no} · 발행 {day(i.issued_on)} · 결제 기한 {day(i.due_on)}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="num">
                          {won(i.total)} {i.paid > 0 && <span className="text-ink-3">(입금 {won(i.paid)})</span>}
                        </span>
                        <SB map={INVOICE_STATUS} v={i.status} />
                      </span>
                    </li>
                  ))}
                </ul>
              </Section>
            )}
            <Attachments orderId={d.order.id} role={readOnly ? "preview" : "customer"} portal />
            <Section title="진행 기록">
              <ol className="space-y-1 text-[0.84rem]">
                {d.history.map((h, i) => (
                  <li key={i} className="flex justify-between gap-2">
                    <span>{h.label}</span>
                    <span className="num text-ink-3">{dt(h.at)}</span>
                  </li>
                ))}
              </ol>
            </Section>
            <div className="flex flex-wrap justify-end gap-2">
              <ReadOnlyGuard>
                {canCancel && (
                  <ReasonButton name="order.requestCancel" args={{ orderId: o.id, expectedVersion: o.version }} title="취소 요청" label="취소 사유" body="이미 생산이 시작된 경우 취소가 어려울 수 있습니다. 담당자가 확인 후 연락드립니다." variant="ghost" done="취소 요청을 보냈습니다." testid="portal-cancel-request">
                    취소 요청
                  </ReasonButton>
                )}
                <CmdButton name="order.reorder" args={{ orderId: o.id, clientKey: `re-${o.id.slice(4)}-${Date.now().toString(36)}` }} icon={<RotateCcw size={16} />} done="같은 내용으로 견적을 다시 요청했습니다." onDone={(r) => router.push(href(`/portal/rfq/${(r as { rfqId: string }).rfqId}`))} confirm={{ title: "같은 품목으로 다시 요청", body: "이 주문과 같은 품목·수량으로 새 견적을 요청합니다. 금액과 출하일은 지금 기준으로 다시 계산됩니다.", ok: "다시 요청" }} testid="portal-reorder">
                  같은 품목 다시 요청
                </CmdButton>
              </ReadOnlyGuard>
            </div>
          </div>
        );
      }}
    </Q>
  );
}
