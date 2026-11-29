"use client";
/** 거래처: 거래 내역 · 같은 품목 다시 요청 */
import { useQuery } from "@/lib/client/data";
import { CUSTOMER_STAGE_LABEL } from "@/lib/client/labels";
import { day, won } from "@/lib/client/format";
import type { CustomerStage } from "@/lib/engine/progress";
import { Q } from "@/components/common";
import { PortalLink } from "@/components/shell/PortalShell";
import { Badge, Card, Empty } from "@/components/ui/ui";

interface H {
  orders: { id: string; case_no: string; status: string; customer_stage: CustomerStage; site_name: string; supply_amount: number; confirmed_at: string; lines: { lineNo: number; description: string; qty: number; unitPrice: number }[] | null }[];
}

export default function PortalHistoryPage() {
  const q = useQuery<H>("portal.history", {});
  return (
    <div>
      <h1 className="mb-4 text-[1.5rem] font-extrabold tracking-tight">거래 내역</h1>
      <Q q={q} rows={6}>
        {(d) =>
          d.orders.length === 0 ? (
            <Card>
              <Empty title="아직 거래 내역이 없습니다." />
            </Card>
          ) : (
            <ul className="space-y-3">
              {d.orders.map((o) => (
                <li key={o.id}>
                  <PortalLink href={`/portal/orders/${o.id}`} className="hov hov-lift press block rounded-[var(--radius-card)] border border-line bg-surface p-4" testid="history-row">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <span className="num text-[0.78rem] font-bold text-ink-3">{o.case_no}</span> <b>{o.site_name || "현장 미기재"}</b>
                      </span>
                      <Badge tone={o.status === "CLOSED" || o.status === "SHIPPED" ? "ok" : o.status === "CANCELLED" ? "neutral" : "theme"}>{o.status === "CLOSED" ? "완료" : CUSTOMER_STAGE_LABEL[o.customer_stage]}</Badge>
                    </div>
                    <p className="num mt-1 text-[0.8rem] text-ink-3">
                      발주 {day(o.confirmed_at)} · 공급가 {won(o.supply_amount)}
                    </p>
                    <ul className="mt-2 space-y-0.5 text-[0.8rem] text-ink-2">
                      {(o.lines ?? []).map((l) => (
                        <li key={l.lineNo} className="truncate">
                          {l.lineNo}. {l.description} × {l.qty}
                        </li>
                      ))}
                    </ul>
                  </PortalLink>
                </li>
              ))}
            </ul>
          )
        }
      </Q>
    </div>
  );
}
