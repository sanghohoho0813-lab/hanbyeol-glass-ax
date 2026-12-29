"use client";
/** 출하·매출 — 출하 대기 → 출하(운송비) → 인수 → 청구 → 입금. 출하·청구·입금은 서로 다른 상태로 관리한다. */
import Link from "next/link";
import { useGlass } from "@/lib/client/glass";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Download, Printer, Truck } from "lucide-react";
import { useCommand, useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { INVOICE_STATUS, ORDER_STATUS_LABEL, ORDER_TONE, PAY_METHOD, SHIP_STATUS } from "@/lib/client/labels";
import { day, dt, man, todayStr, won } from "@/lib/client/format";
import { downloadCsv, fetchAllRows } from "@/lib/client/csv";
import { CaseNo, Q, SB, Section, VBars } from "@/components/common";
import { ListSearch, MoreRow, useListArgs, type ListArgs } from "@/components/lists";
import { CmdButton, ReasonButton } from "@/components/actions";
import { CmdForm } from "@/components/forms/CmdForm";
import { Modal, useToast } from "@/components/ui/overlay";
import { Badge, Button, Empty, ErrorBox, Field, Input, LinkButton, PageHead, Stat, Tabs, cx } from "@/components/ui/ui";

interface FD {
  ready: { id: string; case_no: string; status: string; promised_date: string | null; planned_ship_date: string | null; site_name: string; ship_to: string; customer_name: string; lines: { id: string; lineNo: number; description: string; qty: number; passed: number; shipped: number }[] | null }[];
  shipments: { id: string; shipment_no: string; status: string; planned_date: string; dispatched_at: string | null; delivered_at: string | null; lines: { orderLineId: string; qty: number }[]; vehicle: string; driver: string; delivery_cost?: number | null; version: number; case_no: string; order_id: string; customer_name: string; invoiced: boolean }[];
  unbilled: FD["shipments"];
  counts: { shipments: number; moving: number; unbilled: number; invoices: number; payments: number };
  invoices: { id: string; invoice_no: string; order_id: string; shipment_id: string | null; issued_on: string; due_on: string; supply_amount: number; vat: number; total: number; status: string; version: number; case_no: string; customer_name: string; outstanding: number }[];
  payments: { id: string; invoice_no: string; customer_name: string; amount: number; paid_on: string; method: string; status: string; note: string }[];
  aging: { notDue: number; d1_30: number; d31_60: number; d61: number; total: number } | null;
  revenue: { month: string; revenue: number; shipments: number }[];
}

export default function FinancePage() {
  return (
    <Suspense>
      <Finance />
    </Suspense>
  );
}

function Finance() {
  const sp = useSearchParams();
  const { me } = useSession();
  const priceOk = me?.role !== "production";
  const [tab, setTab] = useState<"ready" | "ship" | "bill" | "rev" | "close">(sp.get("tab") === "bill" ? "bill" : "ready");
  const list = useListArgs();
  const q = useQuery<FD>("finance.overview", list.args, { keep: true });
  return (
    <div>
      <PageHead title="출하·매출" sub="출하 → 인수 → 청구 → 입금을 따로 관리합니다. 미청구와 기한 지난 미수금은 놓치지 않게 먼저 보여줍니다." />
      <Q q={q} rows={8}>
        {(d) => {
          const unbilledN = d.counts.unbilled;
          const readyN = d.ready.filter((o) => (o.lines ?? []).some((l) => l.passed > l.shipped)).length;
          return (
            <div className="space-y-5" data-tour="finance-flow">
              <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
                <Stat label="출하 가능 주문" value={readyN} sub="검사 합격 · 미출하 수량 있음" onClick={() => setTab("ready")} />
                <Stat label="출하 예정·운송 중" value={d.counts.moving} onClick={() => setTab("ship")} />
                {priceOk && <Stat label="출하 후 미청구" value={unbilledN} tone={unbilledN ? "warn" : undefined} onClick={() => setTab("bill")} testid="unbilled" />}
                {priceOk && d.aging && <Stat label="미수금" value={man(d.aging.total)} sub={`기한 경과 ${man(d.aging.d1_30 + d.aging.d31_60 + d.aging.d61)}`} tone={d.aging.d31_60 + d.aging.d61 > 0 ? "bad" : undefined} onClick={() => setTab("bill")} />}
              </div>
              <Tabs value={tab} onChange={setTab} items={[{ id: "ready", label: "출하 대기", count: readyN }, { id: "ship", label: "출하" }, ...(priceOk ? [{ id: "bill" as const, label: "청구·입금", count: unbilledN }, { id: "rev" as const, label: "월별 매출" }, { id: "close" as const, label: "월 마감 점검" }] : [])]} />
              {tab === "ready" && <Ready d={d} preselect={sp.get("order")} />}
              {tab === "ship" && <Shipments d={d} priceOk={priceOk} list={list} busy={q.refreshing} />}
              {tab === "bill" && priceOk && <Billing d={d} list={list} busy={q.refreshing} />}
              {tab === "close" && priceOk && <MonthClose />}
              {tab === "rev" && priceOk && (
                <Section title="월별 출하 매출" sub="출하 기준 (청구·입금과 별도)">
                  <VBars items={d.revenue.map((r) => ({ label: r.month.slice(2), value: r.revenue }))} format={man} />
                </Section>
              )}
            </div>
          );
        }}
      </Q>
    </div>
  );
}

function Ready({ d, preselect }: { d: FD; preselect: string | null }) {
  const list = d.ready.filter((o) => (o.lines ?? []).some((l) => l.passed > l.shipped));
  const [open, setOpen] = useState<string | null>(preselect && list.some((o) => o.id === preselect) ? preselect : null);
  const order = list.find((o) => o.id === open);
  return (
    <Section primary title="출하할 수 있는 주문" sub="검사 합격 수량 − 이미 출하한 수량 · 부분 출하 가능">
      {list.length === 0 ? (
        <Empty title="출하할 수 있는 수량이 없습니다." />
      ) : (
        <ul className="divide-y divide-line">
          {list.map((o) => (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="truncate text-[0.88rem] font-semibold">
                  <CaseNo v={o.case_no} href={`/ax/orders/${o.id}`} /> {o.customer_name} <Badge tone={ORDER_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status as keyof typeof ORDER_STATUS_LABEL]}</Badge>
                </p>
                <p className="text-[0.76rem] text-ink-3">
                  약속 {day(o.promised_date)} · {(o.lines ?? []).map((l) => `${l.lineNo}번 ${l.passed - l.shipped}장`).join(" · ")}
                </p>
              </div>
              <Button size="sm" icon={<Truck size={15} />} onClick={() => setOpen(o.id)} data-testid="shipment-new">
                출하 만들기
              </Button>
            </li>
          ))}
        </ul>
      )}
      {order && <ShipmentModal order={order} onClose={() => setOpen(null)} />}
    </Section>
  );
}

function ShipmentModal({ order, onClose }: { order: FD["ready"][number]; onClose: () => void }) {
  const glass = useGlass();
  const cmd = useCommand();
  const toast = useToast();
  const lines = (order.lines ?? []).filter((l) => l.passed > l.shipped);
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(lines.map((l) => [l.id, l.passed - l.shipped])));
  const [date, setDate] = useState(todayStr());
  const [vehicle, setVehicle] = useState("");
  const [driver, setDriver] = useState("");
  async function go() {
    const r = await cmd.run("shipment.create", { orderId: order.id, plannedDate: date, lines: lines.map((l) => ({ orderLineId: l.id, qty: qty[l.id] ?? 0 })).filter((x) => x.qty > 0), vehicle, driver });
    if (r) {
      toast("ok", "출하 예정을 만들었습니다. 차량이 출발하면 '출하'를 누르세요.");
      onClose();
    }
  }
  return (
    <Modal open onClose={onClose} discard={() => {}} title={`출하 만들기 · ${order.case_no}`} footer={<Button busy={cmd.busy} onClick={go} data-testid="shipment-create-ok">출하 예정 저장</Button>}>
      <div className="space-y-3">
        {lines.map((l) => (
          <div key={l.id} className="flex items-end justify-between gap-2 rounded-xl border border-line p-3">
            <p className="min-w-0 flex-1 text-[0.84rem] font-semibold">
              {l.lineNo}. {glass.text(l.description)}
              <span className="block text-[0.72rem] font-normal text-ink-3">
                출하 가능 {l.passed - l.shipped}장 (합격 {l.passed} · 출하 {l.shipped} / 주문 {l.qty})
              </span>
            </p>
            <Field label="출하 수량" htmlFor={`sq-${l.id}`}>
              <Input id={`sq-${l.id}`} type="number" min={0} max={l.passed - l.shipped} className="h-11 w-24 text-center font-bold" value={qty[l.id] ?? 0} onChange={(e) => setQty({ ...qty, [l.id]: Math.min(l.passed - l.shipped, Math.max(0, Number(e.target.value) || 0)) })} />
            </Field>
          </div>
        ))}
        <div className="grid grid-cols-2 gap-3">
          <Field label="출하 예정일" htmlFor="sh-date">
            <Input id="sh-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="차량" htmlFor="sh-v">
            <Input id="sh-v" value={vehicle} onChange={(e) => setVehicle(e.target.value)} placeholder="예: 5톤 윙바디" />
          </Field>
        </div>
        <Field label="기사" htmlFor="sh-d">
          <Input id="sh-d" value={driver} onChange={(e) => setDriver(e.target.value)} />
        </Field>
        <p className="text-[0.76rem] text-ink-3">납품지: {order.ship_to || order.site_name || "미기재"}</p>
        <ErrorBox error={cmd.error} />
      </div>
    </Modal>
  );
}

function Shipments({ d, priceOk, list, busy }: { d: FD; priceOk: boolean; list: ListArgs; busy: boolean }) {
  return (
    <Section primary title="출하 기록" sub="아직 끝나지 않은 출하부터 보여 줍니다 · 출하 시 실제 운송비를 기록하면 원가 정산에 반영됩니다 (미기록이면 추정·표시)" right={<ListSearch list={list} placeholder="출하 번호·사건번호·거래처" busy={busy} />}>
      {d.shipments.length === 0 ? (
        <Empty title={list.q ? `‘${list.q}’에 맞는 출하가 없습니다.` : "출하 기록이 없습니다."} />
      ) : (
      <>
        <ul className="space-y-2">
          {d.shipments.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line px-3 py-2.5">
              <div className="min-w-0 text-[0.84rem]">
                <p className="font-semibold">
                  {s.shipment_no} · <Link href={`/ax/orders/${s.order_id}`} className="hover:underline">{s.case_no}</Link> {s.customer_name}
                </p>
                <p className="text-[0.74rem] text-ink-3">
                  {s.lines.reduce((t, l) => t + l.qty, 0)}장 · 예정 {day(s.planned_date)}
                  {s.dispatched_at && ` · 출발 ${dt(s.dispatched_at)}`}
                  {s.delivered_at && ` · 인수 ${dt(s.delivered_at)}`}
                  {s.vehicle && ` · ${s.vehicle}`}
                  {priceOk && s.delivery_cost !== undefined && ` · 운송비 ${s.delivery_cost === null ? "미기록" : won(s.delivery_cost)}`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <SB map={SHIP_STATUS} v={s.status} />
                {priceOk && s.invoiced && <Badge tone="ok">청구됨</Badge>}
                <LinkButton href={`/ax/finance/shipments/${s.id}/print`} size="sm" variant="ghost" icon={<Printer size={14} />} testid="shipment-print" label={`${s.shipment_no} ${priceOk ? "거래명세서" : "출고증"} 보기`}>
                  {priceOk ? "거래명세서" : "출고증"}
                </LinkButton>
                {s.status === "PLANNED" && (
                  <>
                    <CmdForm
                      name="shipment.dispatch"
                      title={`출하 · ${s.shipment_no}`}
                      button="출하"
                      variant="primary"
                      fixed={{ shipmentId: s.id, expectedVersion: s.version }}
                      intro="차량이 출발할 때 누릅니다. 거래처 화면에 '출하'로 표시됩니다."
                      fields={[
                        { k: "vehicle", label: "차량", type: "text", optional: true, initial: s.vehicle },
                        { k: "driver", label: "기사", type: "text", optional: true, initial: s.driver },
                        ...(priceOk ? [{ k: "deliveryCost", label: "실제 운송비 (원)", type: "number" as const, optional: true, hint: "원가 정산에 사용 — 모르면 비워두세요 (미기록 표시)" }] : []),
                      ]}
                      done="출하했습니다."
                      testid="shipment-dispatch"
                    />
                    <ReasonButton name="shipment.cancel" args={{ shipmentId: s.id, expectedVersion: s.version }} title="출하 취소" label="사유" size="sm" variant="ghost" done="출하 예정을 취소했습니다.">
                      취소
                    </ReasonButton>
                  </>
                )}
                {s.status === "DISPATCHED" && (
                  <CmdForm name="shipment.deliver" title={`인수 완료 · ${s.shipment_no}`} button="인수 완료" variant="primary" fixed={{ shipmentId: s.id, expectedVersion: s.version }} fields={[{ k: "receivedBy", label: "인수자", type: "text", optional: true }]} done="인수 완료로 기록했습니다." testid="shipment-deliver" />
                )}
              </div>
            </li>
          ))}
        </ul>
        <MoreRow shown={d.shipments.length} total={d.counts.shipments} onMore={list.more} busy={busy} className="-mx-5 mt-3" />
      </>
      )}
    </Section>
  );
}

function Billing({ d, list, busy }: { d: FD; list: ListArgs; busy: boolean }) {
  const a = d.aging;
  const unbilled = d.unbilled;
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  async function exportInvoices() {
    setExporting(true);
    try {
      downloadCsv(`invoices-${todayStr()}`, await fetchAllRows("invoices"), [
        ["invoice_no", "청구 번호"],
        ["case_no", "사건번호"],
        ["customer_name", "거래처"],
        ["issued_on", "발행일"],
        ["due_on", "결제 기한"],
        ["supply_amount", "공급가"],
        ["vat", "부가세"],
        ["total", "합계"],
        ["outstanding", "미수"],
        ["status", "상태"],
      ]);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setExporting(false);
    }
  }
  return (
    <div className="space-y-5">
      {unbilled.length > 0 && (
        <Section primary title={`출하 후 미청구 ${d.counts.unbilled}건`} sub="물건은 나갔지만 청구서를 발행하지 않았습니다">
          <ul className="divide-y divide-line">
            {unbilled.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[0.84rem]">
                <span>
                  {s.shipment_no} · <CaseNo v={s.case_no} href={`/ax/orders/${s.order_id}`} /> {s.customer_name} · {s.lines.reduce((t, l) => t + l.qty, 0)}장 · {day(s.dispatched_at)}
                </span>
                <CmdForm
                  name="invoice.issue"
                  title={`청구서 발행 · ${s.shipment_no}`}
                  button="청구서 발행"
                  variant="primary"
                  fixed={{ orderId: s.order_id, shipmentId: s.id }}
                  intro="이 출하 수량 × 주문 단가로 청구합니다. 결제 기한은 거래처 결제 조건으로 계산됩니다."
                  fields={[
                    { k: "issuedOn", label: "발행일", type: "date", today: true },
                    { k: "dueOn", label: "결제 기한 (비우면 결제 조건)", type: "date", optional: true },
                  ]}
                  done="청구서를 발행했습니다."
                  testid="invoice-issue"
                />
              </li>
            ))}
          </ul>
          <MoreRow shown={unbilled.length} total={d.counts.unbilled} hint="위에서부터 처리하면 다음 건이 올라옵니다" />
        </Section>
      )}
      {a && (
        <div className="grid grid-cols-2 gap-3 @4xl/main:grid-cols-5">
          {/* 좁은 화면에서는 합계가 한 줄 전체 (홀수 칸이 비지 않게) */}
          <div className="col-span-2 grid @4xl/main:col-span-1">
            <Stat label="미수 합계" value={man(a.total)} />
          </div>
          <Stat label="기한 전" value={man(a.notDue)} />
          <Stat label="1~30일 경과" value={man(a.d1_30)} tone={a.d1_30 ? "warn" : undefined} />
          <Stat label="31~60일 경과" value={man(a.d31_60)} tone={a.d31_60 ? "bad" : undefined} />
          <Stat label="61일 이상" value={man(a.d61)} tone={a.d61 ? "bad" : undefined} />
        </div>
      )}
      <Section
        title="청구서"
        sub="받을 돈이 남은 청구서를 기한이 빠른 순으로 먼저 보여 줍니다"
        right={
          <div className="flex flex-wrap items-center gap-2">
            <ListSearch list={list} placeholder="청구 번호·사건번호·거래처" busy={busy} />
            <Button size="sm" variant="secondary" icon={<Download size={15} />} busy={exporting} onClick={exportInvoices} data-testid="invoice-csv">
              전체 CSV
            </Button>
          </div>
        }
      >
        {d.invoices.length === 0 ? (
          <Empty title={list.q ? `‘${list.q}’에 맞는 청구서가 없습니다.` : "청구서가 없습니다."} />
        ) : (
        <>
          <div className="-mx-5 overflow-x-auto border-t border-line">
            <table className="tbl tbl-cards min-w-[760px]">
              <thead>
                <tr>
                  <th>청구</th>
                  <th>거래처</th>
                  <th>발행 · 기한</th>
                  <th className="text-right">합계</th>
                  <th className="text-right">미수</th>
                  <th>상태</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {d.invoices.map((i) => {
                  const overdue = ["ISSUED", "PARTIALLY_PAID"].includes(i.status) && i.due_on < todayStr();
                  return (
                    <tr key={i.id} className="hov-row">
                      <td className="num font-semibold" data-c="title">
                        {i.invoice_no}
                        <span className="block text-[0.7rem] font-normal text-ink-3">{i.case_no}</span>
                      </td>
                      <td className="max-w-[160px] truncate" data-c="sub">{i.customer_name}</td>
                      <td className="num text-[0.8rem]" data-c="full" data-label="발행 · 기한">
                        {day(i.issued_on)} · <span className={cx(overdue && "font-bold text-bad")}>{day(i.due_on)}</span>
                      </td>
                      <td className="num text-right" data-label="합계">{won(i.total)}</td>
                      <td className={cx("num text-right font-semibold", i.outstanding > 0 && overdue && "text-bad")} data-label="미수">{i.outstanding ? won(i.outstanding) : "—"}</td>
                      <td data-c="tag">
                        <SB map={INVOICE_STATUS} v={i.status} />
                      </td>
                      <td className="whitespace-nowrap text-right" data-c="act">
                        {["ISSUED", "PARTIALLY_PAID"].includes(i.status) && (
                          <CmdForm
                            name="payment.record"
                            title={`입금 기록 · ${i.invoice_no}`}
                            button="입금"
                            fixed={{ invoiceId: i.id }}
                            fields={[
                              { k: "amount", label: "입금액 (원)", type: "number", initial: i.outstanding },
                              { k: "paidOn", label: "입금일", type: "date", today: true },
                              { k: "method", label: "결제 수단", type: "select", options: Object.entries(PAY_METHOD) },
                              { k: "note", label: "메모", type: "text", optional: true },
                            ]}
                            done="입금을 기록했습니다."
                            testid="payment-record"
                          />
                        )}
                        {i.status !== "VOID" && (
                          <ReasonButton name="invoice.void" args={{ invoiceId: i.id, expectedVersion: i.version }} title="청구 취소" label="취소 사유" body="입금이 있는 청구는 먼저 입금을 정정해야 합니다." size="sm" variant="ghost" done="청구를 취소했습니다.">
                            취소
                          </ReasonButton>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <MoreRow shown={d.invoices.length} total={d.counts.invoices} onMore={list.more} busy={busy} className="-mx-5" flush />
        </>
        )}
      </Section>
      <Section title="입금 기록">
        {d.payments.length === 0 ? (
          <Empty title={list.q ? `‘${list.q}’에 맞는 입금 기록이 없습니다.` : "입금 기록이 없습니다."} />
        ) : (
        <>
          <ul className="divide-y divide-line">
            {d.payments.map((p) => (
              <li key={p.id} className={cx("flex flex-wrap items-center justify-between gap-2 py-2 text-[0.84rem]", p.status !== "ACTIVE" && "opacity-50")}>
                <span className="min-w-0 flex-[1_1_10rem]">
                  <b className="block font-semibold @2xl/main:inline">{p.customer_name}</b>
                  <span className="text-ink-3">
                    <span className="hidden @2xl/main:inline"> · </span>
                    <span className="num">{day(p.paid_on)}</span> · {PAY_METHOD[p.method] ?? p.method} · <span className="num whitespace-nowrap">{p.invoice_no}</span>
                    {p.note && ` · ${p.note}`}
                  </span>
                </span>
                <span className="ml-auto flex items-center gap-1">
                  <span className="num font-semibold">{won(p.amount)}</span>
                  {p.status === "ACTIVE" ? (
                    <ReasonButton name="payment.void" args={{ paymentId: p.id }} title="입금 정정 (취소)" label="정정 사유" size="sm" variant="ghost" done="입금을 정정했습니다.">
                      정정
                    </ReasonButton>
                  ) : (
                    <Badge>정정됨</Badge>
                  )}
                </span>
              </li>
            ))}
          </ul>
          <MoreRow shown={d.payments.length} total={d.counts.payments} onMore={list.more} busy={busy} className="-mx-5" />
        </>
        )}
      </Section>
    </div>
  );
}

interface CloseD {
  month: string;
  totals: { shippedValue: number; invoicedSupply: number; invoicedTotal: number; collected: number; arStart: number; arEnd: number };
  checks: { key: string; label: string; ok: boolean; count: number; detail: string; route?: string; advisory?: boolean }[];
  ready: boolean;
  summary: string;
}

/** 월 마감 점검 — 매출·청구·입금·미수·재고·주문 수량을 기록에서 다시 계산해 대조 */
function MonthClose() {
  const [month, setMonth] = useState(() => todayStr().slice(0, 7));
  const q = useQuery<CloseD>("close.check", { month });
  return (
    <Section
      primary
     
      title="월 마감 점검"
      sub="기록에서 다시 계산해 서로 맞는지 대조합니다. 안내 항목(회색)은 마감을 막지 않습니다."
      right={
        <label className="flex items-center gap-2 text-[0.8rem] font-semibold text-ink-2">
          마감 월
          <Input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} className="h-9 w-auto" aria-label="마감 월" data-testid="close-month" />
        </label>
      }
      testid="month-close"
    >
      <Q q={q} rows={5}>
        {(d) => (
          <div className="space-y-4">
            <div className={cx("rounded-xl border p-3 text-[0.9rem] font-bold", d.ready ? "border-ok/30 bg-ok-soft text-ok" : "border-warn/30 bg-warn-soft text-warn")} data-testid="close-summary">
              {d.summary}
            </div>
            <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-3">
              <Stat label="출하 매출 (공급가)" value={man(d.totals.shippedValue)} />
              <Stat label="청구 (공급가)" value={man(d.totals.invoicedSupply)} sub={`부가세 포함 ${man(d.totals.invoicedTotal)}`} />
              <Stat label="입금" value={man(d.totals.collected)} />
              <Stat label="미수 기초" value={man(d.totals.arStart)} />
              <Stat label="미수 기말" value={man(d.totals.arEnd)} />
            </div>
            <ul className="divide-y divide-line" data-testid="close-checks">
              {d.checks.map((c) => (
                <li key={c.key} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-[0.86rem]" data-testid={`close-${c.key}`}>
                  <span className="min-w-0">
                    <span className="font-semibold">{c.label}</span>
                    <span className="block text-[0.76rem] text-ink-3">{c.detail}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <Badge tone={c.ok ? "ok" : c.advisory ? "neutral" : "bad"}>{c.ok ? "일치" : c.advisory ? "확인 권장" : "확인 필요"}</Badge>
                    {!c.ok && c.route && (
                      <Link href={c.route} className="hov text-[0.78rem] font-semibold text-tink hover:underline">
                        이동
                      </Link>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Q>
    </Section>
  );
}
