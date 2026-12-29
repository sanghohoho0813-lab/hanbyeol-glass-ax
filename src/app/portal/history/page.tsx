"use client";
/**
 * 거래처: 거래 내역 — 견적 요청과 주문을 한 곳에서 (2026-12 UI·UX 회차)
 * - 탭: 진행 중(답변 대기·견적 도착·생산 중 주문) / 완료(완료 주문·종료된 요청) / 전체 — 건수 표시
 * - 견적이 도착해 결정할 요청은 맨 위 · 출하일이 지난 견적은 '새 출하일 필요'로 표시
 * - 완료 주문은 '같은 품목 다시 요청'(확인 후 새 견적 요청 · 서버 재주문 명령)
 * 원가·마진·다른 거래처 정보는 서버 응답에 없다 (거래처 DB 역할·행 보안).
 */
import { useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, RotateCcw } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { CUSTOMER_STAGE_LABEL } from "@/lib/client/labels";
import { day, won } from "@/lib/client/format";
import type { CustomerStage } from "@/lib/engine/progress";
import { validLeftLabel } from "@/lib/shared/quoteDates";
import { Q } from "@/components/common";
import { ShipWhen } from "@/components/portal/ShipWhen";
import type { ShipOutlook } from "@/lib/shared/quoteDates";
import { CmdButton } from "@/components/actions";
import { PortalLink, ReadOnlyGuard, usePortal } from "@/components/shell/PortalShell";
import { MoreRow, PAGE } from "@/components/lists";
import { Badge, Card, Empty, Tabs } from "@/components/ui/ui";

interface Order {
  id: string;
  case_no: string;
  status: string;
  customer_stage: CustomerStage;
  site_name: string;
  supply_amount: number;
  confirmed_at: string;
  promised_date: string | null;
  when: ShipOutlook;
  due_changed_at: string | null;
  lines: { lineNo: number; description: string; qty: number; unitPrice: number }[] | null;
}
interface Rfq {
  id: string;
  case_no: string;
  status: string;
  label: string;
  site_name: string;
  created_at: string;
  /** 제작 불가 회신에 대안 사양이 함께 왔고 아직 다시 요청하지 않음 */
  offered: boolean;
  lines: number;
  pieces: number;
  q_status: string | null;
  q_total: number | null;
  q_ship: string | null;
  q_valid: string | null;
  open: boolean;
  toDecide: boolean;
  shipPassed: boolean;
  expired: boolean;
}
interface H {
  /** 전체 건수 — 완료된 거래는 최근 것부터 나눠서 온다 */
  counts: { open: number; done: number };
  orders: Order[];
  rfqs: Rfq[];
  today: string;
}

type Row = { kind: "rfq"; at: string; done: boolean; rank: number; r: Rfq } | { kind: "order"; at: string; done: boolean; rank: number; o: Order };
type Tab = "open" | "done" | "all";

const orderDone = (o: Order) => o.status === "CLOSED" || o.status === "SHIPPED";

export default function PortalHistoryPage() {
  const [limit, setLimit] = useState(PAGE);
  const q = useQuery<H>("portal.history", { limit }, { keep: true });
  // 탭은 주소에 (?tab=done) — 상세에서 '돌아가기'로 와도 보던 탭 그대로
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const t = sp.get("tab");
  const tab: Tab = t === "done" || t === "all" ? t : "open";
  const setTab = (v: Tab) => {
    const n = new URLSearchParams(sp.toString());
    if (v === "open") n.delete("tab");
    else n.set("tab", v);
    const qs = n.toString();
    router.replace(qs ? `${path}?${qs}` : path, { scroll: false });
  };
  return (
    <div>
      <h1 className="mb-1 text-[1.5rem] font-extrabold tracking-tight">거래 내역</h1>
      <p className="mb-4 text-[0.84rem] text-ink-3">보낸 견적 요청과 발주한 주문을 한곳에서 봅니다. 견적이 도착한 요청이 맨 위에 있습니다.</p>
      <Q q={q} rows={6}>
        {(d) => <HistoryBody d={d} tab={tab} setTab={setTab} limit={limit} more={() => setLimit((n) => Math.min(1000, n + PAGE * 2))} busy={q.refreshing} />}
      </Q>
    </div>
  );
}

function HistoryBody({ d, tab, setTab, limit, more, busy }: { d: H; tab: Tab; setTab: (t: Tab) => void; limit: number; more: () => void; busy: boolean }) {
  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [
      ...d.rfqs.map((r): Row => ({ kind: "rfq", at: r.created_at, done: !r.open, rank: r.toDecide ? 0 : r.open ? 1 : 3, r })),
      ...d.orders.map((o): Row => ({ kind: "order", at: o.confirmed_at, done: orderDone(o), rank: orderDone(o) ? 3 : 2, o })),
    ];
    // 결정할 견적 → 진행 중 요청 → 진행 중 주문 → 완료 (같은 묶음 안에서는 최근 순)
    return out.sort((a, b) => a.rank - b.rank || (a.at < b.at ? 1 : -1));
  }, [d]);
  const open = rows.filter((r) => !r.done);
  // 요청·주문을 각각 최근 limit건씩 받으므로, 합친 목록도 limit건까지만 (그 뒤는 한쪽이 빠져 있을 수 있다)
  const done = rows.filter((r) => r.done).slice(0, limit);
  const list = tab === "open" ? open : tab === "done" ? done : [...open, ...done];
  return (
    <>
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { id: "open", label: "진행 중", count: d.counts.open },
          { id: "done", label: "완료", count: d.counts.done },
          { id: "all", label: "전체", count: d.counts.open + d.counts.done },
        ]}
        className="mb-4"
      />
      {list.length === 0 ? (
        <Card>
          <Empty title={tab === "open" ? "진행 중인 요청·주문이 없습니다." : tab === "done" ? "완료된 거래가 아직 없습니다." : "아직 거래 내역이 없습니다."} />
        </Card>
      ) : (
        <ul className="space-y-3" data-testid="history-list">
          {list.map((row) => (row.kind === "rfq" ? <RfqRow key={`r-${row.r.id}`} r={row.r} today={d.today} /> : <OrderRow key={`o-${row.o.id}`} o={row.o} today={d.today} />))}
        </ul>
      )}
      {tab !== "open" && <MoreRow shown={list.length} total={tab === "done" ? d.counts.done : d.counts.open + d.counts.done} onMore={more} busy={busy} flush className="mt-2" />}
    </>
  );
}

function RfqRow({ r, today }: { r: Rfq; today: string }) {
  const left = r.toDecide && !r.shipPassed ? validLeftLabel(r.q_valid, today) : null;
  const tone = r.toDecide ? (r.shipPassed ? "warn" : "theme") : r.status === "DECLINED" ? (r.offered ? "theme" : "bad") : r.open ? "info" : "neutral";
  return (
    <li>
      <PortalLink href={`/portal/rfq/${r.id}`} className={`hov hov-lift press block rounded-[var(--radius-card)] border bg-surface p-4 ${r.toDecide ? "border-2 border-[var(--t-active)]/40" : "border-line"}`} testid="history-rfq">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0">
            <span className="num mr-1.5 rounded-md bg-surface-2 px-1.5 py-0.5 text-[0.7rem] font-bold text-ink-3">견적 요청</span>
            <span className="num text-[0.78rem] font-bold text-ink-3">{r.case_no}</span> <b>{r.site_name || "현장 미기재"}</b>
          </span>
          <Badge tone={tone}>{r.toDecide ? (r.shipPassed ? "출하일 지남 · 새 출하일 필요" : "견적 도착 · 결정 필요") : r.expired && r.open ? "견적 만료 · 변경 요청 필요" : r.label}</Badge>
        </div>
        <p className="num mt-1 text-[0.8rem] text-ink-3">
          요청 {day(r.created_at)} · {r.lines}종 {r.pieces}장
          {r.q_total != null && r.q_status !== "REJECTED" && (
            <>
              {" "}
              · 견적 <b className="text-ink-2">{won(r.q_total)}</b> (부가세 포함){r.q_ship && <> · 출하 가능 <span className={r.shipPassed ? "font-semibold text-bad" : undefined}>{day(r.q_ship)}</span></>}
            </>
          )}
        </p>
        {left && (
          <span className={`mt-1.5 inline-flex rounded-full px-2 py-0.5 text-[0.72rem] font-bold ${left.urgent ? "bg-warn-soft text-warn" : "bg-surface-2 text-ink-3"}`} data-testid="valid-left">
            유효기간 {left.label}
          </span>
        )}
        {r.toDecide && (
          <span className="mt-2 flex items-center gap-1 text-[0.84rem] font-semibold text-tink">
            {r.shipPassed ? "새 출하일 요청하기" : "확인하고 발주하기"} <ArrowRight size={15} aria-hidden />
          </span>
        )}
      </PortalLink>
    </li>
  );
}

function OrderRow({ o, today }: { o: Order; today: string }) {
  const router = useRouter();
  const { href } = usePortal();
  const done = orderDone(o);
  return (
    <li className="rounded-[var(--radius-card)] border border-line bg-surface">
      <PortalLink href={`/portal/orders/${o.id}`} className="hov press block rounded-[var(--radius-card)] p-4" testid="history-row">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0">
            <span className="num mr-1.5 rounded-md bg-surface-2 px-1.5 py-0.5 text-[0.7rem] font-bold text-ink-3">주문</span>
            <span className="num text-[0.78rem] font-bold text-ink-3">{o.case_no}</span> <b>{o.site_name || "현장 미기재"}</b>
          </span>
          <Badge tone={done ? "ok" : "theme"}>{o.status === "CLOSED" ? "완료" : CUSTOMER_STAGE_LABEL[o.customer_stage]}</Badge>
        </div>
        <p className="num mt-1 text-[0.8rem] text-ink-3">
          발주 {day(o.confirmed_at)} · 공급가 {won(o.supply_amount)}
          {!done && <> · <ShipWhen when={o.when} promised={o.promised_date} /></>}
        </p>
        <ul className="mt-2 space-y-0.5 text-[0.8rem] text-ink-2">
          {(o.lines ?? []).map((l) => (
            <li key={l.lineNo} className="truncate">
              {l.lineNo}. {l.description} × {l.qty}
            </li>
          ))}
        </ul>
      </PortalLink>
      {done && (
        <div className="flex justify-end border-t border-line px-4 py-2">
          <ReadOnlyGuard>
            <CmdButton
              name="order.reorder"
              args={{ orderId: o.id, clientKey: `re-${o.id.slice(4)}-${Date.now().toString(36)}` }}
              size="sm"
              variant="ghost"
              icon={<RotateCcw size={15} />}
              confirm={{ title: "같은 품목 다시 요청", ok: "견적 요청 보내기", body: <p className="text-[0.88rem] text-ink-2">{o.case_no}의 품목·수량 그대로 새 견적을 요청합니다. 금액·출하 가능일은 지금 기준으로 다시 계산해 보내드립니다.</p> }}
              done="같은 품목으로 견적을 다시 요청했습니다."
              onDone={(r) => router.push(href(`/portal/rfq/${(r as { rfqId: string }).rfqId}`))}
              testid="history-reorder"
            >
              같은 품목 다시 요청
            </CmdButton>
          </ReadOnlyGuard>
        </div>
      )}
    </li>
  );
}
