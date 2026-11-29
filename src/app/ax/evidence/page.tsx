"use client";
/**
 * 실증·성과 — 실증 준비 상태 · Money KPI 계약(정의·표본·제외) · Baseline · 12주 실증 계획 · Proof Event
 * 원칙: Baseline 없으면 개선율 없음 · 실측/업무 재현시험/시뮬레이션/목표값을 섞지 않음 · 데모·연습 기록은 실증 표본 아님
 */
import { useState } from "react";
import { CheckCircle2, Circle, Download, RefreshCw } from "lucide-react";
import { KPI_CONTRACTS, type KpiValue } from "@/lib/engine/kpi";
import { EVIDENCE_LABEL, type EvidenceClass } from "@/lib/shared/roles";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { PROOF_STATUS } from "@/lib/client/labels";
import { day, dt } from "@/lib/client/format";
import { downloadCsv } from "@/lib/client/csv";
import { KpiCard, Q, SB, Section } from "@/components/common";
import { CmdButton } from "@/components/actions";
import { CmdForm } from "@/components/forms/CmdForm";
import { Badge, Button, Card, Empty, Notice, PageHead, Select, cx, type Tone } from "@/components/ui/ui";

interface Proof {
  id: string;
  event_type: string;
  case_no: string | null;
  trigger: string;
  decision: string;
  decision_method: string;
  why: string;
  human_approval: string;
  action: string;
  result: string | null;
  kpi: Record<string, unknown>;
  data_source: string;
  evidence_class: EvidenceClass;
  status: string;
  created_at: string;
  result_confirmed_at: string | null;
}
interface ED {
  sampleClass: string;
  proofs: Proof[];
  byClass: { evidence_class: string; status: string; n: number }[];
  byType: { event_type: string; n: number }[];
  baselines: { kpi_key: string; period_from: string; period_to: string; value: number; sample_n: number; method: string; source: string; data_class: string; created_at: string }[];
  readiness: { key: string; label: string; ok: boolean; note: string }[];
  kpis: KpiValue[];
  plan: { week: string; title: string; items: string[]; done: boolean }[];
}

const TYPE_LABEL: Record<string, string> = { QUOTE_DECISION: "견적 판단", NESTING_PLAN: "원판 배치 계획", QUALITY_REWORK: "품질·재작업", COST_VARIANCE: "원가 정산", RUSH_REPLAN: "긴급 재계획" };
const CLASS_TONE: Record<string, Tone> = { LIVE_VERIFIED: "ok", LIVE: "info", DEMO: "warn", TEST: "neutral", PRACTICE: "neutral", MIGRATED: "neutral", SIMULATION: "theme", REPLAY_TEST: "theme", CANCELLED: "neutral", UNKNOWN: "neutral" };

export default function EvidencePage() {
  const [cls, setCls] = useState("");
  const [type, setType] = useState("");
  const q = useQuery<ED>("evidence.overview", { cls: cls || undefined, type: type || undefined });
  const { me } = useSession();
  return (
    <div>
      <PageHead
        title="실증·성과"
        sub="업무 이벤트에서 자동으로 만든 증거(Proof Event)와 KPI입니다. 실측·업무 재현시험·시뮬레이션·목표값을 서로 섞지 않고 구분해 표시합니다."
        right={
          <CmdButton name="evidence.sync" args={{}} icon={<RefreshCw size={16} />} done="업무 이벤트를 증거로 반영했습니다.">
            지금 반영
          </CmdButton>
        }
      />
      <Q q={q} rows={8}>
        {(d) => (
          <div className="space-y-5">
            {d.sampleClass === "DEMO" ? (
              <Notice tone="warn" title="데모 배포 — 실증 성과로 쓸 수 없음">이 화면의 모든 증거·KPI는 가상 데이터로 만든 DEMO 분류입니다. 정부과제·투자 자료에 실적으로 쓰면 안 됩니다. 운영(LIVE) 배포에서 실제 업무가 기록되어야 실증 표본이 됩니다.</Notice>
            ) : (
              <Notice tone="info" title="운영 배포">LIVE 기록만 실증 표본입니다. 연습 모드 기록·테스트 기록은 제외되고 제외 건수를 함께 표시합니다.</Notice>
            )}
            <Section title="실증 준비 상태" sub="모두 충족되어야 개선 효과를 주장할 수 있습니다" tour="evidence-readiness" testid="evidence-readiness">
              <ul className="grid gap-2 @3xl/main:grid-cols-2">
                {d.readiness.map((r) => (
                  <li key={r.key} className={cx("flex items-start gap-2.5 rounded-xl border px-3 py-2.5", r.ok ? "border-ok/25 bg-ok-soft/40" : "border-line")}>
                    {r.ok ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-ok" aria-hidden /> : <Circle size={18} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />}
                    <span className="min-w-0">
                      <span className="block text-[0.86rem] font-semibold">{r.label}</span>
                      <span className="block text-[0.74rem] text-ink-3">{r.note}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </Section>

            <div className="grid gap-3 @2xl/main:grid-cols-2 @5xl/main:grid-cols-4">
              {d.kpis.map((k) => (
                <KpiCard key={k.key} k={k} />
              ))}
            </div>

            <Section title="KPI 계약" sub="대시보드·리포트·AX 코치가 같은 정의를 씁니다">
              <div className="-mx-5 overflow-x-auto border-t border-line">
                <table className="tbl min-w-[960px]">
                  <thead>
                    <tr>
                      <th>KPI</th>
                      <th>계산식</th>
                      <th>분자 · 분모</th>
                      <th>원천 데이터</th>
                      <th>기간 · 비교</th>
                      <th className="text-right">최소 표본</th>
                      <th>담당 · 결측 처리</th>
                    </tr>
                  </thead>
                  <tbody>
                    {KPI_CONTRACTS.map((c) => (
                      <tr key={c.key} className="align-top">
                        <td className="min-w-[150px]">
                          <b>{c.name}</b>
                          <span className="block text-[0.72rem] text-ink-3">
                            {c.area} · {c.unit} · {c.better === "lower" ? "낮을수록 좋음" : "높을수록 좋음"}
                          </span>
                        </td>
                        <td className="text-[0.78rem]">{c.formula}</td>
                        <td className="text-[0.76rem] text-ink-2">
                          {c.numerator}
                          <br />÷ {c.denominator}
                        </td>
                        <td className="text-[0.74rem] text-ink-3">{c.source}</td>
                        <td className="text-[0.76rem]">
                          {c.period}
                          <br />
                          <span className="text-ink-3">{c.comparison}</span>
                        </td>
                        <td className="num text-right">{c.minSample}</td>
                        <td className="text-[0.76rem]">
                          {c.owner}
                          <br />
                          <span className="text-ink-3">{c.missing}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Section>

            <div className="grid gap-5 @4xl/main:grid-cols-2">
              <Section
                title="Baseline (도입 전 기준값)"
                sub="현장 기록으로 측정한 값만 입력 — 측정 방법·출처·기간·표본을 함께 남깁니다"
                right={
                  me?.role === "ceo" && (
                    <CmdForm
                      name="kpi.baseline"
                      title="Baseline 기록"
                      button="Baseline 기록"
                      done="Baseline을 기록했습니다."
                      intro="도입 전(또는 비교 기간) 실제 기록으로 계산한 값만 넣으세요. 추정·목표값은 Baseline이 아닙니다."
                      fields={[
                        { k: "kpiKey", label: "KPI", type: "select", options: KPI_CONTRACTS.map((c) => [c.key, c.name]) },
                        { k: "periodFrom", label: "측정 시작일", type: "date" },
                        { k: "periodTo", label: "측정 종료일", type: "date", today: true },
                        { k: "value", label: "값", type: "number" },
                        { k: "sampleN", label: "표본 수", type: "number" },
                        { k: "method", label: "측정 방법", type: "textarea" },
                        { k: "source", label: "출처 (장부·파일 이름 등)", type: "text" },
                      ]}
                    />
                  )
                }
              >
                {d.baselines.length === 0 ? (
                  <p className="text-[0.84rem] text-ink-3">기록된 Baseline이 없습니다 → 개선율을 표시하지 않습니다.</p>
                ) : (
                  <ul className="space-y-2">
                    {d.baselines.map((b, i) => (
                      <li key={i} className="rounded-xl border border-line p-3 text-[0.82rem]">
                        <div className="flex items-center justify-between gap-2">
                          <b>{KPI_CONTRACTS.find((c) => c.key === b.kpi_key)?.name ?? b.kpi_key}</b>
                          <Badge tone={b.data_class === "DEMO" ? "warn" : "ok"}>{b.data_class === "DEMO" ? "데모 기준값" : b.data_class}</Badge>
                        </div>
                        <p className="num mt-0.5">
                          {b.value} · 표본 {b.sample_n} · {day(b.period_from)} ~ {day(b.period_to)}
                        </p>
                        <p className="text-[0.74rem] text-ink-3">
                          {b.method} · 출처 {b.source}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Section title="12주 실증 계획" sub="준비 상태에 따라 자동으로 완료 표시">
                <ol className="space-y-2">
                  {d.plan.map((p) => (
                    <li key={p.week} className={cx("rounded-xl border p-3", p.done ? "border-ok/25 bg-ok-soft/40" : "border-line")}>
                      <p className="text-[0.86rem] font-bold">
                        {p.week} · {p.title} {p.done && <Badge tone="ok">충족</Badge>}
                      </p>
                      <ul className="mt-1 list-disc pl-5 text-[0.78rem] text-ink-2">
                        {p.items.map((x) => (
                          <li key={x}>{x}</li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ol>
              </Section>
            </div>

            <Section
              title={`Proof Event ${d.proofs.length}건`}
              sub="Trigger → Decision → Why → Human Approval → Action → Result · 사건번호로 원 기록 추적"
              tour="evidence-proofs"
              testid="proof-list"
              right={
                <>
                  <Select value={type} onChange={(e) => setType(e.target.value)} className="h-9 w-36" aria-label="유형">
                    <option value="">전체 유형</option>
                    {Object.entries(TYPE_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                  <Select value={cls} onChange={(e) => setCls(e.target.value)} className="h-9 w-36" aria-label="분류">
                    <option value="">전체 분류</option>
                    {Object.entries(EVIDENCE_LABEL).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Download size={15} />}
                    onClick={() =>
                      downloadCsv(`proof-events-${new Date().toISOString().slice(0, 10)}`, d.proofs as unknown as Record<string, unknown>[], [
                        ["id", "ID"],
                        ["event_type", "유형"],
                        ["case_no", "사건번호"],
                        ["evidence_class", "증거 분류"],
                        ["status", "상태"],
                        ["trigger", "Trigger"],
                        ["decision", "Decision"],
                        ["decision_method", "판단 방식"],
                        ["why", "Why"],
                        ["human_approval", "Human Approval"],
                        ["action", "Action"],
                        ["result", "Result"],
                        ["kpi", "KPI"],
                        ["data_source", "데이터 원천"],
                        ["created_at", "기록 시각"],
                        ["result_confirmed_at", "결과 확인 시각"],
                      ])
                    }
                    data-testid="proof-export"
                  >
                    CSV
                  </Button>
                </>
              }
            >
              {d.proofs.length === 0 ? (
                <Empty title="증거가 없습니다." />
              ) : (
                <ul className="space-y-3">
                  {d.proofs.slice(0, 60).map((p) => (
                    <li key={p.id}>
                      <Card className="p-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="dark">{TYPE_LABEL[p.event_type] ?? p.event_type}</Badge>
                          {p.case_no && <span className="num text-[0.78rem] font-bold text-ink-2">{p.case_no}</span>}
                          <Badge tone={CLASS_TONE[p.evidence_class]}>{EVIDENCE_LABEL[p.evidence_class] ?? p.evidence_class}</Badge>
                          <SB map={PROOF_STATUS} v={p.status === "RESULT_CONFIRMED" ? "RESULT" : p.status} />
                          <span className="ml-auto text-[0.72rem] text-ink-3">{dt(p.created_at)}</span>
                        </div>
                        <dl className="mt-2 grid gap-x-4 gap-y-1 text-[0.8rem] @3xl/main:grid-cols-[110px_1fr]">
                          <dt className="font-semibold text-ink-3">Trigger</dt>
                          <dd>{p.trigger}</dd>
                          <dt className="font-semibold text-ink-3">Decision</dt>
                          <dd>
                            {p.decision} <span className="text-[0.72rem] text-ink-3">({p.decision_method})</span>
                          </dd>
                          {p.why && (
                            <>
                              <dt className="font-semibold text-ink-3">Why</dt>
                              <dd className="text-ink-2">{p.why}</dd>
                            </>
                          )}
                          <dt className="font-semibold text-ink-3">Approval · Action</dt>
                          <dd>
                            {p.human_approval} · {p.action}
                          </dd>
                          <dt className="font-semibold text-ink-3">Result</dt>
                          <dd className={p.result ? "font-semibold" : "text-ink-3"}>{p.result || "결과 기록 대기"}</dd>
                        </dl>
                        <p className="mt-1.5 text-[0.7rem] text-ink-3">데이터 원천: {p.data_source}</p>
                      </Card>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        )}
      </Q>
    </div>
  );
}
