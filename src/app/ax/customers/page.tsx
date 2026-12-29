"use client";
/** 거래처 — 거래처별 매출·마진·미수·재주문 주기 · 문의 */
import Link from "next/link";
import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Plus, Search } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { useView } from "@/lib/client/view";
import { CUSTOMER_STATUS, SEGMENT_LABEL } from "@/lib/client/labels";
import { ago, day, man, pct, won } from "@/lib/client/format";
import { Q, SB } from "@/components/common";
import { CUSTOMER_FIELDS } from "@/components/forms/customerFields";
import { CmdForm } from "@/components/forms/CmdForm";
import { InquiryList } from "@/components/inquiry/Inquiry";
import { Badge, Card, Empty, Input, PageHead, Tabs, cx } from "@/components/ui/ui";

interface Row {
  id: string;
  code: string;
  name: string;
  segment: string;
  grade: string;
  status: string;
  region: string;
  rfqs: number;
  quotes_sent: number;
  quotes_won: number;
  orders: number;
  revenue: number;
  /** 대표만 (영업 응답에는 null) */
  actual_cost: number | null;
  closed_revenue: number | null;
  quotes_open: number;
  last_order_at: string | null;
  receivable: number;
  reorder: { avgDays: number; nextDate: string; due: boolean; hasOpen: boolean } | null;
}


export default function CustomersPage() {
  return (
    <Suspense>
      <Customers />
    </Suspense>
  );
}

function Customers() {
  const sp = useSearchParams();
  const [tab, setTab] = useState<"list" | "inquiries">(sp.get("tab") === "inquiries" ? "inquiries" : "list");
  // 알림·검색에서 문의를 열면(같은 화면에 있어도) 그 문의로 바꾼다
  const linked = sp.get("tab") === "inquiries" ? `${sp.get("i") ?? "list"}` : "";
  const [seen, setSeen] = useState(linked);
  if (linked !== seen) {
    setSeen(linked);
    if (linked) setTab("inquiries");
  }
  const [text, setText] = useState("");
  const q = useQuery<Row[]>("customer.list", {});
  const { simple } = useView();
  const rows = useMemo(() => (q.data ?? []).filter((r) => !text || r.name.includes(text) || r.code.includes(text)), [q.data, text]);
  return (
    <div>
      <PageHead
        title="거래처"
        sub="거래처별 견적 전환·매출·실제 마진·미수금과 재주문 주기를 봅니다. 마진은 원가 정산이 끝난 주문만 실제 원가로 계산합니다."
        right={<CmdForm name="customer.create" title="거래처 등록" button={<><Plus size={16} /> 거래처 등록</>} variant="primary" size="md" fields={CUSTOMER_FIELDS} done="거래처를 등록했습니다." testid="customer-create" />}
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tabs value={tab} onChange={setTab} items={[{ id: "list", label: "거래처", count: q.data?.length }, { id: "inquiries", label: "문의" }]} />
        {tab === "list" && (
          <div className="relative ml-auto w-full max-w-xs">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
            <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="거래처 이름·코드" className="pl-9" aria-label="거래처 검색" />
          </div>
        )}
      </div>
      {tab === "inquiries" ? (
        <InquiryList key={linked} initialOpen={sp.get("i")} />
      ) : (
        <Card>
          <Q q={q} rows={6}>
            {() =>
              rows.length === 0 ? (
                <Empty title="거래처가 없습니다." />
              ) : (
                <>
                  <div className={cx("hidden overflow-x-auto", !simple && "@4xl/main:block")}>
                    <table className="tbl">
                      <thead>
                        <tr>
                          <th>거래처</th>
                          <th>상태</th>
                          <th className="text-right">견적 전환</th>
                          <th className="text-right">매출 (발주)</th>
                          <th className="text-right">실제 마진</th>
                          <th className="text-right">미수금</th>
                          <th>마지막 주문</th>
                          <th>재주문</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((r) => {
                          const margin = r.closed_revenue && r.actual_cost !== null ? (r.closed_revenue - r.actual_cost) / r.closed_revenue : null;
                          return (
                            <tr key={r.id} className="hov-row">
                              <td>
                                <Link href={`/ax/customers/${r.id}`} className="font-semibold hover:underline" data-testid="customer-row">
                                  {r.name}
                                </Link>
                                <span className="block text-[0.72rem] text-ink-3">
                                  {r.code} · {SEGMENT_LABEL[r.segment] ?? r.segment} · {r.grade}등급{r.region ? ` · ${r.region}` : ""}
                                </span>
                              </td>
                              <td>
                                <SB map={CUSTOMER_STATUS} v={r.status} />
                              </td>
                              <td className="num text-right">
                                {r.quotes_won}/{r.quotes_sent} <span className="text-ink-3">({r.quotes_sent ? pct(r.quotes_won / r.quotes_sent, 0) : "—"})</span>
                              </td>
                              <td className="num text-right">{man(r.revenue)}</td>
                              <td className={cx("num text-right", margin !== null && margin < 0.08 && "text-bad")}>{r.actual_cost === null ? <span className="text-ink-3">대표 전용</span> : margin === null ? <span className="text-ink-3">정산 전</span> : pct(margin)}</td>
                              <td className={cx("num text-right", r.receivable > 0 && "font-semibold")}>{r.receivable ? won(r.receivable) : "—"}</td>
                              <td className="text-[0.82rem]">{r.last_order_at ? ago(r.last_order_at) : "—"}</td>
                              <td>{r.reorder ? r.reorder.due ? <Badge tone="warn">연락 시점</Badge> : r.reorder.hasOpen ? <Badge tone="info">진행 중</Badge> : <span className="num text-[0.78rem] text-ink-3">{day(r.reorder.nextDate)} 예상</span> : <span className="text-ink-3">—</span>}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <ul className={cx("divide-y divide-line", !simple && "@4xl/main:hidden")}>
                    {rows.map((r) => (
                      <li key={r.id}>
                        <Link href={`/ax/customers/${r.id}`} className="hov hov-row press block px-4 py-3">
                          <div className="flex items-center justify-between gap-2">
                            <p className="truncate font-bold">{r.name}</p>
                            <SB map={CUSTOMER_STATUS} v={r.status} />
                          </div>
                          <p className="num text-[0.76rem] text-ink-3">
                            매출 {man(r.revenue)} · 전환 {r.quotes_won}/{r.quotes_sent} · 미수 {r.receivable ? won(r.receivable) : "없음"}
                          </p>
                          {r.reorder?.due && <Badge tone="warn" className="mt-1">재주문 연락 시점</Badge>}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              )
            }
          </Q>
        </Card>
      )}
    </div>
  );
}
