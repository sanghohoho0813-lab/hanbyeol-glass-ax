"use client";
/** 원가·수익성 — 주문별 예상 vs 실제 원가 정산 · 업종별 마진 · 원가 보정 제안(대표 승인) · 설정 버전 이력 */
import Link from "next/link";
import { useMemo } from "react";
import { ListSearch, MoreRow, useListArgs, type ListArgs } from "@/components/lists";
import { RefreshCw } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { costSourceLabel, type CostParams } from "@/lib/engine/config";
import type { CalibrationEffect, VersionAccuracy } from "@/lib/engine/calibration";
import { useSession } from "@/lib/client/session";
import type { CustomerMargin } from "@/lib/engine/margin";
import { CustomerMarginTable } from "@/components/quote/CustomerMargins";
import { ORDER_STATUS_LABEL, ORDER_TONE } from "@/lib/client/labels";
import { dt, man, pct, won } from "@/lib/client/format";
import { CaseNo, HBars, Q, Section } from "@/components/common";
import { CmdButton, ReasonButton } from "@/components/actions";
import { Badge, Empty, Notice, PageHead, Stat, cx } from "@/components/ui/ui";

interface PD {
  orders: { id: string; case_no: string; status: string; supply_amount: number; confirmed_at: string; data_class: string; customer_name: string; segment: string; est_cost: number; est_margin_rate: number; verdict: string; basis: string; actual_cost: number | null; missing: number }[];
  /** 전체 주문 기준 (목록에 보이는 주문이 아니라) */
  total: number;
  summary: { closed: number; open: number; usable: number; revenue: number; est: number; actual: number; ratio: number | null };
  segments: { segment: string; revenue: number; cost: number }[];
  customers: CustomerMargin[];
  proposals: { id: string; factor: string; sample_n: number; ratio_mean: number; ratio_sd: number; current_value: number; proposed_value: number; status: string; applied_version: number | null; created_at: string; decided_at: string | null }[];
  accuracy: { dataClass: "DEMO" | "LIVE"; days: number; n: number; excluded: number; parts: { key: string; label: string; perOrder: number; share: number }[]; versions: VersionAccuracy[]; effect: CalibrationEffect };
  costVersions: { version_no: number; source: CostParams["source"]; base_source: CostParams["baseSource"]; active: boolean; note: string; created_at: string }[];
  configVersions: { version_no: number; status: string; active: boolean; note: string; created_at: string }[];
}

const SEG: Record<string, string> = { WINDOW: "창호업체", CONSTRUCTION: "건설사", INTERIOR: "인테리어", INSTALLER: "유리 시공", DISTRIBUTOR: "유통", ETC: "기타" };
const FACTOR: Record<string, string> = { materialContingencyRate: "원판 예비율", breakageRate: "파손 예비율" };
type Proposal = PD["proposals"][number];
/** 제안의 근거를 문장으로 — 원판은 비율(1.04 = 4% 더), 파손은 손실률 그대로 */
const why = (p: Proposal) => {
  const m = p.factor === "materialContingencyRate" ? p.ratio_mean - 1 : p.ratio_mean;
  return p.factor === "materialContingencyRate" ? `정산 ${p.sample_n}건에서 원판이 계획보다 평균 ${pct(Math.abs(m))} ${m >= 0 ? "더" : "덜"} 들었습니다` : `정산 ${p.sample_n}건에서 파손·재작업이 직접원가의 평균 ${pct(m)}였습니다`;
};
/** 주문마다 들쭉날쭉한 정도에 비해 차이가 작으면 (평균 오차 범위의 2배 안) 우연일 수 있다고 알린다 */
const shaky = (p: Proposal) => p.sample_n > 0 && Math.abs(p.proposed_value - p.current_value) < (2 * p.ratio_sd) / Math.sqrt(p.sample_n);
const signed = (v: number, f: (n: number) => string) => `${v > 0 ? "+" : ""}${f(v)}`;

export default function ProfitPage() {
  const list = useListArgs();
  const q = useQuery<PD>("profit.overview", list.args, { keep: true });
  const { me } = useSession();
  return (
    <div>
      <PageHead title="원가·수익성" sub="견적 때 예상한 원가와 실제 원가를 주문별로 비교합니다. 설정 보정은 대표가 승인해야 적용됩니다." />
      <Q q={q} rows={8}>
        {(d) => <Body d={d} isCeo={me?.role === "ceo"} list={list} busy={q.refreshing} />}
      </Q>
    </div>
  );
}

function Body({ d, isCeo, list, busy }: { d: PD; isCeo: boolean; list: ListArgs; busy: boolean }) {
  const s = useMemo(() => {
    const { revenue: rev, est, actual: act, ratio } = d.summary;
    return { rev, estMargin: rev ? (rev - est) / rev : null, actMargin: rev ? (rev - act) / rev : null, mean: ratio === null ? null : ratio - 1 };
  }, [d.summary]);
  const bySeg = useMemo(() => d.segments.map((g) => ({ label: SEG[g.segment] ?? g.segment, value: Math.round((g.revenue ? (g.revenue - g.cost) / g.revenue : 0) * 1000) / 10, sub: man(g.revenue) })), [d.segments]);
  const cls = d.accuracy.dataClass;
  return (
    <div className="space-y-5">
      {cls === "DEMO" && <Notice tone="warn" title="데모 데이터">아래 원가·마진은 가상 시나리오 결과입니다. 실제 한별강화의 원가가 아닙니다.</Notice>}
      <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
        <Stat label="원가 정산 완료 주문" value={d.summary.closed.toLocaleString()} sub={`진행 중 ${d.summary.open.toLocaleString()}건${d.summary.closed > d.summary.usable ? ` · 원가 기록 부족 ${d.summary.closed - d.summary.usable}건은 오른쪽 계산에서 뺌` : ""}`} testid="profit-closed" />
        <Stat label="정산 주문 매출" value={man(s.rev)} sub="공급가 기준" />
        <Stat label="실제 마진" value={pct(s.actMargin)} sub={`견적 때 예상 ${pct(s.estMargin)}`} tone={s.actMargin !== null && s.estMargin !== null && s.actMargin < s.estMargin ? "warn" : undefined} />
        <Stat label="실제−예상 원가 차이율 (평균)" value={s.mean === null ? "—" : `${s.mean > 0 ? "+" : ""}${pct(s.mean)}`} tone={s.mean !== null && s.mean > 0.05 ? "bad" : undefined} sub="+면 견적이 원가를 낮게 잡음" />
      </div>
      <CustomerMarginTable rows={d.customers} demo={cls === "DEMO"} />
      <Accuracy a={d.accuracy} />
      <Section
          title="원가 설정 보정 제안"
          sub="정산 5건 이상의 평균으로 계산합니다. 대표가 승인해야 다음 견적부터 적용됩니다."
          right={
            <CmdButton name="calibration.propose" args={{}} size="sm" icon={<RefreshCw size={14} />} done="보정 제안을 다시 계산했습니다.">
              다시 계산
            </CmdButton>
          }
        >
          {d.proposals.length === 0 ? (
            <p className="text-[0.84rem] text-ink-3">제안이 없습니다. 정산 표본이 5건보다 적거나, 지금 설정과 차이가 없습니다.</p>
          ) : (
            <ul className="grid gap-3 @3xl/main:grid-cols-2">
              {d.proposals.slice(0, 6).map((p) => (
                <li key={p.id} className="rounded-xl border border-line p-3.5 text-[0.82rem]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{FACTOR[p.factor] ?? p.factor}</span>
                    <Badge tone={p.status === "APPLIED" ? "ok" : p.status === "DISMISSED" ? "neutral" : "warn"}>{p.status === "APPLIED" ? `적용 (v${p.applied_version})` : p.status === "DISMISSED" ? "보류·대체" : "승인 대기"}</Badge>
                  </div>
                  <p className="num mt-1.5 text-[1.05rem]">
                    <span className="text-ink-3">{pct(p.current_value)} →</span> <b>{pct(p.proposed_value)}</b>
                  </p>
                  <p className="mt-1 text-ink-2">
                    {why(p)} <span className="text-ink-3">(주문별 편차 ±{pct(p.ratio_sd)})</span>
                  </p>
                  {p.status === "PROPOSED" && shaky(p) && (
                    <p className="mt-1 text-[0.78rem] font-semibold text-warn">주문별 편차에 비해 차이가 작아 우연일 수 있습니다. 정산이 더 쌓인 뒤 다시 계산하는 것도 방법입니다.</p>
                  )}
                  <p className="num mt-1 text-[0.72rem] text-ink-3">{dt(p.created_at)} 계산</p>
                  {isCeo && p.status === "PROPOSED" && (
                    <div className="mt-2 flex gap-2">
                      <ReasonButton name="calibration.decide" args={{ proposalId: p.id, apply: true }} field="note" min={0} title="보정 적용" label="메모 (선택)" body="새 원가 설정 버전이 만들어지고 이후 견적부터 적용됩니다. 이미 승인된 견적 스냅샷은 바뀌지 않습니다." size="sm" variant="primary" ok="적용" done="보정을 적용했습니다." testid="calibration-apply">
                        적용
                      </ReasonButton>
                      <ReasonButton name="calibration.decide" args={{ proposalId: p.id, apply: false }} field="note" min={0} title="보정 보류" label="메모 (선택)" size="sm" variant="ghost" ok="보류" done="보류했습니다.">
                        보류
                      </ReasonButton>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
      </Section>
      <Section primary title="주문별 원가 정산" sub="실제 = 소비된 원판 LOT 단가 · 실제 실적 수량 · 완료된 강화로 · 재작업 비용 · 기록된 운송비" tour="profit-closeout" testid="closeout-table" right={<ListSearch list={list} placeholder="사건번호·거래처" busy={busy} />}>
        {d.orders.length === 0 ? (
          <Empty title={list.q ? `‘${list.q}’에 맞는 주문이 없습니다.` : "주문이 없습니다."} />
        ) : (
          <>
          <div className="-mx-5 overflow-x-auto border-t border-line">
            <table className="tbl tbl-cards min-w-[700px]" data-cols="3">
              <thead>
                <tr>
                  <th>사건 · 거래처</th>
                  <th>상태</th>
                  <th className="text-right">공급가</th>
                  <th className="text-right">예상 원가</th>
                  <th className="text-right">실제 원가</th>
                  <th className="text-right">차이</th>
                  <th className="text-right">예상 → 실제 마진</th>
                </tr>
              </thead>
              <tbody>
                {d.orders.map((o) => {
                  const diff = o.actual_cost === null ? null : o.actual_cost - o.est_cost;
                  const am = o.actual_cost === null ? null : (o.supply_amount - o.actual_cost) / o.supply_amount;
                  return (
                    <tr key={o.id} className="hov-row">
                      <td data-c="title">
                        <CaseNo v={o.case_no} href={`/ax/orders/${o.id}`} />
                        <span className="mt-0.5 block font-semibold">{o.customer_name}</span>
                      </td>
                      <td data-c="tag">
                        <Badge tone={ORDER_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status as keyof typeof ORDER_STATUS_LABEL]}</Badge>
                        {!!o.missing && <span className="mt-0.5 block whitespace-nowrap text-[0.72rem] font-semibold text-warn">기록 부족 {o.missing}건</span>}
                      </td>
                      <td className="num text-right" data-label="공급가">{won(o.supply_amount)}</td>
                      <td className="num text-right" data-label="예상 원가">
                        {won(o.est_cost)}
                        {o.basis === "MERGED" && <span className="block text-[0.66rem] text-ink-3">통합 생산 기준</span>}
                      </td>
                      <td className="num text-right" data-label="실제 원가">{o.actual_cost === null ? <span className="text-ink-3">진행 중</span> : won(o.actual_cost)}</td>
                      <td className={cx("num text-right font-semibold", diff !== null && diff > 0 ? "text-bad" : diff !== null && diff < 0 ? "text-ok" : "")} data-label="차이">{diff === null ? "—" : `${diff > 0 ? "+" : ""}${pct(diff / o.est_cost)}`}</td>
                      <td className="num whitespace-nowrap text-right" data-c="wide" data-label="예상 → 실제 마진">
                        {pct(o.est_margin_rate)} → <b className={cx(am !== null && am < 0.08 && "text-bad")}>{pct(am)}</b>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <MoreRow shown={d.orders.length} total={d.total} onMore={list.more} busy={busy} className="-mx-5" flush />
          </>
        )}
      </Section>
      <div className="grid gap-5 @3xl/main:grid-cols-3">
        <Section title="업종별 마진" sub="정산 완료는 실제 원가, 진행 중은 예상 원가 기준">
          <HBars items={bySeg} unit="%" />
        </Section>
        <Section title="원가 설정 버전" right={<Link href="/ax/settings?tab=cost" className="text-[0.8rem] font-semibold text-tink hover:underline">설정</Link>}>
          <Versions rows={d.costVersions.map((v) => ({ no: v.version_no, active: v.active, tag: costSourceLabel({ source: v.source, baseSource: v.base_source }), note: v.note, at: v.created_at }))} />
        </Section>
        <Section title="제조조건 버전" right={<Link href="/ax/settings?tab=factory" className="text-[0.8rem] font-semibold text-tink hover:underline">설정</Link>}>
          <Versions rows={d.configVersions.map((v) => ({ no: v.version_no, active: v.active, tag: v.status === "CONFIRMED" ? "공장 확인" : "가설", note: v.note, at: v.created_at }))} />
        </Section>
      </div>
    </div>
  );
}

/**
 * 견적이 얼마나 맞았나 — ① 어느 항목에서 벌어졌나 (0을 가운데 둔 막대) ② 원가 설정 버전별 오차 ③ 보정 전후
 * 색은 좋고 나쁨이 아니라 방향: 황색 = 실제가 더 들었음(견적이 낮았음) · 파랑 = 덜 들었음(견적이 높았음)
 */
function Accuracy({ a }: { a: PD["accuracy"] }) {
  const max = Math.max(1, ...a.parts.map((p) => Math.abs(p.perOrder)));
  return (
    <Section title="견적이 얼마나 맞았나" sub={`최근 ${a.days}일 정산 ${a.n.toLocaleString()}건 · 실제 원가 − 견적 때 예상 원가${a.dataClass === "DEMO" ? " (데모 가상 기록)" : ""}${a.excluded ? ` · 원판·잔재 원가 기록이 부족한 ${a.excluded}건 제외` : ""}`} testid="cost-accuracy">
      {a.n === 0 ? (
        <Empty title="아직 비교할 정산이 없습니다." sub="주문이 전량 인수되면 예상 원가와 실제 원가를 자동으로 비교합니다." />
      ) : (
        <div className="grid gap-6 @3xl/main:grid-cols-[1.15fr_1fr]">
          <div>
            <h3 className="mb-2 text-[0.84rem] font-bold text-ink-2">항목별 차이 (주문 1건 평균)</h3>
            <div className="mb-1.5 flex justify-between text-[0.7rem] text-ink-3" aria-hidden>
              <span>← 예상보다 덜 듦</span>
              <span>예상보다 더 듦 →</span>
            </div>
            <ul className="space-y-2.5" data-testid="cost-parts">
              {a.parts.map((p) => {
                const w = (Math.abs(p.perOrder) / max) * 50;
                return (
                  <li key={p.key} className="hov-row -mx-2 rounded-lg px-2 py-1" title={`${p.label}: 주문 1건 평균 ${signed(p.perOrder, won)} · 예상 총원가의 ${signed(p.share, (x) => pct(x))}`}>
                    <div className="mb-1 flex items-baseline justify-between gap-2 text-[0.8rem]">
                      <span className="truncate font-semibold text-ink-2">{p.label}</span>
                      <span className="num shrink-0 font-bold">
                        {p.perOrder === 0 ? "차이 없음" : signed(p.perOrder, won)}
                        <span className="ml-1 font-normal text-ink-3">{signed(p.share, (x) => pct(x))}</span>
                      </span>
                    </div>
                    <div className="relative h-2 rounded-full bg-[#edf0f3]" aria-hidden>
                      <span className="absolute inset-y-[-3px] left-1/2 w-px bg-line-strong" />
                      {p.perOrder !== 0 && <span className={cx("absolute inset-y-0", p.perOrder > 0 ? "left-1/2 rounded-r-full bg-warn" : "right-1/2 rounded-l-full bg-[#315b9d]")} style={{ width: `${Math.max(0.8, w)}%` }} />}
                    </div>
                  </li>
                );
              })}
            </ul>
            <p className="mt-2 text-[0.72rem] text-ink-3">오른쪽 % 는 예상 총원가 대비 비중입니다. 실제 가공·강화 단가는 실측이 아니라 지금 원가 설정 단가 × 실제 수량으로 계산합니다.</p>
          </div>
          <div>
            <h3 className="mb-2 text-[0.84rem] font-bold text-ink-2">원가 설정 버전별 정확도</h3>
            <Effect e={a.effect} />
            <ul className="mt-2 divide-y divide-line rounded-xl border border-line" data-testid="cost-versions-accuracy">
              {a.versions.map((v) => (
                <li key={v.version} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[0.82rem]">
                  <span className="min-w-0">
                    <b>v{v.version}</b> <span className="text-ink-3">{v.source === "CALIBRATION" ? "정산 보정" : ""} 정산 {v.n}건</span>
                  </span>
                  <span className="num shrink-0 text-right">
                    <b>빗나간 크기 {pct(v.abs)}</b>
                    <span className="block text-[0.72rem] text-ink-3">치우침 {signed(v.bias, (x) => pct(x))}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[0.72rem] text-ink-3">빗나간 크기 = 주문마다 |실제 − 예상| ÷ 예상의 평균 (작을수록 정확) · 치우침 = 같은 계산에 부호를 남긴 평균 (+면 견적이 원가를 낮게 잡음)</p>
          </div>
        </div>
      )}
    </Section>
  );
}

function Effect({ e }: { e: CalibrationEffect }) {
  if (e.state === "NONE") return <p className="text-[0.82rem] text-ink-3">아직 적용한 보정이 없습니다. 보정을 적용하면 그 전후 견적의 정확도를 여기서 비교합니다.</p>;
  if (e.state === "MIXED") return <Notice tone="info" title={`v${e.version}에서 원가 값도 함께 바뀌어 보정 효과로 볼 수 없습니다`}>빗나간 크기 v{e.before.version} {pct(e.before.abs)} → v{e.after.version} {pct(e.after.abs)}. 다음 보정부터 원가표를 그대로 두면 보정만의 효과를 볼 수 있습니다.</Notice>;
  if (e.state === "WAITING") return <Notice tone="info" title={`v${e.version} 보정 적용 — 결과 대기`}>이 버전으로 견적해 정산까지 끝난 주문이 아직 없습니다.</Notice>;
  const change = `빗나간 크기 v${e.before.version} ${pct(e.before.abs)} (${e.before.n}건) → v${e.after.version} ${pct(e.after.abs)} (${e.after.n}건)`;
  if (e.state === "DEMO") return <Notice tone="warn" title="보정 전후 — 데모 기록이라 효과로 쓸 수 없음">{change}</Notice>;
  if (e.state === "SHORT") return <Notice tone="info" title={`보정 전후 — 표본 부족 (각 ${e.minN}건 이상 필요)`}>{change} · 아직 나아졌다고 말할 수 없습니다.</Notice>;
  return (
    <Notice tone={e.state === "BETTER" ? "ok" : e.state === "WORSE" ? "bad" : "info"} title={e.state === "BETTER" ? "보정 후 견적이 더 정확해졌습니다" : e.state === "WORSE" ? "보정 후 견적이 더 빗나갔습니다 — 보정값을 다시 확인하세요" : "보정 전후 차이가 거의 없습니다"}>
      {change} · 단순 전후 비교이며 다른 조건 변화는 가려내지 않았습니다.
    </Notice>
  );
}

function Versions({ rows }: { rows: { no: number; active: boolean; tag: string; note: string; at: string }[] }) {
  return (
    <ul className="divide-y divide-line text-[0.82rem]">
      {rows.map((r) => (
        <li key={r.no} className="flex items-start justify-between gap-2 py-2">
          <span className="min-w-0">
            <b>v{r.no}</b> <Badge>{r.tag}</Badge> {r.active && <Badge tone="ok">사용 중</Badge>}
            <span className="block truncate text-[0.74rem] text-ink-3">{r.note || "—"}</span>
          </span>
          <span className="num shrink-0 text-[0.72rem] text-ink-3">{dt(r.at, false)}</span>
        </li>
      ))}
    </ul>
  );
}
