"use client";
/** 생산계획 — 계획 전 주문 묶기(통합 생산) · 원판·잔재 배치 계획 · 작업 지시 · 강화로 대기 · 공정 부하 · 긴급 주문 영향 미리보기 */
import Link from "next/link";
import { movedText } from "@/lib/client/moved";
import { useGlass } from "@/lib/client/glass";
import { SheetWait } from "@/components/inventory/SheetWait";
import { LateFeeChange } from "@/components/LateFee";
import type { FeeChange } from "@/lib/engine/lateFee";
import { Suspense, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { CalendarClock, Flame, Layers, RefreshCw, Zap } from "lucide-react";
import { useCommand, useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { ORDER_STATUS_LABEL, ORDER_TONE, PLAN_STATUS, STAGE_LABEL } from "@/lib/client/labels";
import { day, pct } from "@/lib/client/format";
import { CaseNo, Q, SB, Section } from "@/components/common";
import { CmdButton, ReasonButton } from "@/components/actions";
import { Modal, useToast } from "@/components/ui/overlay";
import { LinkButton, Badge, Button, Card, Empty, ErrorBox, LoadingBlock, Notice, PageHead, Tabs, Toggle, cx } from "@/components/ui/ui";
import { Disclose, revealTarget } from "@/components/view";
import { SectionNav } from "@/components/SectionNav";
import { AiButton } from "@/components/ai/AiAction";
import { useView } from "@/lib/client/view";

interface Board {
  today: string;
  orders: { id: string; case_no: string; status: string; promised_date: string | null; planned_ship_date: string | null; forecast_ship: string | null; late_days: number; material_on: string | null; sheets_to_order: number; no_sheet: number; priority: number; customer_name: string; version: number; site_name: string; late: boolean; toPlan: number; lines: { id: string; lineNo: number; description: string; qty: number; needCut: number; planned: number; spec: { plies: { materialId: string }[] } }[] }[];
  plans: { id: string; plan_no: string; material_id: string; status: string; metrics: { newSheets: number; remnantsUsed: number; utilization: number; pieces: number; shortageSheets: number }; short_now: number; baseline_metrics: { newSheets: number; utilization: number } | null; order_ids: string[]; planned_date: string | null; version: number; cut_at: string | null }[];
  loads: { id: string; load_no: string; process: string; thickness_mm: number; coated: boolean; status: string; planned_date: string | null; utilization: number; cycle_sec: number; version: number; plan_status: string; plan_no: string }[];
  rework: { id: string; case_no: string; qty: number; status: string }[];
  capacity: Record<string, number>;
  loadByStage: Record<string, { day: string; sec: number }[]>;
  mergeGroups: { materialId: string; orderIds: string[]; pieces: number }[];
  configStatus: string;
}

export default function ProductionPage() {
  return (
    <Suspense>
      <Production />
    </Suspense>
  );
}

function Production() {
  const q = useQuery<Board>("prod.board", {});
  const sp = useSearchParams();
  const router = useRouter();
  const { me } = useSession();
  const canPlan = me?.role === "ceo" || me?.role === "production";
  const rush = sp.get("rush");
  const { simple } = useView();
  return (
    <div data-nav-scope>
      <PageHead
        title="생산계획"
        sub={simple ? "계획할 주문 → 재단 → 강화로 순서로 처리하세요. 전체 일정·공정 부하는 아래에서 펼쳐 봅니다." : "발주 확정 주문을 재질별로 묶어 원판·잔재 배치와 강화로 적재를 계산하고, 유한용량 일정으로 출하일을 다시 계산합니다."}
        right={
          <>
            {canPlan && <AiButton actionId="PRODUCTION_MERGE_ANALYSIS" />}
            <CmdButton name="schedule.recompute" args={{}} icon={<RefreshCw size={16} />} done={(r) => movedText("전체 일정을 다시 계산했습니다.", r)}>
              일정 다시 계산
            </CmdButton>
          </>
        }
      />
      <Q q={q} rows={8}>
        {(d) => (
          <div className="space-y-5">
            <SectionNav topLabel="맨 위" />
            {simple && d.orders.some((o) => o.late) && (
              // 간편 보기에서도 납기 위험은 접지 않는다
              <Notice tone="bad" title={`납기 지연 위험 ${d.orders.filter((o) => o.late).length}건`}>
                지금부터 남은 작업을 진행하면 약속일을 넘깁니다.{" "}
                <button type="button" className="font-semibold underline" onClick={() => revealTarget("prod-orders")} data-testid="prod-late-open">
                  진행 주문 일정 열기
                </button>
              </Notice>
            )}
            <SheetNotice orders={d.orders} />
            <PlanBuilder d={d} canPlan={canPlan} />
            <div className={cx("grid gap-5", !simple && "@5xl/main:grid-cols-2")}>
              <PlansCard d={d} canPlan={canPlan} />
              <FurnaceQueue d={d} canPlan={canPlan} />
            </div>
            <Disclose label="전체 일정 · 공정 부하 보기" hint={`진행 주문 ${d.orders.length}건의 약속·계획 출하일 · 긴급 주문 영향 미리보기 · 공정별 부하`} testid="prod-more" reveals={["prod-orders"]}>
              <LoadChart d={d} />
              <OrdersCard d={d} onRush={(id) => router.replace(`/ax/production?rush=${id}`)} />
            </Disclose>
          </div>
        )}
      </Q>
      {rush && <RushModal orderId={rush} onClose={() => router.replace("/ax/production")} order={q.data?.orders.find((o) => o.id === rush)} />}
    </div>
  );
}

/** 원판이 모자란 주문은 계획을 세워도 작업 지시할 수 없다 — 계획 화면에서 먼저 알린다 */
function SheetNotice({ orders }: { orders: Board["orders"] }) {
  const need = orders.filter((o) => o.sheets_to_order > 0);
  const wait = orders.filter((o) => o.material_on && !o.sheets_to_order);
  if (!need.length && !wait.length) return null;
  return (
    <div data-testid="sheet-notice">
      <Notice tone={need.length ? "warn" : "info"} title={need.length ? `원판을 발주해야 만들 수 있는 주문 ${need.length}건` : `발주한 원판을 기다리는 주문 ${wait.length}건`}>
        출하 예상에는 원판이 들어오는 날부터 만드는 것으로 넣었습니다.
        <span className="mt-2 block">
          <LinkButton href="/ax/optimize?tab=needs" size="sm" className="min-h-[44px]" testid="sheet-needs-link">
            모자란 원판 보기
          </LinkButton>
        </span>
      </Notice>
    </div>
  );
}

function PlanBuilder({ d, canPlan }: { d: Board; canPlan: boolean }) {
  const glass = useGlass();
  const cmd = useCommand();
  const toast = useToast();
  const router = useRouter();
  const pending = d.orders.filter((o) => o.toPlan > 0 && o.status !== "ON_HOLD");
  const [sel, setSel] = useState<string[]>([]);
  const [useRem, setUseRem] = useState(true);
  async function build(ids: string[]) {
    const r = await cmd.run<{ plans: { planId: string; planNo: string; materialId: string; sheets: number; baselineSheets: number; remnantsUsed: number; utilization: number; baselineUtilization: number; shortage: number }[] }>("plan.build", { orderIds: ids, useRemnants: useRem });
    if (r) {
      setSel([]);
      toast("ok", `생산계획 ${r.plans.length}건: ${r.plans.map((p) => `${glass.name(p.materialId)} 원판 ${p.sheets}장(일반 방식 ${p.baselineSheets}장)`).join(", ")}`);
      if (r.plans.length === 1) router.push(`/ax/production/plans/${r.plans[0].planId}`);
    }
  }
  const matsOf = (o: Board["orders"][number]) => [...new Set(o.lines.flatMap((l) => l.spec.plies.map((p) => glass.name(p.materialId))))];
  return (
    <Section primary title="계획 전 주문" sub={`재단할 조각이 남은 주문 ${pending.length}건 · 같은 재질을 함께 선택하면 한 번에 배치합니다`} tour="prod-merge" testid="plan-builder">
      {d.mergeGroups.length > 0 && (
        <div className="mb-4 grid gap-2 @3xl/main:grid-cols-2">
          {d.mergeGroups.map((g) => (
            <div key={g.materialId} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[var(--t-chart-2)]/40 bg-[color-mix(in_srgb,var(--t-chart-2)_8%,white)] p-3">
              <div className="min-w-0">
                <p className="text-[0.88rem] font-bold">
                  <Layers size={15} className="mr-1 inline" aria-hidden />
                  {glass.name(g.materialId)} 통합 생산 후보 · 주문 {g.orderIds.length}건 · {g.pieces}조각
                </p>
                <p className="truncate text-[0.74rem] text-ink-3">{g.orderIds.map((id) => d.orders.find((o) => o.id === id)?.case_no).join(", ")}</p>
              </div>
              {canPlan && (
                <Button size="sm" busy={cmd.busy} onClick={() => build(g.orderIds)} data-testid={`merge-build-${g.materialId}`}>
                  함께 계획
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
      {pending.length === 0 ? (
        <Empty title="계획할 주문이 없습니다." />
      ) : (
        <>
          <ul className="divide-y divide-line rounded-2xl border border-line">
            {pending.map((o) => (
              <li key={o.id} className="flex items-center gap-2 px-3 py-2.5">
                {canPlan && (
                  /* 손가락으로 누르기 쉬운 44px 영역 */
                  <label className="-my-2 -ml-2 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
                    <input type="checkbox" className="h-5 w-5" checked={sel.includes(o.id)} onChange={(e) => setSel(e.target.checked ? [...sel, o.id] : sel.filter((x) => x !== o.id))} aria-label={`${o.case_no} 선택`} />
                  </label>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[0.88rem] font-semibold">
                    <CaseNo v={o.case_no} href={`/ax/orders/${o.id}`} /> {o.customer_name}
                  </p>
                  <p className="text-[0.74rem] text-ink-3">
                    {matsOf(o).join(" · ")} · 재단 남음 {o.toPlan}조각 · 약속 {day(o.promised_date)}
                  </p>
                  {(o.late || o.priority < 5 || o.material_on || o.no_sheet > 0) && (
                    <p className="mt-1 flex flex-wrap gap-1">
                      <SheetWait on={o.material_on} toOrder={o.sheets_to_order} noSheet={o.no_sheet} />
                      {o.late && <Badge tone="bad">지연 위험{o.late_days > 0 && ` · ${o.late_days}일`}</Badge>}
                      {o.priority < 5 && <Badge tone="warn">우선 {o.priority}</Badge>}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {canPlan && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <Toggle checked={useRem} onChange={setUseRem} label="재고 잔재 먼저 사용" id="use-rem" />
              <Button busy={cmd.busy} disabled={!sel.length} onClick={() => build(sel)} data-testid="plan-build">
                선택 {sel.length}건으로 생산계획 만들기
              </Button>
            </div>
          )}
          <ErrorBox error={cmd.error} />
        </>
      )}
    </Section>
  );
}

function PlansCard({ d, canPlan }: { d: Board; canPlan: boolean }) {
  const glass = useGlass();
  const [tab, setTab] = useState<"open" | "cut">("open");
  const list = d.plans.filter((p) => (tab === "open" ? ["PLANNED", "RELEASED"].includes(p.status) : p.status === "CUT"));
  return (
    <Section primary title="재단 계획" sub="계획 → 작업 지시(원판 부족 확인) → 재단 완료(원판 소비·잔재 생성)" right={<Tabs value={tab} onChange={setTab} items={[{ id: "open", label: "진행", count: d.plans.filter((p) => ["PLANNED", "RELEASED"].includes(p.status)).length }, { id: "cut", label: "최근 완료" }]} />}>
      {list.length === 0 ? (
        <Empty title={tab === "open" ? "진행 중인 계획이 없습니다." : "최근 14일 완료 기록이 없습니다."} />
      ) : (
        <ul className="space-y-2">
          {list.map((p) => (
            <li key={p.id} className="rounded-2xl border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={`/ax/production/plans/${p.id}`} className="font-bold hover:underline" data-testid="plan-link">
                  {p.plan_no} <span className="font-normal text-ink-3">· {glass.name(p.material_id)}</span>
                </Link>
                <SB map={PLAN_STATUS} v={p.status} />
              </div>
              <p className="num mt-1 text-[0.8rem] text-ink-2">
                원판 {p.metrics.newSheets}장{p.baseline_metrics && <span className="text-ink-3"> (일반 방식 {p.baseline_metrics.newSheets}장)</span>} · 잔재 {p.metrics.remnantsUsed}장 · 사용률 {pct(p.metrics.utilization)} · 주문 {p.order_ids.length}건
                {p.short_now > 0 && <b className="text-bad"> · 원판 부족 {p.short_now}장</b>}
              </p>
              {canPlan && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {p.status === "PLANNED" && (
                    <CmdButton name="plan.release" args={{ planId: p.id, expectedVersion: p.version }} size="sm" variant="primary" done="작업 지시했습니다." testid="plan-release">
                      작업 지시
                    </CmdButton>
                  )}
                  {p.status === "RELEASED" && (
                    <Link href={`/ax/production/plans/${p.id}#cut`} className="hov press inline-flex min-h-[44px] items-center rounded-xl bg-cta px-3 text-[0.82rem] font-semibold text-white">
                      재단 완료 기록
                    </Link>
                  )}
                  {["PLANNED", "RELEASED"].includes(p.status) && (
                    <ReasonButton name="plan.cancel" args={{ planId: p.id, expectedVersion: p.version }} title="계획 취소" label="취소 사유" body="예약한 원판·잔재가 풀리고 주문은 다시 '계획 전'이 됩니다." size="sm" variant="ghost" done="계획을 취소했습니다.">
                      취소
                    </ReasonButton>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function FurnaceQueue({ d, canPlan }: { d: Board; canPlan: boolean }) {
  const [all, setAll] = useState(false);
  // 지금 할 수 있는 것(재단이 끝난 로드)부터 — 나머지는 접어 두고 몇 회인지 알려준다
  const planned = d.loads.filter((l) => l.status === "PLANNED");
  const ready = planned.filter((l) => l.plan_status === "CUT");
  const waiting = [...ready, ...planned.filter((l) => l.plan_status !== "CUT")];
  const FIRST = Math.max(6, Math.min(ready.length, 10));
  const rest = waiting.length - FIRST;
  return (
    <Section primary title="강화로 대기" sub={`재단이 끝난 로드 ${ready.length}회 · 재단 전 예약 ${waiting.length - ready.length}회`} tour="furnace-queue">
      {waiting.length === 0 ? (
        <Empty title="대기 중인 강화로 작업이 없습니다." />
      ) : (
        <ul className="space-y-2">
          {(all ? waiting : waiting.slice(0, FIRST)).map((l) => (
            <li key={l.id} className={cx("flex items-center justify-between gap-3 rounded-xl border px-3 py-2", l.plan_status === "CUT" ? "border-[#e2c3ae] bg-[#fdf6f1]" : "border-dashed border-line-strong bg-surface-2")}>
              <div className="min-w-0 flex-1 text-[0.82rem]">
                <p className="font-semibold">
                  <Flame size={14} className="mr-1 inline text-[#c0622f]" aria-hidden />
                  {l.load_no} · {l.process === "HS" ? "배강도" : "강화"} {l.thickness_mm}mm{l.coated ? " 코팅" : ""}
                </p>
                <p className="num text-[0.72rem] text-ink-3">
                  {l.plan_no} · 바닥 {pct(l.utilization, 0)} · {Math.round(l.cycle_sec / 60)}분 · {day(l.planned_date)}
                </p>
              </div>
              {canPlan && l.plan_status === "CUT" ? (
                <CmdButton name="load.done" args={{ loadId: l.id, expectedVersion: l.version }} size="sm" variant="primary" done={`${l.load_no} 강화 완료`} testid="load-done">
                  강화 완료
                </CmdButton>
              ) : (
                <Badge>재단 대기</Badge>
              )}
            </li>
          ))}
        </ul>
      )}
      {rest > 0 && (
        <Button size="sm" variant="ghost" className="mt-2 w-full" onClick={() => setAll(!all)} aria-expanded={all} data-testid="furnace-more">
          {all ? "접기" : `나머지 ${rest}회 보기`}
        </Button>
      )}
    </Section>
  );
}

function LoadChart({ d }: { d: Board }) {
  const stages = Object.keys(d.loadByStage);
  const days = d.loadByStage[stages[0]]?.map((x) => x.day) ?? [];
  return (
    <Card className="p-5">
      <div className="mb-3">
        <h2 className="text-[1.02rem] font-bold">공정별 부하 (앞으로 15근무일)</h2>
        <p className="text-[0.78rem] text-ink-3">하루 가용시간 대비 계획 작업시간 · 100% 넘으면 병목 · 제조조건 {d.configStatus === "CONFIRMED" ? "공장 확인값" : "가설값"} 기준</p>
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-[720px] border-separate border-spacing-1 text-[0.7rem]">
          <thead>
            <tr>
              <th className="sticky left-0 z-[1] w-16 bg-surface text-left font-semibold text-ink-3">공정</th>
              {days.map((x) => (
                <th key={x} className="num font-semibold text-ink-3">
                  {x.slice(5).replace("-", "/")}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stages.map((s) => (
              <tr key={s}>
                <td className="sticky left-0 z-[1] whitespace-nowrap bg-surface pr-1 font-semibold text-ink-2">{STAGE_LABEL[s] ?? s}</td>
                {d.loadByStage[s].map((x) => {
                  const r = d.capacity[s] ? x.sec / d.capacity[s] : 0;
                  return (
                    <td key={x.day} title={`${STAGE_LABEL[s]} ${x.day}: ${Math.round(x.sec / 60)}분 / ${Math.round((d.capacity[s] ?? 0) / 60)}분`} className={cx("num h-8 min-w-9 rounded-md text-center font-semibold", r === 0 ? "bg-[#f1f3f5] text-ink-3" : r < 0.6 ? "bg-[#e6f3ec] text-[#0f6a40]" : r < 1 ? "bg-warn-soft text-warn" : "bg-bad text-white")}>
                      {r === 0 ? "" : `${Math.round(r * 100)}`}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function OrdersCard({ d, onRush }: { d: Board; onRush: (id: string) => void }) {
  const rows = useMemo(() => [...d.orders].sort((a, b) => (a.promised_date ?? "9") < (b.promised_date ?? "9") ? -1 : 1), [d.orders]);
  return (
    <Section title="진행 주문 일정" sub="약속 출하일 순 · 예상 출하는 오늘부터 남은 작업으로 다시 계산한 날짜">
      {rows.length === 0 ? (
        <Empty title="진행 중인 주문이 없습니다." />
      ) : (
        <div className="-mx-5 overflow-x-auto border-t border-line">
          <table className="tbl tbl-cards min-w-[720px]" data-cols="3">
            <thead>
              <tr>
                <th>사건</th>
                <th>거래처</th>
                <th>상태</th>
                <th>약속</th>
                <th>예상 출하</th>
                <th className="text-right">우선</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id} className="hov-row">
                  <td data-c="title">
                    <CaseNo v={o.case_no} href={`/ax/orders/${o.id}`} />
                  </td>
                  <td className="max-w-[200px] truncate font-semibold" data-c="sub">{o.customer_name}</td>
                  <td data-c="tag">
                    <Badge tone={ORDER_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status as keyof typeof ORDER_STATUS_LABEL]}</Badge>
                  </td>
                  <td className="num" data-label="약속 출하">{day(o.promised_date)}</td>
                  <td className="num" data-label="예상 출하">
                    <span className={cx("whitespace-nowrap", o.late && "font-bold text-bad")}>{o.forecast_ship ? day(o.forecast_ship) : o.no_sheet > 0 ? "계산 불가" : "보류 중"}</span>
                    {o.late && o.late_days > 0 && <span className="block whitespace-nowrap text-[0.74rem] font-bold text-bad">{o.late_days}일 늦음</span>}
                    {(o.material_on || o.no_sheet > 0) && <span className="mt-0.5 block whitespace-nowrap"><SheetWait compact on={o.material_on} toOrder={o.sheets_to_order} noSheet={o.no_sheet} /></span>}
                    {o.planned_ship_date !== o.forecast_ship && o.forecast_ship && <span className="block whitespace-nowrap text-[0.72rem] text-ink-3">{o.planned_ship_date ? `계획 ${day(o.planned_ship_date)}` : "계획 전"}</span>}
                  </td>
                  <td className="num text-right" data-label="우선순위">{o.priority}</td>
                  <td className="text-right" data-c="act">
                    {!["READY_TO_SHIP", "PARTIALLY_SHIPPED", "ON_HOLD"].includes(o.status) && (
                      <Button size="sm" variant="ghost" icon={<Zap size={14} />} onClick={() => onRush(o.id)} data-testid="rush-preview">
                        긴급 처리 영향
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function RushModal({ orderId, onClose, order }: { orderId: string; onClose: () => void; order?: Board["orders"][number] }) {
  const q = useQuery<{ noSheet?: number; before?: { shipDate: string; lateDays: number }; after?: { shipDate: string; lateDays: number }; impacts: { id: string; caseNo: string; label: string; due?: string; before: string; after: string; slipDays: number; becameLate: boolean }[]; fee?: FeeChange }>("schedule.rushPreview", { orderId });
  const slipped = (q.data?.impacts ?? []).filter((i) => i.slipDays > 0);
  // 올려도 날짜가 같으면 '좋아짐'처럼 초록으로 보여 주지 않는다
  const gain = !!q.data?.before && !!q.data.after && q.data.after.shipDate < q.data.before.shipDate;
  return (
    <Modal open onClose={onClose} title={<>긴급 처리 미리보기 {order && <span className="whitespace-nowrap">· {order.case_no}</span>}</>} wide testid="rush-modal">
      {q.loading ? (
        <LoadingBlock rows={4} />
      ) : q.error ? (
        <ErrorBox error={q.error} retry={() => void q.refetch()} />
      ) : q.data?.noSheet ? (
        <div data-testid="rush-no-sheet">
          <Notice tone="bad" title="맞는 원판 규격이 없어 출하일을 계산할 수 없습니다">
            사용 중인 원판 규격 어디에도 들어가지 않는 조각이 {q.data.noSheet}개 있습니다. 순서를 올려도 만들 수 없으니, 대표가 운영 설정에서 규격을 다시 켜거나 새로 등록해야 합니다.
          </Notice>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-[0.84rem] text-ink-3">저장하지 않고 계산만 합니다. 이 주문을 우선순위 0(최우선)으로 올리면:</p>
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-line p-3">
              <p className="text-[0.74rem] text-ink-3">지금 순서대로</p>
              <p className="num text-[1.2rem] font-extrabold">{day(q.data?.before?.shipDate ?? null)}</p>
            </div>
            <div className={cx("rounded-2xl border p-3", gain ? "border-ok/30 bg-ok-soft" : "border-line bg-surface-2")}>
              <p className="text-[0.74rem] text-ink-3">최우선 처리 시</p>
              <p className={cx("num text-[1.2rem] font-extrabold", gain && "text-ok")}>{day(q.data?.after?.shipDate ?? null)}</p>
            </div>
          </div>
          {order?.promised_date && q.data?.after && (
            <p className="text-[0.84rem] text-ink-2" data-testid="rush-promise">
              약속 출하일 <b className="num">{day(order.promised_date)}</b> — {q.data.before && q.data.before.shipDate <= order.promised_date ? <b className="text-ok">지금 순서로도 지킬 수 있습니다</b> : q.data.after.shipDate <= order.promised_date ? <b className="text-ok">최우선으로 올리면 지킬 수 있습니다</b> : <b className="text-bad">최우선으로 올려도 지키기 어렵습니다</b>}
            </p>
          )}
          {!gain && (
            <Notice tone="info" title="순서를 올려도 출하일이 앞당겨지지 않습니다">
              남은 공정에 걸리는 날수이거나, 먼저 처리하기로 한 다른 주문이 같은 설비를 쓰고 있기 때문입니다. {order && order.late ? "주문 화면에서 거래처와 새 날짜를 합의하거나 나눠서 출하하는 방법을 검토하세요." : "지금 순서를 그대로 두어도 됩니다."}
            </Notice>
          )}
          <div>
            <p className="mb-2 text-[0.86rem] font-bold">
              <CalendarClock size={16} className="mr-1 inline" aria-hidden />
              다른 주문 영향 ({slipped.length}건 늦어짐)
            </p>
            {slipped.length === 0 ? (
              <Notice tone="ok">다른 주문의 출하일 변화가 없습니다.</Notice>
            ) : (
              <ul className="divide-y divide-line rounded-xl border border-line">
                {slipped.map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[0.82rem]">
                    <span>
                      <b>{i.caseNo}</b> {i.label}
                    </span>
                    <span className="num">
                      {day(i.before)} → <b className={i.becameLate ? "text-bad" : "text-warn"}>{day(i.after)}</b> ({i.slipDays}일){i.becameLate && <Badge tone="bad" className="ml-1">약속일 초과</Badge>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <LateFeeChange fee={q.data?.fee} />
          {order && (
            <div className="flex justify-end">
              <ReasonButton name="order.setPriority" args={{ orderId, expectedVersion: order.version, priority: 0 }} title="최우선으로 변경" label="사유 (거래처 요청 등)" variant={gain ? "primary" : "secondary"} done="최우선으로 바꾸고 일정을 다시 계산했습니다." onDone={onClose} testid="rush-apply">
                최우선으로 적용
              </ReasonButton>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
