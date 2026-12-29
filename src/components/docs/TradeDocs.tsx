"use client";
/** 거래 문서 본문 — 견적서 · 거래명세서(출고증). 내부 AX와 거래처 포털이 같은 부품을 쓴다 (내용은 서버가 역할별로 정함) */
import { useQuery } from "@/lib/client/data";
import { EDGE_LABEL, INTERLAYER_LABEL, PRODUCT_LABEL } from "@/lib/client/labels";
import { num, ymd } from "@/lib/client/format";
import { hangulWon } from "@/lib/shared/hangulMoney";
import type { CompanyInfo } from "@/lib/shared/companyInfo";
import { Q } from "@/components/common";
import { LinkButton, Notice } from "@/components/ui/ui";
import { DocPaper, DocQr, type Stamp } from "./DocPaper";
import Link from "next/link";

interface Supplier {
  name: string;
  bizNo: string;
  info: CompanyInfo;
  missing: string[];
}
interface Party {
  customer_name: string;
  customer_biz_no: string;
  customer_phone: string;
  customer_address: string;
}
interface QuoteDoc {
  quote: Party & { id: string; rfq_id: string; case_no: string; status: string; revision: number; supply_amount: number; vat: number; total: number; valid_until: string; ship_date: string; terms: string; customer_note: string; sent_at: string | null; created_at: string; data_class: string; site_name: string; ship_to: string; include_delivery: boolean };
  lines: { line_no: number; description: string; qty: number; area_m2: number; unit_price: number; amount: number; label: string; kind: string; plies: { materialId: string }[]; interlayer: string | null; width_mm: number; height_mm: number; edge: string; holes: number; notches: number; cutouts: number }[];
  supplier: Supplier;
  stamp: Stamp | null;
  today: string;
}
interface StatementDoc {
  shipment: Party & { id: string; order_id: string; shipment_no: string; status: string; planned_date: string | null; dispatched_at: string | null; delivered_at: string | null; vehicle: string; driver: string; received_by: string; data_class: string; case_no: string; po_no: string; site_name: string; ship_to: string };
  lines: { line_no: number; description: string; order_qty: number; qty: number; unit_price?: number; amount?: number }[];
  withPrice: boolean;
  supply: number | null;
  vat: number | null;
  total: number | null;
  invoice: { invoice_no: string; issued_on: string; due_on: string; supply_amount: number; total: number } | null;
  supplier: Supplier;
  stamp: Stamp | null;
  today: string;
}

const dot = (v: string | null | undefined) => (v ? ymd(v).replace(/-/g, ".") : "—");

/** 내부 화면에만: 문서에 필요한 회사 정보가 비어 있으면 어디서 넣는지 안내 (값을 지어내지 않음) */
export function MissingInfoNotice({ missing }: { missing: string[] }) {
  if (!missing.length) return null;
  return (
    <Notice tone="warn" title={`회사 정보 ${missing.length}개가 비어 있습니다: ${missing.join(" · ")}`}>
      비어 있는 항목은 문서에 찍히지 않습니다.{" "}
      <Link href="/ax/settings?tab=doc" className="font-semibold underline" data-testid="doc-missing-link">
        설정 › 문서 정보
      </Link>
      에서 대표가 입력할 수 있습니다.
    </Notice>
  );
}

function SupplierBox({ s }: { s: Supplier }) {
  const rows: [string, string][] = [
    ["등록번호", s.bizNo],
    ["상호", s.name],
    ["대표자", s.info.ceoName],
    ["주소", s.info.address],
    ["업태 · 종목", [s.info.bizType, s.info.bizItem].filter(Boolean).join(" · ")],
    ["전화 · 팩스", [s.info.phone, s.info.fax && `F ${s.info.fax}`].filter(Boolean).join(" · ")],
    ["이메일", s.info.email],
  ];
  return <PartyTable head="공급자" rows={rows.filter(([, v]) => v)} testid="doc-supplier" />;
}

function PartyTable({ head, rows, testid }: { head: string; rows: [string, string][]; testid?: string }) {
  return (
    <table className="text-[12px]" data-testid={testid}>
      <tbody>
        {rows.map(([k, v], i) => (
          <tr key={k}>
            {i === 0 && (
              <th rowSpan={rows.length} style={{ width: 26, whiteSpace: "normal", padding: "4px 5px", lineHeight: 1.35 }}>
                {head}
              </th>
            )}
            <th style={{ width: 82 }}>{k}</th>
            <td className="wrap-any">{v}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function spec(l: QuoteDoc["lines"][number]) {
  const glass = `${PRODUCT_LABEL[l.kind as keyof typeof PRODUCT_LABEL] ?? l.kind} ${l.plies.map((p) => p.materialId).join("+")}${l.interlayer ? ` (${INTERLAYER_LABEL[l.interlayer as keyof typeof INTERLAYER_LABEL] ?? l.interlayer})` : ""}`;
  const work = [EDGE_LABEL[l.edge as keyof typeof EDGE_LABEL], l.holes > 0 && `타공 ${l.holes}`, l.notches > 0 && `따내기 ${l.notches}`, l.cutouts > 0 && `도려내기 ${l.cutouts}`].filter(Boolean).join(" · ");
  return { glass, work };
}

function Totals({ supply, vat, total }: { supply: number; vat: number; total: number }) {
  return (
    <table className="mt-3">
      <tbody>
        <tr>
          <th style={{ width: 90 }}>공급가액</th>
          <td className="num text-right">{num(supply)}</td>
          <th style={{ width: 70 }}>부가세</th>
          <td className="num text-right">{num(vat)}</td>
          <th style={{ width: 70 }}>합계</th>
          <td className="num text-right text-[15px] font-bold" data-testid="doc-total">
            {num(total)}원
          </td>
        </tr>
      </tbody>
    </table>
  );
}

export function QuoteDocView({ quoteId, portal, qrPath }: { quoteId: string; portal?: boolean; qrPath: (rfqId: string) => string }) {
  const q = useQuery<QuoteDoc>(portal ? "portal.docQuote" : "doc.quote", { quoteId });
  return (
    <Q q={q} rows={10}>
      {(d) => {
        const t = d.quote;
        return (
          <DocPaper title={`견적서 ${t.case_no} ${t.revision}차`} fileName={`견적서_${t.case_no}_${t.revision}차_${t.customer_name}`} dataClass={t.data_class} stamp={d.stamp} notice={<MissingInfoNotice missing={d.supplier.missing} />} testid="doc-quote">
            <h1 className="mb-4 text-center text-[30px] font-extrabold tracking-[0.5em]" style={{ paddingLeft: "0.5em" }}>
              견적서
            </h1>
            <div className="mb-3 grid grid-cols-2 items-start gap-4">
              <div>
                <p className="mb-2 text-[19px] font-bold">
                  {t.customer_name} <span className="text-[14px] font-semibold">귀하</span>
                </p>
                <table className="text-[12px]">
                  <tbody>
                    <tr>
                      <th style={{ width: 82 }}>견적번호</th>
                      <td className="num">
                        {t.case_no} · {t.revision}차
                      </td>
                    </tr>
                    <tr>
                      <th>견적일</th>
                      <td className="num">{dot(t.sent_at ?? t.created_at)}</td>
                    </tr>
                    <tr>
                      <th>유효기간</th>
                      <td className="num font-semibold">{dot(t.valid_until)} 까지</td>
                    </tr>
                    <tr>
                      <th>출하 가능일</th>
                      <td className="num font-semibold">{dot(t.ship_date)}</td>
                    </tr>
                    <tr>
                      <th>현장</th>
                      <td className="wrap-any">{t.site_name || "—"}</td>
                    </tr>
                    <tr>
                      <th>납품지</th>
                      <td className="wrap-any">{t.include_delivery ? t.ship_to || "—" : "거래처 직접 수령"}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <SupplierBox s={d.supplier} />
            </div>
            <p className="keep mb-3 border border-[#c4cad1] bg-[#f8f9fa] px-3 py-2 text-[14px]">
              합계 금액 <b data-testid="doc-hangul">{hangulWon(t.total)}</b> <span className="num font-bold">(₩{num(t.total)})</span> <span className="text-[12px] text-[#555d66]">부가세 포함</span>
            </p>
            <table data-testid="doc-lines">
              <thead>
                <tr>
                  <th style={{ width: 30 }}>No</th>
                  <th>품명 · 재질 · 가공</th>
                  <th style={{ width: 92 }}>규격 (mm)</th>
                  <th style={{ width: 46 }}>수량</th>
                  <th style={{ width: 60 }}>면적 (㎡)</th>
                  <th style={{ width: 78 }}>단가</th>
                  <th style={{ width: 92 }}>금액</th>
                </tr>
              </thead>
              <tbody>
                {d.lines.map((l) => {
                  const s = spec(l);
                  return (
                    <tr key={l.line_no}>
                      <td className="num text-center">{l.line_no}</td>
                      <td className="wrap-any">
                        {l.label && <b>{l.label} · </b>}
                        {s.glass}
                        <span className="block text-[11px] text-[#555d66]">{s.work}</span>
                      </td>
                      <td className="num text-center">
                        {num(l.width_mm)}×{num(l.height_mm)}
                      </td>
                      <td className="num text-right">{num(l.qty)}</td>
                      <td className="num text-right">{l.area_m2.toFixed(2)}</td>
                      <td className="num text-right">{num(l.unit_price)}</td>
                      <td className="num text-right font-semibold">{num(l.amount)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Totals supply={t.supply_amount} vat={t.vat} total={t.total} />
            <div className="keep mt-4 flex items-end justify-between gap-6">
              <div className="min-w-0 text-[12px] leading-relaxed">
                <p className="font-bold">조건 · 안내</p>
                {t.terms && <p>· {t.terms}</p>}
                {t.customer_note && <p className="wrap-any">· {t.customer_note}</p>}
                {d.supplier.info.bankAccount && <p>· 입금 계좌: {d.supplier.info.bankAccount}</p>}
                <p>· 유효기간과 출하 가능일 안에 발주를 확정하면 위 금액과 출하일로 진행합니다.</p>
              </div>
              <DocQr path={qrPath(t.rfq_id)} label="견적 확인 · 발주" />
            </div>
          </DocPaper>
        );
      }}
    </Q>
  );
}

export function StatementDocView({ shipmentId, portal }: { shipmentId: string; portal?: boolean }) {
  const q = useQuery<StatementDoc>(portal ? "portal.docStatement" : "doc.statement", { shipmentId });
  return (
    <Q q={q} rows={10}>
      {(d) => {
        const s = d.shipment;
        const name = d.withPrice ? "거래명세서" : "출고증";
        const qty = d.lines.reduce((t, l) => t + l.qty, 0);
        return (
          <DocPaper title={`${name} ${s.shipment_no}`} fileName={`${name}_${s.shipment_no}_${s.customer_name}`} dataClass={s.data_class} stamp={d.stamp} notice={<MissingInfoNotice missing={d.supplier.missing} />} links={portal ? null : <LinkButton href={`/ax/orders/${s.order_id}`}>주문 보기</LinkButton>} testid="doc-statement">
            <h1 className="mb-4 text-center text-[28px] font-extrabold tracking-[0.35em]" style={{ paddingLeft: "0.35em" }}>
              {name}
            </h1>
            <div className="mb-3 grid grid-cols-2 items-start gap-4">
              <PartyTable
                head="받는 분"
                rows={([
                  ["상호", s.customer_name],
                  ["등록번호", s.customer_biz_no],
                  ["전화", s.customer_phone],
                  ["현장", s.site_name],
                  ["납품지", s.ship_to || s.customer_address],
                ] as [string, string][]).filter(([, v]) => v)}
              />
              <SupplierBox s={d.supplier} />
            </div>
            <table className="mb-3 text-[12px]">
              <tbody>
                <tr>
                  <th style={{ width: 74 }}>출하번호</th>
                  <td className="num font-semibold">{s.shipment_no}</td>
                  <th style={{ width: 74 }}>사건번호</th>
                  <td className="num">
                    {s.case_no}
                    {s.po_no && ` · PO ${s.po_no}`}
                  </td>
                  <th style={{ width: 74 }}>{s.dispatched_at ? "출하일" : "출하 예정"}</th>
                  <td className="num font-semibold">{dot(s.dispatched_at ?? s.planned_date)}</td>
                </tr>
                {(s.vehicle || s.driver) && (
                  <tr>
                    <th>차량 · 기사</th>
                    <td colSpan={5} className="wrap-any">
                      {[s.vehicle, s.driver].filter(Boolean).join(" · ")}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
            <table data-testid="doc-lines">
              <thead>
                <tr>
                  <th style={{ width: 30 }}>No</th>
                  <th>품목 · 규격</th>
                  <th style={{ width: 66 }}>주문</th>
                  <th style={{ width: 66 }}>이번 출하</th>
                  {d.withPrice ? (
                    <>
                      <th style={{ width: 84 }}>단가</th>
                      <th style={{ width: 98 }}>금액</th>
                    </>
                  ) : (
                    <th style={{ width: 110 }}>확인</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {d.lines.map((l) => (
                  <tr key={l.line_no}>
                    <td className="num text-center">{l.line_no}</td>
                    <td className="wrap-any">{l.description}</td>
                    <td className="num text-right">{num(l.order_qty)}</td>
                    <td className="num text-right font-semibold">{num(l.qty)}</td>
                    {d.withPrice ? (
                      <>
                        <td className="num text-right">{num(l.unit_price)}</td>
                        <td className="num text-right font-semibold">{num(l.amount)}</td>
                      </>
                    ) : (
                      <td />
                    )}
                  </tr>
                ))}
                <tr>
                  <th colSpan={3}>합계 수량</th>
                  <td className="num text-right font-bold">{num(qty)}</td>
                  <td colSpan={d.withPrice ? 2 : 1} />
                </tr>
              </tbody>
            </table>
            {d.withPrice && d.total !== null && <Totals supply={d.supply!} vat={d.vat!} total={d.total} />}
            {d.invoice && (
              <p className="mt-2 text-[12px]" data-testid="doc-invoice">
                · 청구서 <b className="num">{d.invoice.invoice_no}</b> · 발행 {dot(d.invoice.issued_on)} · 결제 기한 <b>{dot(d.invoice.due_on)}</b>
                {d.invoice.total !== d.total && <> · 청구 합계 {num(d.invoice.total)}원 (이 명세서 금액과 다름 — 청구서 기준으로 결제해주세요)</>}
              </p>
            )}
            {d.withPrice && d.supplier.info.bankAccount && <p className="mt-1 text-[12px]">· 입금 계좌: {d.supplier.info.bankAccount}</p>}
            <div className="keep mt-5 flex items-end justify-between gap-6">
              <table className="text-[12px]" style={{ width: 470 }}>
                <tbody>
                  <tr>
                    <th style={{ width: 80 }}>인수일</th>
                    <td className="num" style={{ height: 34, width: 130 }}>
                      {s.delivered_at ? dot(s.delivered_at) : ""}
                    </td>
                    <th style={{ width: 80 }}>인수자</th>
                    <td>{s.received_by || <span className="float-right text-[11px] text-[#8a929b]">(서명)</span>}</td>
                  </tr>
                  <tr>
                    <th>파손 · 수량 이상</th>
                    <td colSpan={3} style={{ height: 34 }} />
                  </tr>
                </tbody>
              </table>
              <DocQr path={`/portal/orders/${s.order_id}`} label="인수 확인 · 진행 보기" />
            </div>
          </DocPaper>
        );
      }}
    </Q>
  );
}
