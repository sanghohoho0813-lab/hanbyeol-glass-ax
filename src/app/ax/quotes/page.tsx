"use client";
/** 견적·수주 목록 — 모든 접수 경로(포털·전화·이메일…)의 요청이 같은 사건번호 체계로 모인다 */
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Plus } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { useView } from "@/lib/client/view";
import type { MarginGrade } from "@/lib/engine/salesView";
import { CHANNEL_LABEL, ORDER_STATUS_LABEL, ORDER_TONE, RFQ_STATUS, VERDICT } from "@/lib/client/labels";
import { ago, day, pct, won } from "@/lib/client/format";
import { CaseNo, GradeBadge, Q, SB } from "@/components/common";
import { ListSearch, MoreRow, useListArgs } from "@/components/lists";
import { Badge, Card, Empty, LinkButton, PageHead, Tabs, cx } from "@/components/ui/ui";

interface Row {
  id: string;
  case_no: string;
  status: string;
  channel: string;
  site_name: string;
  requested_date: string | null;
  created_at: string;
  customer_name: string;
  lines: number;
  pieces: number;
  quote_status: string | null;
  revision: number | null;
  supply_amount: number | null;
  ship_date: string | null;
  ship_passed?: boolean;
  /** 발송한 견적의 유효기간 남은 날 (서버 한국 날짜 기준) */
  valid_left?: number | null;
  valid_until: string | null;
  verdict: string | null;
  est_margin_rate?: number | null;
  margin_grade?: MarginGrade | null;
  order_id: string | null;
  order_status: string | null;
  /** 제작 불가 회신에 대안을 함께 보낸 요청의 지금 상태 */
  offer_state?: OfferState | null;
}
type OfferState = "WAITING" | "REREQUESTED" | "ORDERED";
const OFFER: Record<OfferState, { label: string; tone: "warn" | "info" | "ok" }> = {
  WAITING: { label: "대안 보냄 · 답 없음", tone: "warn" },
  REREQUESTED: { label: "대안으로 다시 요청됨", tone: "info" },
  ORDERED: { label: "대안으로 발주됨", tone: "ok" },
};

const TABS = [
  { id: "open", label: "판단 대기" },
  { id: "QUOTED", label: "회신 대기" },
  { id: "CONVERTED", label: "수주" },
  { id: "closed", label: "종료" },
  { id: "all", label: "전체" },
] as const;
type TabId = (typeof TABS)[number]["id"];
/** 건수는 전체 기록 기준(서버) · 줄은 최근 것부터 나눠서 */
interface PageD {
  rows: Row[];
  counts: Record<TabId, number>;
  total: number;
  limit: number;
  offers: { days: number; blocked: number; offered: number; rerequested: number; ordered: number; waiting: number } | null;
}

export default function QuotesPage() {
  return (
    <Suspense>
      <Quotes />
    </Suspense>
  );
}

function Quotes() {
  const { me } = useSession();
  const sp = useSearchParams();
  const router = useRouter();
  const [tab, setTab] = useState<TabId>(() => (TABS.some((t) => t.id === sp.get("status")) ? (sp.get("status") as TabId) : "open"));
  const list = useListArgs();
  const q = useQuery<PageD>("rfq.page", { tab, ...list.args }, { keep: true });
  const { simple } = useView();
  const canPrice = me?.role !== "production";
  const isCeo = me?.role === "ceo";
  const canCreate = me?.role === "ceo" || me?.role === "office";

  // 시연 모드: 첫 판단 대기 건을 바로 연다
  useEffect(() => {
    if (sp.get("open") !== "first" || !q.data) return;
    const first = q.data.rows.find((r) => ["SUBMITTED", "IN_REVIEW", "CHANGE_REQUESTED"].includes(r.status) && r.verdict !== "BLOCKED");
    if (first) router.replace(`/ax/quotes/${first.id}`);
  }, [sp, q.data, router]);

  const counts = q.data?.counts;
  const rows = q.data?.rows ?? [];
  const change = (t: TabId) => {
    setTab(t);
    list.reset();
  };

  return (
    <div>
      <PageHead
        title="견적·수주"
        sub="접수 즉시 제조 가능 여부·원가·납기를 계산해 초안을 만듭니다. 근거를 확인하고 승인하세요."
        right={canCreate && <LinkButton href="/ax/quotes/new" variant="primary" icon={<Plus size={17} />}>전화·이메일 요청 입력</LinkButton>}
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Tabs value={tab} onChange={change} items={TABS.map((t) => ({ id: t.id, label: t.label, count: counts?.[t.id] }))} />
        <ListSearch list={list} placeholder="사건번호·거래처·현장" busy={q.refreshing} className="ml-auto" />
      </div>
      {tab === "closed" && !!q.data?.offers?.blocked && <OfferFlow o={q.data.offers} />}
      <Card data-tour="quote-list">
        <Q q={q} rows={6}>
          {(d) =>
            rows.length === 0 ? (
              <Empty title={list.q ? `‘${list.q}’에 맞는 요청이 없습니다.` : "해당하는 요청이 없습니다."} sub={list.q && tab !== "all" ? "다른 탭에 있을 수 있습니다 — ‘전체’를 눌러 보세요." : undefined} />
            ) : (
              <>
                <div className={cx("hidden overflow-x-auto", !simple && "@4xl/main:block")}>
                  <table className="tbl">
                    <thead>
                      <tr>
                        <th>사건</th>
                        <th>거래처 · 현장</th>
                        <th>접수</th>
                        <th className="text-right">품목</th>
                        <th>상태</th>
                        <th>판정</th>
                        {canPrice && <th className="text-right">공급가</th>}
                        {canPrice && <th className="text-right">{isCeo ? "예상 마진" : "마진 등급"}</th>}
                        <th>출하 가능</th>
                        <th>주문</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id} className="hov-row cursor-pointer" onClick={() => router.push(`/ax/quotes/${r.id}`)}>
                          <td>
                            <CaseNo v={r.case_no} />
                          </td>
                          <td className="max-w-[220px]">
                            <Link href={`/ax/quotes/${r.id}`} className="block truncate font-semibold hover:underline" onClick={(e) => e.stopPropagation()} data-testid="quote-row">
                              {r.customer_name}
                            </Link>
                            <span className="block truncate text-[0.74rem] text-ink-3">{r.site_name || "—"}</span>
                          </td>
                          <td className="whitespace-nowrap text-[0.8rem]">
                            {CHANNEL_LABEL[r.channel] ?? r.channel}
                            <span className="block text-[0.72rem] text-ink-3">{ago(r.created_at)}</span>
                          </td>
                          <td className="num text-right text-[0.84rem]">
                            {r.lines}종 · {r.pieces}장
                          </td>
                          <td>
                            <SB map={RFQ_STATUS} v={r.status} />
                            {r.offer_state && <span className={cx("mt-0.5 block text-[0.72rem] font-semibold", r.offer_state === "WAITING" ? "text-warn" : r.offer_state === "ORDERED" ? "text-ok" : "text-ink-3")} data-testid="offer-state">{OFFER[r.offer_state].label}</span>}
                            {r.valid_left != null && r.valid_left >= 0 && !r.ship_passed && <span className={cx("mt-0.5 block text-[0.7rem] font-semibold", r.valid_left <= 3 ? "text-warn" : "text-ink-3")} data-testid="quote-valid-left">유효 {r.valid_left === 0 ? "오늘까지" : `D-${r.valid_left}`}</span>}
                          </td>
                          <td>{r.verdict ? <SB map={VERDICT} v={r.verdict} /> : <span className="text-ink-3">계산 전</span>}</td>
                          {canPrice && <td className="num text-right">{r.verdict === "BLOCKED" ? "—" : won(r.supply_amount)}</td>}
                          {canPrice && (isCeo ? <td className={cx("num text-right font-semibold", r.est_margin_rate != null && r.est_margin_rate < 0.08 && "text-bad")}>{r.verdict === "BLOCKED" ? "—" : pct(r.est_margin_rate ?? null)}</td> : <td className="text-right">{r.verdict === "BLOCKED" ? "—" : <GradeBadge g={r.margin_grade} />}</td>)}
                          <td className="num whitespace-nowrap text-[0.84rem]">
                            <span className={cx(r.ship_passed && "text-bad line-through decoration-1")}>{day(r.ship_date)}</span>
                            {r.ship_passed && <span className="block text-[0.7rem] font-bold text-bad" data-testid="quote-ship-passed">출하일 지남 · 재견적</span>}
                            {!r.ship_passed && r.requested_date && r.ship_date && r.ship_date > r.requested_date && <span className="block text-[0.7rem] font-semibold text-warn">희망 {day(r.requested_date)}</span>}
                          </td>
                          <td>{r.order_status ? <Badge tone={ORDER_TONE[r.order_status]}>{ORDER_STATUS_LABEL[r.order_status as keyof typeof ORDER_STATUS_LABEL]}</Badge> : <span className="text-ink-3">—</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <ul className={cx("divide-y divide-line", !simple && "@4xl/main:hidden")}>
                  {rows.map((r) => (
                    <li key={r.id}>
                      <Link href={`/ax/quotes/${r.id}`} className="hov hov-row press block px-4 py-3" data-testid="quote-card">
                        <div className="flex items-center justify-between gap-2">
                          <CaseNo v={r.case_no} />
                          <SB map={RFQ_STATUS} v={r.status} />
                        </div>
                        <p className="mt-1.5 truncate text-[0.94rem] font-bold">{r.customer_name}</p>
                        <p className="truncate text-[0.76rem] text-ink-3">
                          {r.site_name || "현장 미기재"} · {r.lines}종 {r.pieces}장 · {CHANNEL_LABEL[r.channel]} {ago(r.created_at)}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[0.8rem]">
                          {r.verdict && <SB map={VERDICT} v={r.verdict} />}
                          {r.offer_state && <Badge tone={OFFER[r.offer_state].tone}>{OFFER[r.offer_state].label}</Badge>}
                          {canPrice && r.verdict !== "BLOCKED" && r.supply_amount !== null && <span className="num font-bold">{won(r.supply_amount)}</span>}
                          {canPrice && r.verdict !== "BLOCKED" && (isCeo ? <span className={cx("num", r.est_margin_rate != null && r.est_margin_rate < 0.08 ? "font-semibold text-bad" : "text-ink-3")}>마진 {pct(r.est_margin_rate ?? null)}</span> : <GradeBadge g={r.margin_grade} />)}
                          {r.ship_date && <span className={r.ship_passed ? "font-semibold text-bad" : "text-ink-3"}>출하 {day(r.ship_date)}</span>}
                          {r.ship_passed && <Badge tone="bad">출하일 지남 · 재견적 필요</Badge>}
                          {r.valid_left != null && r.valid_left >= 0 && !r.ship_passed && <Badge tone={r.valid_left <= 3 ? "warn" : "neutral"}>유효 {r.valid_left === 0 ? "오늘까지" : `D-${r.valid_left}`}</Badge>}
                          {r.requested_date && r.ship_date && r.ship_date > r.requested_date && <span className="text-[0.74rem] font-semibold text-warn">희망 {day(r.requested_date)} 초과</span>}
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
                <MoreRow shown={rows.length} total={d.total} onMore={list.more} busy={q.refreshing} />
              </>
            )
          }
        </Q>
      </Card>
    </div>
  );
}

/** 만들 수 없다고 회신한 요청이 어떻게 이어졌나 — 건수만 (이어진 것이지, 대안 덕분이라고 단정하지 않는다) */
function OfferFlow({ o }: { o: NonNullable<PageD["offers"]> }) {
  const steps = [
    ["제작 불가", o.blocked],
    ["대안 보냄", o.offered],
    ["다시 요청", o.rerequested],
    ["발주", o.ordered],
  ] as const;
  return (
    <Card className="mb-3 p-4" data-testid="offer-flow">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-[0.94rem] font-bold">제작 불가 요청이 어떻게 이어졌나</h2>
        <span className="text-[0.76rem] text-ink-3">최근 {o.days}일 접수 · 요청 하나를 한 번만 셈</span>
      </div>
      <ol className="mt-3 grid grid-cols-4 gap-1.5 @xl/main:gap-2">
        {steps.map(([label, n]) => (
          <li key={label} className="min-w-0 rounded-xl bg-surface-2 px-0.5 py-2.5 text-center">
            <span className="block whitespace-nowrap text-[0.74rem] tracking-tight text-ink-3">{label}</span>
            <b className="num text-[1.15rem]">{n}</b>
            <span className="text-[0.74rem] text-ink-3">건</span>
          </li>
        ))}
      </ol>
      {o.waiting > 0 && <p className="mt-2.5 text-[0.82rem] text-ink-2">아직 답이 없는 요청이 <b>{o.waiting}건</b> 있습니다. 전화로 동의받으면 그 요청을 열어 채워진 요청서로 바로 넣을 수 있습니다.</p>}
    </Card>
  );
}
