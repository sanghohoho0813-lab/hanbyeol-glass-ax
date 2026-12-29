"use client";
/** 거래처: 견적 요청 상세 — 견적 확인 → 수락·발주 / 변경 요청 / 거절 · 요청 철회. 내부 원가·마진·생산 정보는 서버 응답에 없다. */
import { dayText } from "@/lib/shared/dateText";
import { useFreshOpen } from "@/lib/client/freshOpen";
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock, CheckCircle2, FileDown, Printer } from "lucide-react";
import { useCommand, useQuery } from "@/lib/client/data";
import { EDGE_LABEL, PRODUCT_LABEL } from "@/lib/client/labels";
import { day, dt, won } from "@/lib/client/format";
import { validLeftLabel } from "@/lib/shared/quoteDates";
import { Q, Section } from "@/components/common";
import { ReasonButton } from "@/components/actions";
import { PortalLink, ReadOnlyGuard, usePortal } from "@/components/shell/PortalShell";
import { FIX_CHECK, FixCautions, FixChanges, FixHypothesis, type Offer } from "@/components/quote/FixOffer";
import { Modal, useToast } from "@/components/ui/overlay";
import { Badge, Button, Card, ErrorBox, Field, Input, KV, LinkButton, Notice } from "@/components/ui/ui";

interface RD {
  rfq: { id: string; case_no: string; status: string; label: string; site_name: string; ship_to: string; requested_date: string | null; note: string; decline_reason: string; created_at: string; version: number; target_price: number | null; include_delivery: boolean; replyBy: string | null };
  lines: { line_no: number; label: string; kind: string; glass: string; note: string; width_mm: number; height_mm: number; qty: number; edge: string; holes: unknown[]; notches: number; cutouts: number }[];
  files: { id: string; name: string; size: number; from_source: boolean }[];
  quotes: { id: string; status: string; revision: number; supply_amount: number; vat: number; total: number; valid_until: string; ship_date: string; terms: string; customer_note: string; sent_at: string; decided_at: string | null; decision_note: string; version: number; expired: boolean; shipPassed?: boolean }[];
  quoteLines: { line_no: number; description: string; qty: number; area_m2: number; unit_price: number; amount: number }[];
  order: { id: string; case_no: string; customer_stage: string; status: string } | null;
  /** 제작 불가 회신에 함께 온 대안 사양 · 앞뒤로 이어진 요청 */
  offer: Offer | null;
  followUp: { id: string; case_no: string } | null;
  source: { id: string; case_no: string; changed: boolean } | null;
  today: string;
}

export default function PortalRfqPage({ params }: { params: Promise<{ rfqId: string }> }) {
  const { rfqId } = use(params);
  const q = useQuery<RD>("portal.rfq", { rfqId });
  const { href } = usePortal();
  return (
    <Q q={q} rows={8}>
      {(d) => {
        const qt = d.quotes.find((x) => ["SENT", "ACCEPTED", "CHANGE_REQUESTED", "EXPIRED", "ORDERED", "REJECTED"].includes(x.status));
        // 출하 가능일이 지난 견적은 발주할 수 없다 (서버도 같은 규칙으로 거부) — 새 출하일 요청으로 안내
        const shipPassed = !!qt && !!qt.shipPassed && !qt.expired && !d.order;
        // 수락만 되고 발주 확정 전에 멈춘 견적(ACCEPTED)도 이어서 발주할 수 있다
        const canDecide = qt && (qt.status === "SENT" || qt.status === "ACCEPTED") && !qt.expired && !shipPassed && !d.order;
        return (
          <div className="space-y-5">
            <div>
              <p className="num text-[0.8rem] font-bold text-ink-3">{d.rfq.case_no}</p>
              <h1 className="text-[1.5rem] font-extrabold tracking-tight">{d.rfq.site_name || "견적 요청"}</h1>
              <p className="mt-1 text-[0.84rem] text-ink-3">
                {dt(d.rfq.created_at)} 요청 · <Badge tone={d.rfq.status === "DECLINED" ? (d.offer && !d.followUp ? "theme" : "bad") : d.rfq.status === "QUOTED" ? "theme" : "info"}>{d.rfq.label}</Badge>
              </p>
            </div>
            {d.order && (
              <Notice tone="ok" title="발주가 확정되었습니다">
                <PortalLink href={`/portal/orders/${d.order.id}`} className="font-semibold underline">
                  주문 진행 보기
                </PortalLink>
              </Notice>
            )}
            {d.source && (
              <p className="text-[0.84rem] text-ink-3" data-testid="portal-fix-source">
                <PortalLink href={`/portal/rfq/${d.source.id}`} className="num inline-flex min-h-[44px] items-center font-semibold text-tink underline">
                  {d.source.case_no}
                </PortalLink>{" "}
                {d.source.changed ? "회신을 받고 사양을 고쳐 다시 요청한 건입니다." : "회신의 대안 사양으로 다시 요청한 건입니다."}
              </p>
            )}
            {d.rfq.status === "DECLINED" && !d.offer && <Notice tone="bad" title="이 사양으로는 제작이 어렵습니다"><span className="whitespace-pre-line wrap-any">{d.rfq.decline_reason}</span></Notice>}
            {d.rfq.status === "DECLINED" && d.offer && (
              <Card className="overflow-hidden" data-testid="portal-offer">
                <div className="border-b border-line px-5 py-4">
                  <p className="text-[0.8rem] font-bold text-ink-3">요청하신 사양 그대로는 제작이 어렵습니다</p>
                  <p className="mt-1 whitespace-pre-line wrap-any text-[0.88rem] text-ink-2">{d.rfq.decline_reason}</p>
                </div>
                <div className="px-5 py-4">
                  <h2 className="text-[1.15rem] font-extrabold tracking-tight">이렇게 바꾸면 만들 수 있습니다</h2>
                  <div className="mt-3">
                    <FixChanges changes={d.offer.changes} testid="portal-offer-changes" />
                    <FixCautions items={d.offer.cautions} />
                    <FixHypothesis show={d.offer.hypothesis} />
                  </div>
                  <p className="mt-3 text-[0.8rem] text-ink-3">
                    {FIX_CHECK} 금액과 출하 가능일은 다시 요청하시면 견적으로 보내드립니다.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {d.followUp ? (
                      <LinkButton href={href(`/portal/rfq/${d.followUp.id}`)} variant="primary" testid="portal-offer-followup">
                        다시 보낸 요청 {d.followUp.case_no} 보기
                      </LinkButton>
                    ) : (
                      <ReadOnlyGuard>
                        <LinkButton href={href(`/portal/request?fix=${d.rfq.id}`)} variant="primary" testid="portal-offer-accept">
                          바꾼 사양으로 견적 요청
                        </LinkButton>
                      </ReadOnlyGuard>
                    )}
                    <LinkButton href={href("/portal/inquiries")} variant="ghost">
                      담당자에게 문의
                    </LinkButton>
                  </div>
                </div>
              </Card>
            )}
            {["SUBMITTED", "IN_REVIEW", "CHANGE_REQUESTED"].includes(d.rfq.status) && (!qt || qt.status === "CHANGE_REQUESTED") && (
              <Notice tone="info" title={d.rfq.status === "CHANGE_REQUESTED" ? "변경 요청을 반영한 견적을 준비하고 있습니다" : "담당자가 견적을 준비하고 있습니다"}>
                <span data-testid="portal-reply-by">{d.rfq.replyBy ? <>회신 예정: <b>{dt(d.rfq.replyBy)}</b> (업무시간 기준) · </> : null}견적이 준비되면 이 화면과 포털 홈에 표시됩니다.</span>
              </Notice>
            )}
            {qt && (
              <Card className="overflow-hidden" data-testid="portal-quote">
                <div className="flex flex-wrap items-end justify-between gap-3 bg-surface-2 px-5 py-4">
                  <div>
                    <p className="text-[0.78rem] font-bold text-ink-3">견적 {qt.revision}차 · {dt(qt.sent_at)} 발송</p>
                    <p className="num mt-1 text-[1.9rem] font-extrabold leading-none" data-testid="portal-quote-total">
                      {won(qt.total)}
                    </p>
                    <p className="num mt-1 text-[0.78rem] text-ink-3">
                      공급가 {won(qt.supply_amount)} + 부가세 {won(qt.vat)}
                    </p>
                  </div>
                  <div className="text-[0.84rem] @2xl/main:text-right">
                    <p className={shipPassed ? "font-bold text-bad" : undefined}>
                      출하 가능일 <b className={shipPassed ? "line-through decoration-1" : undefined}>{day(qt.ship_date)}</b>
                      {shipPassed && " (지남)"}
                    </p>
                    <p className={qt.expired ? "font-bold text-bad" : "text-ink-3"}>
                      유효기간 {day(qt.valid_until)}
                      {qt.expired && " (만료)"}
                      {!qt.expired && qt.status === "SENT" && (() => {
                        const v = validLeftLabel(qt.valid_until, d.today);
                        return v ? <span className={v.urgent ? "ml-1 font-bold text-warn" : "ml-1"} data-testid="valid-left">({v.label})</span> : null;
                      })()}
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="tbl tbl-cards min-w-[480px]" data-cols="3">
                    <thead>
                      <tr>
                        <th>품목</th>
                        <th className="text-right">수량</th>
                        <th className="text-right">단가</th>
                        <th className="text-right">금액</th>
                      </tr>
                    </thead>
                    <tbody>
                      {d.quoteLines.map((l) => (
                        <tr key={l.line_no}>
                          <td className="text-[0.84rem]" data-c="sub">{l.description}</td>
                          <td className="num text-right" data-label="수량">{l.qty}</td>
                          <td className="num text-right" data-label="단가">{won(l.unit_price)}</td>
                          <td className="num text-right font-semibold" data-label="금액">{won(l.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {(qt.customer_note || qt.terms) && (
                  <div className="border-t border-line px-5 py-3 text-[0.82rem] text-ink-2">
                    {qt.customer_note && <p>{qt.customer_note}</p>}
                    {qt.terms && <p className="mt-1 text-ink-3">{qt.terms}</p>}
                  </div>
                )}
                {qt.status !== "SENT" && (
                  <div className="border-t border-line px-5 py-3 text-[0.84rem]">
                    {qt.status === "CHANGE_REQUESTED" && <p>변경 요청을 보냈습니다. 새 견적을 기다려주세요. ({qt.decision_note})</p>}
                    {qt.status === "REJECTED" && <p>이 견적을 거절했습니다. ({qt.decision_note})</p>}
                    {qt.status === "EXPIRED" && <p className="text-bad">유효기간이 지났습니다. 변경 요청으로 새 견적을 받아보세요.</p>}
                  </div>
                )}
                {qt.expired && qt.status === "SENT" && <p className="border-t border-line px-5 py-3 text-[0.84rem] text-bad">유효기간이 지나 발주할 수 없습니다. 아래 &lsquo;변경 요청&rsquo;으로 새 견적을 받아보세요.</p>}
                {shipPassed && (
                  <div className="border-t border-line bg-warn-soft/50 px-5 py-3 text-[0.86rem]" data-testid="portal-ship-passed">
                    <p className="font-bold text-warn">출하 가능일이 지나 이 견적으로는 발주할 수 없습니다</p>
                    <p className="mt-0.5 text-ink-2">지난 날짜로 납기를 약속하지 않도록 막아 두었습니다. &lsquo;새 출하일 요청&rsquo;을 누르면 같은 품목·수량으로 요청되고, 담당자가 지금 생산 일정으로 금액·출하일을 다시 계산해 새 견적을 보내드립니다.</p>
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3">
                  <LinkButton href={href(`/portal/rfq/${d.rfq.id}/print/${qt.id}`)} variant="ghost" className="mr-auto -ml-2" icon={<Printer size={16} />} testid="portal-quote-print">
                    견적서 인쇄 · PDF
                  </LinkButton>
                  <ReadOnlyGuard>
                    {shipPassed && (qt.status === "SENT" || qt.status === "ACCEPTED") && (
                      <>
                        <ReasonButton name="quote.reject" args={{ quoteId: qt.id, expectedVersion: qt.version }} title="견적 거절" label="거절 사유 (선택해서 알려주시면 다음 견적에 반영합니다)" min={1} variant="ghost" done="거절했습니다.">
                          거절
                        </ReasonButton>
                        <NewShipDateButton quoteId={qt.id} version={qt.version} shipDate={qt.ship_date} />
                      </>
                    )}
                    {(qt.status === "SENT" || qt.status === "EXPIRED") && !d.order && (
                      <ReasonButton name="quote.requestChange" args={{ quoteId: qt.id, expectedVersion: qt.version }} field="message" title="견적 변경 요청" label="원하시는 변경 (수량·납기·가공·단가 등)" variant="secondary" done="변경 요청을 보냈습니다." testid="portal-change">
                        변경 요청
                      </ReasonButton>
                    )}
                    {canDecide && (
                      <>
                        <ReasonButton name="quote.reject" args={{ quoteId: qt.id, expectedVersion: qt.version }} title="견적 거절" label="거절 사유 (선택해서 알려주시면 다음 견적에 반영합니다)" min={1} variant="ghost" done="거절했습니다.">
                          거절
                        </ReasonButton>
                        <AcceptButton d={d} />
                      </>
                    )}
                  </ReadOnlyGuard>
                </div>
              </Card>
            )}
            <Section primary title={`요청 품목 ${d.lines.length}종`}>
              <ul className="divide-y divide-line">
                {d.lines.map((l) => (
                  <li key={l.line_no} className="py-2.5 text-[0.86rem]">
                    <p className="font-semibold">
                      {l.line_no}. {l.label || PRODUCT_LABEL[l.kind]} <span className="num font-normal text-ink-3">× {l.qty}장</span>
                    </p>
                    <p className="num text-ink-2">
                      {l.width_mm}×{l.height_mm}mm · {l.glass} · {PRODUCT_LABEL[l.kind]} · {EDGE_LABEL[l.edge]}
                      {l.holes.length > 0 && ` · 타공 ${l.holes.length}`}
                    </p>
                    {l.note && <p className="wrap-any text-[0.8rem] font-semibold text-ink-2">메모: {l.note}</p>}
                  </li>
                ))}
              </ul>
              <div className="mt-3">
                <KV cols={2} items={[["납품지", d.rfq.ship_to || "—"], ["희망 출하일", day(d.rfq.requested_date)], ["배송", d.rfq.include_delivery ? "포함" : "직접 수령"], ["메모", d.rfq.note || "—"]]} />
              </div>
              {d.files.length > 0 && (
                <ul className="mt-3 space-y-1">
                  {d.files.map((f) => (
                    <li key={f.id}>
                      <a href={`/api/files/${f.id}`} className="inline-flex items-center gap-1.5 text-[0.82rem] font-semibold text-tink hover:underline">
                        <FileDown size={15} aria-hidden /> {f.name}
                        {f.from_source && <span className="font-normal text-ink-3">(이전 요청)</span>}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              {["SUBMITTED", "IN_REVIEW", "QUOTED", "CHANGE_REQUESTED"].includes(d.rfq.status) && !d.order && (
                <div className="mt-4 flex justify-end">
                  <ReadOnlyGuard>
                    <ReasonButton name="rfq.withdraw" args={{ rfqId: d.rfq.id, expectedVersion: d.rfq.version }} title="요청 철회" label="철회 사유 (선택)" min={0} variant="ghost" done="요청을 철회했습니다.">
                      요청 철회
                    </ReasonButton>
                  </ReadOnlyGuard>
                </div>
              )}
            </Section>
          </div>
        );
      }}
    </Q>
  );
}

/** 새 출하일 요청 (변경 요청 · 내용은 자동으로 채움) — 확인 후 보냄 · 담당자 접수함·회신 기한으로 연결된다 */
function NewShipDateButton({ quoteId, version, shipDate }: { quoteId: string; version: number; shipDate: string }) {
  const cmd = useCommand();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  async function go() {
    const r = await cmd.run("quote.requestChange", { quoteId, expectedVersion: version, message: `출하 가능일 ${dayText(shipDate)}이 지났습니다. 같은 품목·수량으로 새 출하일을 알려주세요.` });
    if (r) {
      setOpen(false);
      toast("ok", "새 출하일을 요청했습니다. 담당자가 다시 계산해 새 견적을 보내드립니다.");
    }
  }
  return (
    <>
      <Button size="lg" icon={<CalendarClock size={18} />} onClick={() => setOpen(true)} data-testid="portal-new-ship-date">
        새 출하일 요청
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="새 출하일 요청"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              닫기
            </Button>
            <Button size="lg" busy={cmd.busy} onClick={go} data-testid="portal-new-ship-date-ok">
              요청 보내기
            </Button>
          </>
        }
      >
        <p className="text-[0.9rem] text-ink-2">같은 품목·수량으로 새 출하일을 요청합니다. 담당자가 지금 생산 일정으로 금액·출하일을 다시 계산해 새 견적을 보내드리며, 회신 예정 시각은 이 화면에 표시됩니다.</p>
        <ErrorBox error={cmd.error} />
      </Modal>
    </>
  );
}

function AcceptButton({ d }: { d: RD }) {
  const qt = d.quotes.find((x) => x.status === "SENT" || x.status === "ACCEPTED")!;
  const accept = useCommand();
  const confirm = useCommand();
  const toast = useToast();
  const router = useRouter();
  const { href } = usePortal();
  const [po, setPo] = useState("");
  const [site, setSite] = useState(d.rfq.site_name);
  const [shipTo, setShipTo] = useState(d.rfq.ship_to);
  const { open, close, openFresh, discard } = useFreshOpen([d.rfq.site_name, d.rfq.ship_to], () => {
    setSite(d.rfq.site_name);
    setShipTo(d.rfq.ship_to);
    setPo("");
    accept.setError(null);
    confirm.setError(null);
  });
  async function go() {
    // 이미 수락만 된 견적은 수락을 건너뛰고 발주 확정만
    const a = qt.status === "ACCEPTED" ? { status: "ACCEPTED", expired: false } : await accept.run<{ status: string; expired: boolean }>("quote.accept", { quoteId: qt.id, expectedVersion: qt.version });
    if (!a) return;
    if (a.expired) {
      close();
      toast("warn", "유효기간이 지나 견적이 만료되었습니다. 변경 요청으로 새 견적을 받아주세요.");
      return;
    }
    const o = await confirm.run<{ orderId: string }>("order.confirm", { quoteId: qt.id, poNo: po, siteName: site, shipTo });
    if (o) {
      close();
      toast("ok", "발주가 확정되었습니다. 진행 상황은 기록되는 대로 이 화면에서 확인할 수 있습니다.");
      router.push(href(`/portal/orders/${o.orderId}`));
    }
  }
  return (
    <>
      <Button size="lg" icon={<CheckCircle2 size={18} />} onClick={openFresh} data-testid="portal-accept">
        이 견적으로 발주
      </Button>
      <Modal
        open={open}
        onClose={close}
        discard={discard}
        title="발주 확정"
        footer={
          <Button size="lg" busy={accept.busy || confirm.busy} onClick={go} data-testid="portal-accept-ok">
            발주 확정
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-[0.9rem]">
            <b className="num">{won(qt.total)}</b> (부가세 포함) · 출하 예정 <b>{day(qt.ship_date)}</b>
          </p>
          <Field label="현장명" htmlFor="po-site">
            <Input id="po-site" value={site} onChange={(e) => setSite(e.target.value)} />
          </Field>
          <Field label="납품지" htmlFor="po-to">
            <Input id="po-to" value={shipTo} onChange={(e) => setShipTo(e.target.value)} />
          </Field>
          <Field label="귀사 발주 번호 (선택)" htmlFor="po-no">
            <Input id="po-no" value={po} onChange={(e) => setPo(e.target.value)} />
          </Field>
          <ErrorBox error={accept.error ?? confirm.error} />
        </div>
      </Modal>
    </>
  );
}
