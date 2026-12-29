"use client";
/** 주문 진행 — 줄별 수량(재단·강화·접합·검사·출하) · 공정 일정 · 실적/검사(정정) · 재작업 · 출하·청구 · 예상 vs 실제 원가 · 사건 이력 */
import Link from "next/link";
import { useGlass } from "@/lib/client/glass";
import { use } from "react";
import { Ban, Pause, Play, Printer, RotateCcw, Zap } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { Attachments } from "@/components/files/Attachments";
import { CUSTOMER_STAGE_LABEL, INVOICE_STATUS, ORDER_STATUS_LABEL, ORDER_TONE, PLAN_STATUS, REWORK_DECISION, REWORK_STATUS, SHIP_STATUS, STAGE_LABEL, DEFECT_TYPE, DEFECT_CAUSE } from "@/lib/client/labels";
import { day, dt, pct, won } from "@/lib/client/format";
import { CaseNo, CaseTimeline, type EventRow, GradeBadge, Q, SB, Section } from "@/components/common";
import type { MarginGrade } from "@/lib/engine/salesView";
import { CmdButton, ReasonButton } from "@/components/actions";
import { CorrectButton, InspectionButton, ResultButton, type FormLine } from "@/components/forms/ProdForms";
import { Badge, Field, KV, LinkButton, Meter, Notice, PageHead, Select, cx } from "@/components/ui/ui";
import { DueChange } from "@/components/DueChange";
import { Disclose } from "@/components/view";
import { SectionNav } from "@/components/SectionNav";
import { usePageCrumb } from "@/components/shell/crumb";

interface Line {
  id: string;
  line_no: number;
  note: string;
  description: string;
  qty: number;
  cut_qty: number;
  tempered_qty: number;
  laminated_qty: number;
  passed_qty: number;
  left: { cut: number; temper: number; laminate: number; inspect: number };
  failed_qty: number;
  shipped_qty: number;
  unit_price: number | null;
  amount: number | null;
  needCut: number;
  inspectWaiting: number;
  needsTemper: boolean;
  needsLaminate: boolean;
}
interface Detail {
  /** 지금 기준 출하 예상 (출하가 남은 주문만) */
  forecast: { ship: string | null; lateDays: number; materialOn: string | null; sheetsToOrder: number; noSheet: number; shipIfOrdered: string | null } | null;
  order: Record<string, unknown> & { id: string; case_no: string; status: string; customer_stage: string; customer_name: string; customer_id: string; promised_date: string | null; planned_ship_date: string | null; priority: number; version: number; supply_amount: number | null; total: number | null; site_name: string; po_no: string; cancel_requested: boolean; cancel_reason?: string; rfq_id: string; confirmed_at: string; hold_reason?: string; due_prev: string | null; due_change_cause: "US" | "CUSTOMER" | null; due_note: string };
  lines: Line[];
  plans: { id: string; plan_no: string; status: string; material_id: string; sheets: string; planned_date: string }[];
  results: { id: string; stage: string; lines: { orderLineId: string; good: number; defect: number }[]; status: string; corrects_id: string | null; correction_reason: string; recorded_at: string; recorded_by_name: string | null; note: string }[];
  inspections: { id: string; lines: { orderLineId: string; passed: number; failed: number; defects: { type: string; cause: string; qty: number }[] }[]; status: string; corrects_id: string | null; correction_reason: string; inspected_at: string; inspector_name: string | null }[];
  rework: { id: string; order_line_id: string; qty: number; defect_type: string; cause: string; decision: string; status: string; est_cost: number; actual_cost: number | null; version: number }[];
  shipments: { id: string; shipment_no: string; status: string; planned_date: string; dispatched_at: string | null; delivered_at: string | null; lines: { orderLineId: string; qty: number }[]; delivery_cost?: number | null }[];
  invoices: { id: string; invoice_no: string; status: string; total: number; outstanding: number; issued_on: string; due_on: string }[];
  jobs: { stage: string; seq: number; planned_start: string; planned_end: string; work_sec: number; status: string }[];
  closeout: { est: Record<string, number> & { basis: string }; actual: Record<string, number> & { missing: string[] }; variance: Record<string, number>; est_cost: number; actual_cost: number; computed_at: string; recomputed: number } | null;
  costing: { verdict: string; est_cost?: number; est_margin_rate?: number; merged_with?: string[] | null; margin_grade?: MarginGrade | null } | null;
  canCost: boolean;
  events: EventRow[];
  canPrice: boolean;
}

const COMP: [string, string][] = [
  ["material", "원판"],
  ["remnantCredit", "잔재 환입"],
  ["processing", "재단·가공·검사"],
  ["furnace", "강화로"],
  ["lamination", "접합"],
  ["rework", "재작업·파손"],
  ["delivery", "운송"],
  ["overhead", "간접비"],
  ["total", "합계"],
];

export default function OrderPage({ params }: { params: Promise<{ orderId: string }> }) {
  const glass = useGlass();
  const { orderId } = use(params);
  const q = useQuery<Detail>("order.detail", { orderId });
  const { me } = useSession();
  const biz = me?.role === "ceo" || me?.role === "office";
  const prod = me?.role === "ceo" || me?.role === "production";
  usePageCrumb(q.data ? `주문 ${q.data.order.case_no}` : null);
  return (
    <Q q={q} rows={10}>
      {(d) => {
        const o = d.order;
        const lineDesc = (id: string) => d.lines.find((l) => l.id === id);
        const fl: FormLine[] = d.lines.map((l) => ({ id: l.id, lineNo: l.line_no, description: glass.text(l.description) }));
        const inspLines: FormLine[] = d.lines.filter((l) => l.inspectWaiting > 0).map((l) => ({ id: l.id, lineNo: l.line_no, description: glass.text(l.description), hint: l.inspectWaiting }));
        // 그 공정을 거치는 줄만, 그 공정에 남은 수량과 함께
        const stageLines = (use: (l: Line) => boolean, left: (l: Line) => number): FormLine[] => d.lines.filter(use).map((l) => ({ id: l.id, lineNo: l.line_no, description: glass.text(l.description), hint: left(l) }));
        const active = !["CANCELLED", "CLOSED", "SHIPPED"].includes(o.status);
        const late = !!d.forecast && d.forecast.lateDays > 0;
        return (
          <div data-nav-scope>
            <PageHead
              kicker={
                <span className="inline-flex flex-wrap items-center gap-2">
                  <Link href="/ax/production" className="hover:underline">
                    주문
                  </Link>
                  <span aria-hidden>›</span> <CaseNo v={o.case_no} href={`/ax/quotes/${o.rfq_id}`} />
                  <Badge tone={ORDER_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status as keyof typeof ORDER_STATUS_LABEL]}</Badge>
                  <Badge tone="neutral">거래처 화면: {CUSTOMER_STAGE_LABEL[o.customer_stage as keyof typeof CUSTOMER_STAGE_LABEL]}</Badge>
                  {o.priority < 5 && <Badge tone="bad">우선 {o.priority}</Badge>}
                </span>
              }
              title={`${o.customer_name}${o.site_name ? ` · ${o.site_name}` : ""}`}
              sub={`발주 ${dt(o.confirmed_at)}${o.po_no ? ` · PO ${o.po_no}` : ""} · 약속 출하 ${day(o.promised_date)}${o.due_prev ? ` · 이전 약속 ${day(o.due_prev)} (${o.due_change_cause === "CUSTOMER" ? "거래처 요청" : "우리 사정"})` : ""} · 계획 출하 ${o.planned_ship_date ? day(o.planned_ship_date) : "계획 전"}`}
              right={
                <>
                  {active && o.status !== "ON_HOLD" && (
                    <PriorityButton d={d} />
                  )}
                  {biz && active && <DueChange orderId={o.id} version={o.version} promised={o.promised_date} forecast={d.forecast} plannedShipments={d.shipments.filter((s) => s.status === "PLANNED").length} />}
                  {biz && active && o.status !== "ON_HOLD" && (
                    <ReasonButton name="order.hold" args={{ orderId: o.id, expectedVersion: o.version, hold: true }} title="주문 보류" label="보류 사유" body="보류 중에는 생산계획에서 빠지고 거래처 화면에 '일시 보류'로 표시됩니다." icon={<Pause size={16} />} variant="ghost" done="보류했습니다.">
                      보류
                    </ReasonButton>
                  )}
                  {biz && o.status === "ON_HOLD" && (
                    <CmdButton name="order.hold" args={{ orderId: o.id, expectedVersion: o.version, hold: false, reason: "보류 해제" }} icon={<Play size={16} />} variant="primary" done="보류를 해제했습니다.">
                      보류 해제
                    </CmdButton>
                  )}
                  {biz && active && (
                    <ReasonButton name="order.cancel" args={{ orderId: o.id, expectedVersion: o.version }} title="주문 취소" label="취소 사유" body="계획·예약된 원판·잔재가 풀리고, 이미 재단한 수량은 원가 기록에 남습니다. 취소 후에도 '복구'할 수 있습니다." icon={<Ban size={16} />} variant="danger" ok="주문 취소" done="주문을 취소했습니다." testid="order-cancel">
                      취소
                    </ReasonButton>
                  )}
                  {biz && o.status === "CANCELLED" && (
                    <ReasonButton name="order.restore" args={{ orderId: o.id, expectedVersion: o.version }} title="주문 복구" label="복구 사유" icon={<RotateCcw size={16} />} variant="primary" done="주문을 복구했습니다." testid="order-restore">
                      복구
                    </ReasonButton>
                  )}
                  {biz && ["READY_TO_SHIP", "PARTIALLY_SHIPPED", "IN_PRODUCTION"].includes(o.status) && (
                    <LinkButton href={`/ax/finance?order=${o.id}`} variant="primary">
                      출하 만들기
                    </LinkButton>
                  )}
                </>
              }
            />
            {o.cancel_requested && <Notice tone="warn" title="거래처가 취소를 요청했습니다">{String(o.cancel_reason ?? "")} — 확인 후 &lsquo;취소&rsquo; 또는 거래처와 협의하세요.</Notice>}
            {!!d.forecast?.noSheet && (
              <Notice tone="bad" title={`맞는 원판 규격이 없는 조각 ${d.forecast.noSheet}개`}>
                사용 중인 원판 규격 어디에도 들어가지 않아 계획을 세울 수 없고, 출하 예정일도 계산할 수 없습니다. 규격을 다시 켜거나 새로 등록하거나, 거래처와 치수·접합 방식을 상의해주세요.
                <span className="mt-2 flex flex-wrap items-center gap-2">
                  <LinkButton href="/ax/optimize?tab=needs" size="sm" className="min-h-[44px]">
                    원판 소요·발주 보기
                  </LinkButton>
                  {biz && <DueChange orderId={o.id} version={o.version} promised={o.promised_date} forecast={d.forecast} plannedShipments={d.shipments.filter((s) => s.status === "PLANNED").length} size="sm" testid="due-change-notice" label="거래처와 새 날짜 합의" />}
                </span>
              </Notice>
            )}
            {late && (
              <Notice tone="warn" title={`약속일보다 ${d.forecast!.lateDays}일 늦을 것으로 보입니다`}>
                {d.forecast!.materialOn && (d.forecast!.sheetsToOrder > 0 ? `원판 ${d.forecast!.sheetsToOrder}장이 모자랍니다. 오늘 발주하면 ${day(d.forecast!.materialOn)}부터 만들 수 있습니다. ` : `발주한 원판이 ${day(d.forecast!.materialOn)}에 들어와야 만들 수 있습니다. `)}
                남은 작업을 지금부터 진행하면 가장 빠른 출하는 <b className="num whitespace-nowrap">{day(d.forecast!.ship)}</b>, 약속은 <span className="num whitespace-nowrap">{day(o.promised_date)}</span>입니다.
                {d.forecast!.shipIfOrdered && <> 들어올 원판을 기다리지 않고 오늘 따로 발주하면 <b className="num whitespace-nowrap">{day(d.forecast!.shipIfOrdered)}</b>에 나갈 수 있습니다.</>}
                <span className="mt-2 flex flex-wrap items-center gap-2">
                  {d.forecast!.materialOn && (
                    <LinkButton href="/ax/optimize?tab=needs" size="sm" className="min-h-[44px]" testid="order-sheet-needs">
                      모자란 원판 보기
                    </LinkButton>
                  )}
                  {!["READY_TO_SHIP", "PARTIALLY_SHIPPED"].includes(o.status) && (
                    <LinkButton href={`/ax/production?rush=${o.id}`} size="sm" className="min-h-[44px]">
                      먼저 만들면 앞당겨지는지 보기
                    </LinkButton>
                  )}
                  {biz && <DueChange orderId={o.id} version={o.version} promised={o.promised_date} forecast={d.forecast} plannedShipments={d.shipments.filter((s) => s.status === "PLANNED").length} size="sm" testid="due-change-notice" label="거래처와 새 날짜 합의" />}
                </span>
              </Notice>
            )}

            {!late && d.forecast?.materialOn && (
              <Notice tone="info" title={d.forecast.sheetsToOrder > 0 ? `원판 ${d.forecast.sheetsToOrder}장을 발주해야 합니다` : "발주한 원판을 기다리는 중입니다"}>
                {day(d.forecast.materialOn)}부터 만드는 것으로 계산해도 약속일을 지킵니다 (예상 출하 {day(d.forecast.ship)}).
                <span className="mt-2 block">
                  <LinkButton href="/ax/optimize?tab=needs" size="sm" className="min-h-[44px]" testid="order-sheet-needs">
                    원판 소요·발주 보기
                  </LinkButton>
                </span>
              </Notice>
            )}

            {/* 목차는 긴 화면 전체(data-nav-scope)의 직계 자식이어야 상단에 붙어 있다 (sticky) */}
            <SectionNav className="mt-3" />
            {/* 넓은 화면: 왼쪽 = 만드는 일 + 이력, 오른쪽 = 금액·첨부·출하. 이력은 길어지므로 왼쪽 빈자리에 (DOM 순서는 휴대폰과 같게 맨 끝) */}
            <div className="mt-3 grid gap-5 @3xl/main:grid-cols-[minmax(0,1fr)_300px] @3xl/main:grid-rows-[auto_1fr] @5xl/main:grid-cols-[minmax(0,1fr)_340px]">
              <div className="@container min-w-0 space-y-5">
                <Section
                  primary
                  title="줄별 진행"
                  sub="모든 수량은 유효한 실적·검사·출하 기록에서 다시 계산합니다 (정정 반영)"
                  right={
                    prod &&
                    active && (
                      <>
                        <ResultButton orderId={o.id} lines={stageLines(() => true, (l) => l.left.cut)} stage="CUT" />
                        {d.lines.some((l) => l.needsTemper) && <ResultButton orderId={o.id} lines={stageLines((l) => l.needsTemper, (l) => l.left.temper)} stage="TEMPER" />}
                        {d.lines.some((l) => l.needsLaminate) && <ResultButton orderId={o.id} lines={stageLines((l) => l.needsLaminate, (l) => l.left.laminate)} stage="LAMINATE" />}
                        <InspectionButton orderId={o.id} lines={inspLines} />
                        {!inspLines.length && d.lines.some((l) => l.left.inspect > 0) && <span className="basis-full text-[0.74rem] text-ink-3">검사 기록은 마지막 공정 실적이 들어오면 열립니다.</span>}
                      </>
                    )
                  }
                  testid="order-lines"
                >
                  <div className="space-y-4">
                    {d.lines.map((l) => (
                      <div key={l.id}>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="text-[0.88rem] font-semibold">
                            {l.line_no}. {glass.text(l.description)}
                          </p>
                          <p className="num text-[0.78rem] text-ink-3">
                            {l.qty}장{d.canPrice && l.amount !== null && ` · ${won(l.amount)}`}
                          </p>
                        </div>
                        {l.note && <p className="mt-0.5 wrap-any text-[0.78rem] font-semibold text-ink-2" data-testid="line-note">메모: {l.note}</p>}
                        <div className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[0.74rem] @xl:grid-cols-5">
                          <Prog label="재단" v={l.cut_qty} of={l.cut_qty + l.left.cut} />
                          {l.needsTemper && <Prog label="강화" v={l.tempered_qty} of={l.tempered_qty + l.left.temper} />}
                          {l.needsLaminate && <Prog label="접합" v={l.laminated_qty} of={l.laminated_qty + l.left.laminate} />}
                          <Prog label={`검사 합격${l.failed_qty ? ` (불합격 ${l.failed_qty})` : ""}`} v={l.passed_qty} of={l.qty} tone={l.failed_qty ? "warn" : "ok"} />
                          <Prog label="출하" v={l.shipped_qty} of={l.qty} />
                        </div>
                        {l.needsLaminate && <p className="mt-1 text-[0.72rem] text-ink-3">접합유리는 겹을 모두 갖춘 완성품 1장분을 1로 셉니다.</p>}
                        {l.left.cut > 0 && l.failed_qty > 0 && <p className="mt-1 text-[0.72rem] font-semibold text-warn">불량 {l.failed_qty}장을 다시 만드는 중 — 재단부터 {l.left.cut}장 남음</p>}
                      </div>
                    ))}
                  </div>
                </Section>

                <Disclose label="공정 일정 · 실적·검사 기록 보기" hint={`공정 ${d.jobs.length}개의 계획 · 실적 ${d.results.length}건 · 검사 ${d.inspections.length}건 (정정 포함)`} testid="order-more">
                {d.jobs.length > 0 && (
                  <Section title="공정 일정" sub="유한용량 일정 계산 결과 (계획 출하일의 근거)">
                    <ul className="grid gap-2 @xl:grid-cols-2">
                      {d.jobs.map((j) => (
                        <li key={j.seq} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-[0.82rem]">
                          <span className="font-semibold">{STAGE_LABEL[j.stage] ?? j.stage}</span>
                          <span className="num text-ink-2">
                            {day(j.planned_start)}
                            {j.planned_end !== j.planned_start && ` → ${day(j.planned_end)}`} · {Math.round(j.work_sec / 60)}분
                          </span>
                          <Badge tone={j.status === "DONE" ? "ok" : j.status === "IN_PROGRESS" ? "warn" : "neutral"}>{j.status === "DONE" ? "완료" : j.status === "IN_PROGRESS" ? "진행" : "예정"}</Badge>
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}

                <Section title="실적 · 검사 기록" sub="정정하면 원 기록은 '대체됨'으로 남습니다">
                  {d.results.length + d.inspections.length === 0 ? (
                    <p className="text-[0.84rem] text-ink-3">아직 기록이 없습니다.</p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {[...d.results.map((r) => ({ k: "r" as const, at: r.recorded_at, r })), ...d.inspections.map((i) => ({ k: "i" as const, at: i.inspected_at, i }))]
                        .sort((a, b) => (a.at < b.at ? -1 : 1))
                        .map((x) =>
                          x.k === "r" ? (
                            <li key={x.r.id} className={cx("flex flex-wrap items-start justify-between gap-2 py-2.5", x.r.status !== "ACTIVE" && "opacity-55")}>
                              <div className="min-w-0 text-[0.82rem]">
                                <p className="font-semibold">
                                  {STAGE_LABEL[x.r.stage]} 실적 {x.r.status !== "ACTIVE" && <Badge>대체됨</Badge>} {x.r.corrects_id && <Badge tone="info">정정: {x.r.correction_reason}</Badge>}
                                </p>
                                <p className="text-ink-2">{x.r.lines.map((l) => `${lineDesc(l.orderLineId)?.line_no}번 양품 ${l.good}${l.defect ? ` · 불량 ${l.defect}` : ""}`).join(" / ")}</p>
                                <p className="text-[0.72rem] text-ink-3">
                                  {dt(x.r.recorded_at)} · {x.r.recorded_by_name ?? ""}
                                </p>
                              </div>
                              {prod && x.r.status === "ACTIVE" && <CorrectButton kind="result" id={x.r.id} lines={fl.filter((l) => x.r.lines.some((y) => y.orderLineId === l.id))} initial={Object.fromEntries(x.r.lines.map((y) => [y.orderLineId, { good: y.good, defect: y.defect }]))} />}
                            </li>
                          ) : (
                            <li key={x.i.id} className={cx("flex flex-wrap items-start justify-between gap-2 py-2.5", x.i.status !== "ACTIVE" && "opacity-55")}>
                              <div className="min-w-0 text-[0.82rem]">
                                <p className="font-semibold">
                                  품질 검사 {x.i.status !== "ACTIVE" && <Badge>대체됨</Badge>} {x.i.corrects_id && <Badge tone="info">정정: {x.i.correction_reason}</Badge>}
                                </p>
                                <p className="text-ink-2">{x.i.lines.map((l) => `${lineDesc(l.orderLineId)?.line_no}번 합격 ${l.passed}${l.failed ? ` · 불합격 ${l.failed} (${l.defects.map((df) => `${DEFECT_TYPE[df.type]}/${DEFECT_CAUSE[df.cause]} ${df.qty}`).join(", ")})` : ""}`).join(" / ")}</p>
                                <p className="text-[0.72rem] text-ink-3">
                                  {dt(x.i.inspected_at)} · {x.i.inspector_name ?? ""}
                                </p>
                              </div>
                              {prod && x.i.status === "ACTIVE" && <CorrectButton kind="inspection" id={x.i.id} lines={fl.filter((l) => x.i.lines.some((y) => y.orderLineId === l.id))} initial={Object.fromEntries(x.i.lines.map((y) => [y.orderLineId, { passed: y.passed, failed: y.failed, defects: y.defects }]))} />}
                            </li>
                          ),
                        )}
                    </ul>
                  )}
                </Section>
                </Disclose>

                {d.rework.length > 0 && (
                  <Section primary title="재작업" sub="불합격 → 재작업 지시 (재제작 수량은 다음 생산계획에 자동 포함)">
                    <ul className="space-y-2">
                      {d.rework.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-[0.82rem]">
                          <span>
                            {lineDesc(r.order_line_id)?.line_no}번 · {r.qty}장 · {DEFECT_TYPE[r.defect_type] ?? r.defect_type}/{DEFECT_CAUSE[r.cause] ?? r.cause} · {REWORK_DECISION[r.decision]}
                            {d.canCost && <span className="num text-ink-3"> · 예상 {won(r.est_cost)}{r.actual_cost != null && ` · 실제 ${won(r.actual_cost)}`}</span>}
                          </span>
                          <SB map={REWORK_STATUS} v={r.status} />
                        </li>
                      ))}
                    </ul>
                  </Section>
                )}

                {d.canCost && d.closeout && <CloseoutCard c={d.closeout} orderId={o.id} />}
              </div>

              <div className="min-w-0 space-y-5 @3xl/main:row-span-2">
                {d.canPrice && (
                  <Section primary title="금액">
                    <KV
                      cols={1}
                      items={[
                        ["공급가", won(o.supply_amount)],
                        ["부가세 포함", won(o.total)],
                        ...((d.canCost
                          ? [
                              ["견적 시 예상 원가", won(d.costing?.est_cost)],
                              ["견적 시 예상 마진", pct(d.costing?.est_margin_rate)],
                              ["통합 생산", d.costing?.merged_with?.length ? d.costing.merged_with.join(", ") : "단독"],
                            ]
                          : [["마진 등급", <GradeBadge key="g" g={d.costing?.margin_grade} />]]) as [string, React.ReactNode][]),
                      ]}
                    />
                  </Section>
                )}
                <Attachments orderId={o.id} role={me?.role ?? ""} />
                <Section title="생산계획">
                  {d.plans.length === 0 ? (
                    <p className="text-[0.84rem] text-ink-3">아직 계획 전입니다.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {d.plans.map((p) => (
                        <li key={p.id}>
                          <Link href={`/ax/production/plans/${p.id}`} className="hov hov-row flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[0.82rem]">
                            <span className="font-semibold">
                              {p.plan_no} <span className="font-normal text-ink-3">{glass.name(p.material_id)} · 원판 {p.sheets}장</span>
                            </span>
                            <SB map={PLAN_STATUS} v={p.status} />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section primary title="출하 · 청구">
                  {d.shipments.length === 0 ? (
                    <p className="text-[0.84rem] text-ink-3">출하 기록이 없습니다.</p>
                  ) : (
                    <ul className="space-y-1.5 text-[0.82rem]">
                      {d.shipments.map((s) => (
                        <li key={s.id} className="flex items-center justify-between gap-2">
                          <span>
                            {s.shipment_no} · {s.lines.reduce((t, l) => t + l.qty, 0)}장 · {day(s.planned_date)}
                            {d.canPrice && s.delivery_cost !== undefined && <span className="text-ink-3"> · 운송비 {s.delivery_cost === null ? "미기록" : won(s.delivery_cost)}</span>}
                            {s.status === "PLANNED" && o.promised_date && (s.planned_date > o.promised_date || (!!o.due_prev && s.planned_date < o.promised_date)) && (
                              <span className="block text-[0.74rem] font-semibold text-warn">약속 출하일 {day(o.promised_date)}와 다릅니다 — 취소하고 새 날짜로 다시 잡아주세요</span>
                            )}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <SB map={SHIP_STATUS} v={s.status} />
                            <LinkButton href={`/ax/finance/shipments/${s.id}/print`} size="sm" variant="ghost" icon={<Printer size={14} />} testid="shipment-print" label={`${s.shipment_no} ${d.canPrice ? "거래명세서" : "출고증"} 보기`}>
                              {d.canPrice ? "명세서" : "출고증"}
                            </LinkButton>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {d.invoices.length > 0 && (
                    <ul className="mt-3 space-y-1.5 border-t border-line pt-3 text-[0.82rem]">
                      {d.invoices.map((i) => (
                        <li key={i.id} className="flex items-center justify-between gap-2">
                          <span className="num">
                            {i.invoice_no} · {won(i.total)} · 미수 {won(i.outstanding)}
                          </span>
                          <SB map={INVOICE_STATUS} v={i.status} />
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              </div>
              <div className="min-w-0">
                <Disclose label="사건 기록 보기" hint="같은 사건번호의 요청 → 견적 → 생산 → 출하 기록" testid="order-timeline">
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

function Prog({ label, v, of, tone = "theme" }: { label: string; v: number; of: number; tone?: "theme" | "ok" | "warn" }) {
  return (
    <div>
      <div className="mb-0.5 flex justify-between gap-1">
        <span className="truncate text-ink-3">{label}</span>
        <span className="num font-semibold">
          {v}/{of}
        </span>
      </div>
      <Meter value={v} max={of} tone={v >= of ? "ok" : tone === "warn" ? "warn" : "theme"} label={label} />
    </div>
  );
}

function PriorityButton({ d }: { d: Detail }) {
  const o = d.order;
  return (
    <ReasonButton
      name="order.setPriority"
      args={{ orderId: o.id, expectedVersion: o.version }}
      title="우선순위 변경 (긴급 처리)"
      label="변경 사유"
      icon={<Zap size={16} />}
      done="우선순위를 바꾸고 전체 일정을 다시 계산했습니다."
      body={
        <p>
          0이 가장 급합니다 (보통 5). 저장하면 모든 진행 주문의 일정을 다시 계산합니다.{" "}
          <Link href={`/ax/production?rush=${o.id}`} className="font-semibold text-tink underline">
            저장 전에 다른 주문 영향 미리보기
          </Link>
        </p>
      }
      extra={(v, set) => (
        <Field label="우선순위" htmlFor="prio">
          <Select id="prio" value={String(v.priority ?? o.priority)} onChange={(e) => set({ priority: Number(e.target.value) })}>
            {Array.from({ length: 10 }, (_, i) => (
              <option key={i} value={i}>
                {i}
                {i === 0 ? " (최우선)" : i === 5 ? " (보통)" : ""}
              </option>
            ))}
          </Select>
        </Field>
      )}
      testid="order-priority"
    >
      우선순위
    </ReasonButton>
  );
}

function CloseoutCard({ c, orderId }: { c: NonNullable<Detail["closeout"]>; orderId: string }) {
  return (
    <Section
      title="예상 원가 vs 실제 원가"
      sub={`견적 기준 ${c.est.basis === "MERGED" ? "통합 생산" : "단독 생산"} · 실제 = 사용한 원판 LOT 단가 · 실제 수량 · 완료된 강화로 · 재작업 · 실제 운송비 · 계산 ${dt(c.computed_at)}${c.recomputed ? ` (재계산 ${c.recomputed}회)` : ""}`}
      tour="profit-closeout"
      right={<CmdButton name="closeout.recompute" args={{ orderId }} size="sm" done="원가 정산을 다시 계산했습니다.">다시 계산</CmdButton>}
    >
      <div className="-mx-5 overflow-x-auto border-y border-line">
        <table className="tbl tbl-fit min-w-[460px]">
          <thead>
            <tr>
              <th>항목</th>
              <th className="text-right">예상</th>
              <th className="text-right">실제</th>
              <th className="text-right">차이</th>
            </tr>
          </thead>
          <tbody>
            {COMP.map(([k, label]) => (
              <tr key={k} className={k === "total" ? "font-bold" : ""}>
                <td>{label}</td>
                <td className="num text-right">{won(c.est[k])}</td>
                <td className="num text-right">{won(c.actual[k])}</td>
                <td className={cx("num text-right", (c.variance[k] ?? 0) > 0 ? "text-bad" : (c.variance[k] ?? 0) < 0 ? "text-ok" : "")}>{(c.variance[k] ?? 0) > 0 ? "+" : ""}{won(c.variance[k])}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {c.actual.missing?.length > 0 && (
        <Notice tone="warn" title="실제 원가 기록이 부족한 항목">
          <ul className="list-disc pl-5">
            {c.actual.missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </Notice>
      )}
    </Section>
  );
}
