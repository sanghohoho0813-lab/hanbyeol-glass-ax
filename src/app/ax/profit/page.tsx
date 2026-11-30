"use client";
/** 원가·수익성 — 주문별 예상 vs 실제 원가 정산 · 업종별 마진 · 원가 보정 제안(대표 승인) · 설정 버전 이력 */
import Link from "next/link";
import { useMemo } from "react";
import { RefreshCw } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { ORDER_STATUS_LABEL, ORDER_TONE } from "@/lib/client/labels";
import { dt, man, pct, won } from "@/lib/client/format";
import { CaseNo, HBars, Q, Section } from "@/components/common";
import { CmdButton, ReasonButton } from "@/components/actions";
import { Badge, Empty, Notice, PageHead, Stat, cx } from "@/components/ui/ui";

interface PD {
  orders: { id: string; case_no: string; status: string; supply_amount: number; confirmed_at: string; data_class: string; customer_name: string; segment: string; est_cost: number; est_margin_rate: number; verdict: string; basis: string; actual_cost: number | null; est_detail: Record<string, number> | null; actual_detail: (Record<string, number> & { missing?: string[] }) | null; variance: Record<string, number> | null }[];
  proposals: { id: string; factor: string; sample_n: number; ratio_mean: number; ratio_sd: number; current_value: number; proposed_value: number; status: string; applied_version: number | null; created_at: string; decided_at: string | null }[];
  costVersions: { version_no: number; source: string; active: boolean; note: string; created_at: string }[];
  configVersions: { version_no: number; status: string; active: boolean; note: string; created_at: string }[];
}

const SEG: Record<string, string> = { WINDOW: "창호업체", CONSTRUCTION: "건설사", INTERIOR: "인테리어", INSTALLER: "유리 시공", DISTRIBUTOR: "유통", ETC: "기타" };
const FACTOR: Record<string, string> = { materialContingencyRate: "원판 예비율 (재료 예상 대비 실제)", breakageRate: "파손 예비율" };

export default function ProfitPage() {
  const q = useQuery<PD>("profit.overview", {});
  const { me } = useSession();
  return (
    <div>
      <PageHead title="원가·수익성" sub="견적 때 예상한 원가와 실제 사용한 원판·공정·재작업·운송비를 주문별로 비교합니다. 차이가 쌓이면 원가 설정 보정을 제안하고, 대표가 승인해야 적용됩니다." />
      <Q q={q} rows={8}>
        {(d) => <Body d={d} isCeo={me?.role === "ceo"} />}
      </Q>
    </div>
  );
}

function Body({ d, isCeo }: { d: PD; isCeo: boolean }) {
  const closed = d.orders.filter((o) => o.actual_cost !== null);
  const s = useMemo(() => {
    const rev = closed.reduce((t, o) => t + o.supply_amount, 0);
    const est = closed.reduce((t, o) => t + o.est_cost, 0);
    const act = closed.reduce((t, o) => t + (o.actual_cost ?? 0), 0);
    const ratios = closed.map((o) => (o.actual_cost ?? 0) / Math.max(1, o.est_cost));
    return { rev, est, act, estMargin: rev ? (rev - est) / rev : null, actMargin: rev ? (rev - act) / rev : null, mean: ratios.length ? ratios.reduce((a, b) => a + b, 0) / ratios.length - 1 : null };
  }, [closed]);
  const bySeg = useMemo(() => {
    const m = new Map<string, { rev: number; cost: number }>();
    for (const o of d.orders) {
      const g = m.get(o.segment) ?? { rev: 0, cost: 0 };
      g.rev += o.supply_amount;
      g.cost += o.actual_cost ?? o.est_cost;
      m.set(o.segment, g);
    }
    return [...m.entries()].map(([k, g]) => ({ label: SEG[k] ?? k, value: Math.round((g.rev ? (g.rev - g.cost) / g.rev : 0) * 1000) / 10, sub: man(g.rev) }));
  }, [d.orders]);
  const cls = d.orders[0]?.data_class;
  return (
    <div className="space-y-5">
      {cls === "DEMO" && <Notice tone="warn" title="데모 데이터">아래 원가·마진은 가상 시나리오 결과입니다. 실제 한별강화의 원가가 아닙니다.</Notice>}
      <div className="grid grid-cols-2 gap-3 @4xl/main:grid-cols-4">
        <Stat label="원가 정산 완료 주문" value={closed.length} sub={`진행 중 ${d.orders.length - closed.length}건`} />
        <Stat label="정산 주문 매출" value={man(s.rev)} />
        <Stat label="예상 마진 → 실제 마진" value={`${pct(s.estMargin)} → ${pct(s.actMargin)}`} tone={s.actMargin !== null && s.estMargin !== null && s.actMargin < s.estMargin ? "warn" : undefined} />
        <Stat label="실제−예상 원가 차이율 (평균)" value={s.mean === null ? "—" : `${s.mean > 0 ? "+" : ""}${pct(s.mean)}`} tone={s.mean !== null && s.mean > 0.05 ? "bad" : undefined} sub="+면 견적이 원가를 낮게 잡음" />
      </div>
      <Section primary title="주문별 원가 정산" sub="실제 = 소비된 원판 LOT 단가 · 실제 실적 수량 · 완료된 강화로 · 재작업 비용 · 기록된 운송비" tour="profit-closeout" testid="closeout-table">
        {d.orders.length === 0 ? (
          <Empty title="주문이 없습니다." />
        ) : (
          <div className="-mx-5 overflow-x-auto border-t border-line">
            <table className="tbl min-w-[860px]">
              <thead>
                <tr>
                  <th>사건</th>
                  <th>거래처</th>
                  <th>상태</th>
                  <th className="text-right">공급가</th>
                  <th className="text-right">예상 원가</th>
                  <th className="text-right">실제 원가</th>
                  <th className="text-right">차이</th>
                  <th className="text-right">예상 → 실제 마진</th>
                  <th>기록 부족</th>
                </tr>
              </thead>
              <tbody>
                {d.orders.map((o) => {
                  const diff = o.actual_cost === null ? null : o.actual_cost - o.est_cost;
                  const am = o.actual_cost === null ? null : (o.supply_amount - o.actual_cost) / o.supply_amount;
                  return (
                    <tr key={o.id} className="hov-row">
                      <td>
                        <CaseNo v={o.case_no} href={`/ax/orders/${o.id}`} />
                      </td>
                      <td className="max-w-[180px] truncate font-semibold">{o.customer_name}</td>
                      <td>
                        <Badge tone={ORDER_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status as keyof typeof ORDER_STATUS_LABEL]}</Badge>
                      </td>
                      <td className="num text-right">{won(o.supply_amount)}</td>
                      <td className="num text-right">
                        {won(o.est_cost)}
                        {o.basis === "MERGED" && <span className="block text-[0.66rem] text-ink-3">통합 생산 기준</span>}
                      </td>
                      <td className="num text-right">{o.actual_cost === null ? <span className="text-ink-3">진행 중</span> : won(o.actual_cost)}</td>
                      <td className={cx("num text-right font-semibold", diff !== null && diff > 0 ? "text-bad" : diff !== null && diff < 0 ? "text-ok" : "")}>{diff === null ? "—" : `${diff > 0 ? "+" : ""}${pct(diff / o.est_cost)}`}</td>
                      <td className="num text-right">
                        {pct(o.est_margin_rate)} → <b className={cx(am !== null && am < 0.08 && "text-bad")}>{pct(am)}</b>
                      </td>
                      <td className="text-[0.74rem] text-warn">{o.actual_detail?.missing?.length ? `${o.actual_detail.missing.length}건` : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <div className="grid gap-5 @4xl/main:grid-cols-2">
        <Section title="업종별 마진" sub="정산 완료는 실제 원가, 진행 중은 예상 원가 기준">
          <HBars items={bySeg} unit="%" />
        </Section>
        <Section
          title="원가 설정 보정 제안"
          sub="정산 표본 5건 이상일 때, 실제 ÷ 예상 비율의 평균으로 계수를 제안 — 대표가 승인하면 새 원가 설정 버전이 만들어짐"
          right={
            <CmdButton name="calibration.propose" args={{}} size="sm" icon={<RefreshCw size={14} />} done="보정 제안을 다시 계산했습니다.">
              다시 계산
            </CmdButton>
          }
        >
          {d.proposals.length === 0 ? (
            <p className="text-[0.84rem] text-ink-3">제안이 없습니다 (정산 표본 부족 또는 차이가 작음).</p>
          ) : (
            <ul className="space-y-2">
              {d.proposals.slice(0, 6).map((p) => (
                <li key={p.id} className="rounded-xl border border-line p-3 text-[0.82rem]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{FACTOR[p.factor] ?? p.factor}</span>
                    <Badge tone={p.status === "APPLIED" ? "ok" : p.status === "DISMISSED" ? "neutral" : "warn"}>{p.status === "APPLIED" ? `적용 (v${p.applied_version})` : p.status === "DISMISSED" ? "보류·대체" : "승인 대기"}</Badge>
                  </div>
                  <p className="num mt-1">
                    {p.current_value} → <b>{p.proposed_value}</b> · 표본 {p.sample_n}건 · 평균 비율 {p.ratio_mean.toFixed(3)} (표준편차 {p.ratio_sd.toFixed(3)})
                  </p>
                  <p className="text-[0.72rem] text-ink-3">{dt(p.created_at)}</p>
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
      </div>
      <div className="grid gap-5 @4xl/main:grid-cols-2">
        <Section title="원가 설정 버전" right={<Link href="/ax/settings?tab=cost" className="text-[0.8rem] font-semibold text-tink hover:underline">설정</Link>}>
          <Versions rows={d.costVersions.map((v) => ({ no: v.version_no, active: v.active, tag: v.source === "DEMO_DEFAULT" ? "데모 기본값" : v.source === "CALIBRATION" ? "보정" : v.source, note: v.note, at: v.created_at }))} />
        </Section>
        <Section title="제조조건 버전" right={<Link href="/ax/settings?tab=factory" className="text-[0.8rem] font-semibold text-tink hover:underline">설정</Link>}>
          <Versions rows={d.configVersions.map((v) => ({ no: v.version_no, active: v.active, tag: v.status === "CONFIRMED" ? "공장 확인" : "가설", note: v.note, at: v.created_at }))} />
        </Section>
      </div>
    </div>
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
