"use client";
/**
 * 실증·성과 (v5.0 §7) — 세 부분으로 나눈다
 *   요약: 핵심 변화 최대 3개(숫자의 성격 표시) · 다음 행동 최대 3개 · 추천 추적(노출→채택→실행→결과)
 *   측정 근거: KPI 값·계약(정의·표본·제외) · Proof Event(대상·명령·연결 ID·결과 판정) · CSV
 *   설정·기준값: 실증 준비 상태 · Baseline · 파일럿 조건 · 12주 계획(W1~2 / W3~4 / W5~8 / W9~12)
 * 원칙: Baseline 없으면 개선율 없음 · 실측/업무 재현시험/시뮬레이션/목표값을 섞지 않음 · 데모·연습 기록은 실증 표본 아님
 */
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowRight, CheckCircle2, Circle, Download, RefreshCw } from "lucide-react";
import { KPI_CONTRACTS, type KpiValue } from "@/lib/engine/kpi";
import { NATURE_LABEL, type PilotSettings, type PlanPhase, type SummaryChange, type ValueNature } from "@/lib/engine/pilot";
import { EVIDENCE_LABEL, type EvidenceClass } from "@/lib/shared/roles";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { plainVerdict, PROOF_STATUS } from "@/lib/client/labels";
import { day, dt } from "@/lib/client/format";
import { downloadCsv, fetchAllRows } from "@/lib/client/csv";
import { MoreRow, PAGE } from "@/components/lists";
import { useToast } from "@/components/ui/overlay";
import { KpiCard, Q, SB, Section } from "@/components/common";
import { CmdButton } from "@/components/actions";
import { CmdForm } from "@/components/forms/CmdForm";
import { Badge, Button, Card, Empty, LinkButton, Notice, PageHead, Select, Tabs, cx, type Tone } from "@/components/ui/ui";
import { Disclose } from "@/components/view";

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
  outcome: string;
  entity_type: string | null;
  entity_id: string | null;
  command_id: string | null;
  correlation_id: string | null;
  source_event_seq: number | null;
  result_event_seq: number | null;
  created_at: string;
  result_confirmed_at: string | null;
}
interface Funnel {
  from: string;
  to: string;
  windowDays: number;
  shown: number;
  adopted: number;
  executed: number;
  result: { success: number; failure: number; pending: number; noResult: number; notApplicable: number };
  d7: { eligible: number; known: number; success: number };
  d14: { eligible: number; known: number; success: number };
  notDone: { reason: string; n: number }[];
}
interface ED {
  sampleClass: string;
  proofs: Proof[];
  /** 조건에 맞는 전체 건수 (목록은 최근 것부터 나눠서) */
  proofTotal: number;
  byClass: { evidence_class: string; status: string; n: number }[];
  byType: { event_type: string; n: number }[];
  baselines: { kpi_key: string; scope?: string; period_from: string; period_to: string; value: number; sample_n: number; method: string; source: string; data_class: string; created_at: string }[];
  readiness: { key: string; label: string; ok: boolean; note: string }[];
  kpis: KpiValue[];
  pilot: PilotSettings;
  plan: { week: number | null; phases: PlanPhase[] };
  ai: { days: number; actions: { id: string; label: string; surface: "AX" | "PORTAL"; runs: number; users: number; ok: number; next: number; draft: number; lastAt: string | null }[] };
  summary: { changes: SummaryChange[]; actions: { key: string; title: string; route: string; note: string }[]; funnel: Funnel };
}

type TabId = "summary" | "basis" | "setup";
const TAB_IDS: TabId[] = ["summary", "basis", "setup"];

const TYPE_LABEL: Record<string, string> = { QUOTE_DECISION: "견적 판단", NESTING_PLAN: "원판 배치 계획", QUALITY_REWORK: "품질·재작업", COST_VARIANCE: "원가 정산", RUSH_REPLAN: "긴급 재계획" };
const CLASS_TONE: Record<string, Tone> = { LIVE_VERIFIED: "ok", LIVE: "info", DEMO: "warn", TEST: "neutral", PRACTICE: "neutral", MIGRATED: "neutral", SIMULATION: "theme", REPLAY_TEST: "theme", CANCELLED: "neutral", UNKNOWN: "neutral" };
const OUTCOME: Record<string, [string, Tone]> = { PENDING: ["결과 대기", "neutral"], SUCCESS: ["성공", "ok"], PARTIAL: ["부분 (계획과 차이)", "warn"], FAILURE: ["실패", "bad"], RECORDED: ["사실 기록", "info"], CANCELLED: ["취소", "neutral"] };
const NATURE_TONE: Record<ValueNature, Tone> = { ACTUAL: "ok", EARLY: "info", DEMO: "warn", NONE: "neutral" };
const PHASE_STATE: Record<PlanPhase["state"], [string, Tone]> = { DONE: ["종료 조건 충족", "ok"], CURRENT: ["진행 중", "info"], BEHIND: ["기간 지남 · 조건 미충족", "bad"], UPCOMING: ["예정", "neutral"] };

export default function EvidencePage() {
  return (
    <Suspense>
      <Evidence />
    </Suspense>
  );
}

function Evidence() {
  const sp = useSearchParams();
  const urlTab = sp.get("tab") as TabId | null;
  const [tab, setTab] = useState<TabId>(urlTab && TAB_IDS.includes(urlTab) ? urlTab : "summary");
  // 투어·다음 행동 링크가 ?tab= 으로 들어오면 같은 화면에서도 탭을 바꾼다
  useEffect(() => {
    if (urlTab && TAB_IDS.includes(urlTab)) setTab(urlTab);
  }, [urlTab]);
  const [cls, setCls] = useState("");
  const [type, setType] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [exporting, setExporting] = useState(false);
  const toast = useToast();
  const q = useQuery<ED>("evidence.overview", { cls: cls || undefined, type: type || undefined, limit }, { keep: true });
  const { me } = useSession();
  return (
    <div>
      <PageHead
        title="실증·성과"
        sub="업무 기록에서 자동으로 만든 증거와 KPI입니다. 실측·재현시험·시뮬레이션·목표값을 섞지 않습니다."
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
            <Tabs
              value={tab}
              onChange={setTab}
              items={[
                { id: "summary", label: "요약" },
                { id: "basis", label: "측정 근거" },
                { id: "setup", label: "설정·기준값", count: d.readiness.filter((r) => !r.ok).length },
              ]}
            />
            {tab === "summary" && <SummaryTab d={d} onTab={setTab} />}
            {tab === "setup" && (
              <>
            <Section primary title="실증 준비 상태" sub="모두 충족되어야 개선 효과를 주장할 수 있습니다" tour="evidence-readiness" testid="evidence-readiness">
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
            <PilotSection pilot={d.pilot} isCeo={me?.role === "ceo"} />
              </>
            )}
            {tab === "basis" && (
              <>
            <div className="grid gap-3 @2xl/main:grid-cols-2 @5xl/main:grid-cols-4">
              {d.kpis.map((k) => (
                <KpiCard key={k.key} k={k} />
              ))}
            </div>

            <Section title="KPI 계약" sub="대시보드·리포트·AX 코치가 같은 정의를 씁니다">
              <div className="-mx-5 overflow-x-auto border-t border-line">
                <table className="tbl tbl-cards min-w-[960px]">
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
                        <td className="min-w-[150px]" data-c="sub">
                          <b>{c.name}</b>
                          <span className="block text-[0.72rem] text-ink-3">
                            {c.area} · {c.unit} · {c.better === "lower" ? "낮을수록 좋음" : "높을수록 좋음"}
                          </span>
                        </td>
                        <td className="text-[0.78rem]" data-c="full" data-label="계산식">{c.formula}</td>
                        <td className="text-[0.76rem] text-ink-2" data-c="full" data-label="분자 · 분모">
                          {c.numerator}
                          <br />÷ {c.denominator}
                        </td>
                        <td className="text-[0.74rem] text-ink-3" data-c="full" data-label="원천 데이터">{c.source}</td>
                        <td className="text-[0.76rem]" data-label="기간 · 비교">
                          {c.period}
                          <br />
                          <span className="text-ink-3">{c.comparison}</span>
                        </td>
                        <td className="num text-right" data-label="최소 표본">{c.minSample}</td>
                        <td className="text-[0.76rem]" data-c="full" data-label="담당 · 결측 처리">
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

              </>
            )}
            {tab === "basis" && <AiUsage ai={d.ai} demo={d.sampleClass === "DEMO"} />}
            {tab === "setup" && (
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
                        { k: "scope", label: "비교 범위", type: "text", initial: "ALL", hint: "원판 사용원가는 재질 코드(예: CL8), 견적 처리시간은 접수 경로(PORTAL·PHONE …)별로 기록해야 개선율을 계산합니다. 나머지는 ALL" },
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
                          <b>
                            {KPI_CONTRACTS.find((c) => c.key === b.kpi_key)?.name ?? b.kpi_key}
                            {b.scope && b.scope !== "ALL" && <span className="font-normal text-ink-3"> · {b.scope}</span>}
                          </b>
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
              <PlanSection plan={d.plan} pilot={d.pilot} />
            </div>
            )}

            {tab === "basis" && (
            <Section
              title={`증거 기록 ${d.proofTotal.toLocaleString()}건`}
              sub="Proof Event — 계기 → 판단 → 이유 → 사람 승인 → 실행 → 결과를 사건번호로 추적합니다"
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
                    busy={exporting}
                    onClick={async () => {
                      setExporting(true);
                      try {
                        const all = (await fetchAllRows("proofs", { ...(cls ? { cls } : {}), ...(type ? { type } : {}) })) as unknown as Proof[];
                        downloadCsv(`${d.sampleClass === "DEMO" ? "DEMO-가상데이터-" : ""}proof-events-${new Date().toISOString().slice(0, 10)}`, all.map((x) => ({ ...x, comparison: (x.kpi as { comparisonClass?: string })?.comparisonClass === "SIMULATION" ? "계산값(시뮬레이션) — 실측 아님" : "", sample_note: d.sampleClass === "DEMO" ? "데모 가상 데이터 — 실증 성과 아님" : "" })) as unknown as Record<string, unknown>[], [
                        ["sample_note", "데이터 성격"],
                        ["id", "ID"],
                        ["event_type", "유형"],
                        ["case_no", "사건번호"],
                        ["evidence_class", "증거 분류"],
                        ["status", "상태"],
                        ["outcome", "결과 판정"],
                        ["entity_type", "대상 종류"],
                        ["entity_id", "대상 ID"],
                        ["correlation_id", "연결 ID"],
                        ["command_id", "요청 번호"],
                        ["source_event_seq", "업무 이벤트 번호"],
                        ["result_event_seq", "결과 이벤트 번호"],
                        ["trigger", "Trigger"],
                        ["decision", "Decision"],
                        ["decision_method", "판단 방식"],
                        ["why", "Why"],
                        ["human_approval", "Human Approval"],
                        ["action", "Action"],
                        ["result", "Result"],
                        ["kpi", "KPI"],
                        ["comparison", "비교 기준"],
                        ["data_source", "데이터 원천"],
                        ["created_at", "기록 시각"],
                        ["result_confirmed_at", "결과 확인 시각"],
                        ]);
                      } catch (e) {
                        toast("bad", (e as Error).message);
                      } finally {
                        setExporting(false);
                      }
                    }}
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
                <>
                <ul className="space-y-3">
                  {d.proofs.map((p) => (
                    <li key={p.id}>
                      <Card className="p-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="dark">{TYPE_LABEL[p.event_type] ?? p.event_type}</Badge>
                          {p.case_no && <span className="num text-[0.78rem] font-bold text-ink-2">{p.case_no}</span>}
                          <Badge tone={CLASS_TONE[p.evidence_class]}>{EVIDENCE_LABEL[p.evidence_class] ?? p.evidence_class}</Badge>
                          <SB map={PROOF_STATUS} v={p.status === "RESULT_CONFIRMED" ? "RESULT" : p.status} />
                          {p.outcome && OUTCOME[p.outcome] && <Badge tone={OUTCOME[p.outcome][1]}>{OUTCOME[p.outcome][0]}</Badge>}
                          {(p.kpi as { comparisonClass?: string })?.comparisonClass === "SIMULATION" && (
                            <Badge tone="theme" title="일반 방식과의 차이는 같은 조각으로 계산한 비교값입니다 (실측 절감액 아님)">
                              비교 기준: 계산값(시뮬레이션)
                            </Badge>
                          )}
                          <span className="ml-auto text-[0.72rem] text-ink-3">{dt(p.created_at)}</span>
                        </div>
                        <dl className="mt-2 grid gap-x-4 gap-y-1 text-[0.8rem] @3xl/main:grid-cols-[110px_1fr]">
                          <dt className="font-semibold text-ink-3">계기</dt>
                          <dd>{p.trigger}</dd>
                          <dt className="font-semibold text-ink-3">판단</dt>
                          <dd>
                            {plainVerdict(p.decision)} <span className="text-[0.72rem] text-ink-3">({p.decision_method})</span>
                          </dd>
                          {p.why && (
                            <>
                              <dt className="font-semibold text-ink-3">이유</dt>
                              <dd className="text-ink-2">{p.why}</dd>
                            </>
                          )}
                          <dt className="font-semibold text-ink-3">승인 · 실행</dt>
                          <dd>
                            {p.human_approval} · {p.action}
                          </dd>
                          <dt className="font-semibold text-ink-3">결과</dt>
                          <dd className={p.result ? "font-semibold" : "text-ink-3"}>{p.result || "결과 기록 대기"}</dd>
                        </dl>
                        <p className="mt-1.5 text-[0.7rem] text-ink-3">데이터 원천: {p.data_source}</p>
                        <p className="num mt-0.5 break-all text-[0.68rem] text-ink-3" data-testid="proof-trace">
                          추적 · 대상 {p.entity_type ?? "-"}:{p.entity_id ?? "-"} · 연결 ID {p.correlation_id ?? "-"} · 요청 번호 {p.command_id ?? "(이전 기록)"} · 업무 이벤트 #{p.source_event_seq ?? "-"}
                          {p.result_event_seq ? ` → 결과 #${p.result_event_seq}` : ""}
                        </p>
                      </Card>
                    </li>
                  ))}
                </ul>
                <MoreRow shown={d.proofs.length} total={d.proofTotal} onMore={() => setLimit((n) => Math.min(1000, n + 100))} busy={q.refreshing} className="-mx-5 mt-3" />
                </>
              )}
            </Section>
            )}
          </div>
        )}
      </Q>
    </div>
  );
}

/** AI 버튼 사용 — 실행한 횟수와 결과에서 사람이 고른 횟수만 (버튼이 보인 횟수·업무 성과가 아님) */
function AiUsage({ ai, demo }: { ai: ED["ai"]; demo: boolean }) {
  const used = ai.actions.some((a) => a.runs > 0);
  return (
    <Section title="AI 버튼 사용" sub={`최근 ${ai.days}일 · 실행한 횟수와, 결과를 보고 사람이 다음 행동이나 초안을 고른 횟수입니다${demo ? " (데모 기록)" : ""}`} testid="ai-usage">
      {!used && <p className="mb-3 text-[0.84rem] text-ink-3">아직 실행 기록이 없습니다. 각 화면의 보라색 AI 버튼을 누르면 여기에 쌓입니다.</p>}
      <ul className="grid gap-2.5 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
        {ai.actions.map((a) => {
          const picked = a.next + a.draft;
          return (
            <li key={a.id} className="rounded-xl border border-line p-3.5" data-testid={`ai-usage-${a.id}`} data-runs={a.runs} data-picked={picked}>
              <div className="flex items-start justify-between gap-2">
                <p className="text-[0.88rem] font-bold">{a.label}</p>
                <span className="shrink-0 text-[0.72rem] text-ink-3">{a.surface === "AX" ? "내부 AX" : "거래처 포털"}</span>
              </div>
              {a.runs ? (
                <>
                  <p className="num mt-1.5 text-[1.05rem] font-extrabold">
                    {picked} / {a.runs}회 <span className="text-[0.76rem] font-semibold text-ink-3">결과에서 선택</span>
                  </p>
                  <p className="num mt-0.5 text-[0.76rem] text-ink-3">
                    사용자 {a.users}명 · 분석할 데이터 없음 {a.runs - a.ok}회 · 화면 이동 {a.next} · 초안 {a.draft}
                    {a.lastAt ? ` · 마지막 ${day(a.lastAt)}` : ""}
                  </p>
                </>
              ) : (
                <p className="mt-1.5 text-[0.8rem] text-ink-3">실행 기록 없음</p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-[0.76rem] text-ink-3">버튼이 화면에 보인 횟수는 세지 않습니다. 선택은 화면 이동·초안 사용까지만 뜻하며, 업무가 끝났거나 효과가 있었다는 뜻이 아닙니다.</p>
    </Section>
  );
}

function fmtVal(c: SummaryChange) {
  if (c.value === null) return "—";
  return c.unit === "%" ? `${c.value}%` : c.unit === "시간" ? `${c.value}시간` : `${c.value.toLocaleString()}${c.unit === "원/㎡" ? "원/㎡" : c.unit}`;
}

/** 요약: 핵심 변화 최대 3 · 다음 행동 최대 3 · 추천 추적 */
function SummaryTab({ d, onTab }: { d: ED; onTab: (t: TabId) => void }) {
  const f = d.summary.funnel;
  const cur = d.plan.phases.find((p) => p.state === "CURRENT") ?? d.plan.phases.find((p) => p.state !== "DONE");
  return (
    <div className="space-y-5" data-testid="evidence-summary">
      <Section primary title="핵심 변화" sub="최대 3개 · 숫자마다 성격(실적·초기 측정·데모)을 표시합니다" tour="evidence-readiness" testid="summary-changes">
        <ul className="grid gap-3 @3xl/main:grid-cols-3">
          {d.summary.changes.map((c) => (
            <li key={c.key} className="flex flex-col rounded-xl border border-line p-3.5">
              <p className="text-[0.8rem] font-bold text-ink-2">{c.label}</p>
              <p className="num mt-1 text-[1.4rem] font-extrabold tracking-tight">{fmtVal(c)}</p>
              <Badge tone={NATURE_TONE[c.nature]} className="mt-1 self-start">
                {NATURE_LABEL[c.nature]}
              </Badge>
              <p className={cx("mt-2 text-[0.76rem]", c.delta !== null ? "font-bold text-ink" : "text-ink-3")}>{c.delta !== null ? `Baseline 대비 ${c.delta > 0 ? "+" : ""}${(c.delta * 100).toFixed(1)}%` : c.why}</p>
            </li>
          ))}
        </ul>
        {d.summary.changes.every((c) => c.delta === null) && <p className="mt-3 text-[0.8rem] text-ink-3">지금은 개선 효과를 말할 수 있는 지표가 없습니다. 실제 자료가 없을 때 값이 없는 것이 정상입니다.</p>}
      </Section>

      <Section primary title="다음 행동" sub="실증 준비에서 아직 안 된 일 · 계획 순서대로 최대 3개" testid="summary-actions">
        {d.summary.actions.length === 0 ? (
          <p className="text-[0.84rem] text-ink-3">준비 항목을 모두 충족했습니다. 12주 계획의 비교·평가 단계를 진행하세요.</p>
        ) : (
          <ol className="space-y-2">
            {d.summary.actions.map((a, i) => (
              <li key={a.key} className="flex flex-wrap items-center gap-3 rounded-xl border border-line px-3.5 py-3">
                <span className="num flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink text-[0.8rem] font-bold text-white">{i + 1}</span>
                <span className="min-w-0 flex-[1_1_12rem]">
                  <span className="block text-[0.88rem] font-semibold">{a.title}</span>
                  <span className="block text-[0.74rem] text-ink-3">{a.note}</span>
                </span>
                <LinkButton href={a.route} size="sm" className="ml-auto" icon={<ArrowRight size={15} />}>
                  바로 가기
                </LinkButton>
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Disclose label="AX 코치 추천 추적 · 12주 실증 단계 보기" hint={`노출 ${f.shown} → 채택 ${f.adopted} → 실행 ${f.executed} · 단계별 수치와 결과 판정`} testid="summary-more">
      <Section title="AX 코치 추천 추적" sub={`최근 ${f.from} ~ ${f.to} · 같은 추천을 노출 → 채택 → 실행 → 결과로 이어서 셉니다 (단계끼리 더하지 않음)`} testid="summary-funnel">
        <ol className="grid grid-cols-2 gap-2 @3xl/main:grid-cols-4">
          {[
            ["노출", f.shown, "오늘 할 일로 보여준 수"],
            ["채택", f.adopted, "바로 가기로 업무 화면을 연 수"],
            ["실행", f.executed, "정해진 업무 이벤트가 본인 계정으로 기록된 수"],
            ["결과 확인", f.result.success + f.result.failure, `성공 ${f.result.success} · 실패 ${f.result.failure} · 대기 ${f.result.pending} · 결과 없음 ${f.result.noResult} · 결과 판정 없음 ${f.result.notApplicable}`],
          ].map(([k, v, note]) => (
            <li key={k as string} className="rounded-xl border border-line p-3">
              <p className="text-[0.74rem] font-bold text-ink-3">{k}</p>
              <p className="num text-[1.3rem] font-extrabold">{v}</p>
              <p className="text-[0.7rem] text-ink-3">{note}</p>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-[0.76rem] text-ink-2">
          실행 7일 지난 추천 {f.d7.eligible}건 중 결과 확인 {f.d7.known}건 · 14일 지난 추천 {f.d14.eligible}건 중 결과 확인 {f.d14.known}건 (성공 {f.d14.success}) · 결과 판정 기간 {f.windowDays}일
        </p>
        {f.notDone.length > 0 && <p className="mt-1 text-[0.74rem] text-ink-3">미완료 이유: {f.notDone.map((x) => `${x.reason} ${x.n}건`).join(" · ")}</p>}
      </Section>

      {cur && (
        <Card className="flex flex-wrap items-center gap-3 p-4">
          <span className="min-w-0 flex-1 text-[0.84rem]">
            <b>12주 실증</b> · {d.plan.week === null ? "시작일 미정" : d.plan.week === 0 ? "시작 전" : `${d.plan.week}주째`} · 다음 단계 <b>{cur.label} {cur.title}</b>
            {!d.pilot.agreed && <span className="text-ink-3"> · 파일럿 조건은 아직 데모 기본값(가설)</span>}
          </span>
          <Button size="sm" variant="secondary" onClick={() => onTab("setup")}>
            계획 보기
          </Button>
        </Card>
      )}
      </Disclose>
    </div>
  );
}

function PilotSection({ pilot, isCeo }: { pilot: PilotSettings; isCeo: boolean }) {
  const rows: [string, string][] = [
    ["시작일", pilot.startDate ?? "미정"],
    ["파일럿 담당자", pilot.owner || "미지정"],
    ["대상 업무", pilot.scope],
    ["대상 수", `${pilot.targetCount}건`],
    ["제외 조건", pilot.exclusions],
    ["중단 기준", pilot.stopCriteria],
    ["측정 주기", pilot.cadence],
  ];
  return (
    <Section
      title="파일럿 조건"
      sub="12주 실증의 담당자·업무·대상 수·제외 조건·중단 기준·측정 주기"
      testid="pilot-settings"
      right={
        <>
          <Badge tone={pilot.agreed ? "ok" : "warn"}>{pilot.agreed ? "현장 합의 저장됨" : "데모 기본값 · 가설"}</Badge>
          {isCeo && (
            <CmdForm
              name="pilot.update"
              title="파일럿 조건"
              button="조건 수정"
              done="파일럿 조건을 저장했습니다."
              intro="현장 담당자와 합의한 내용으로 바꾸세요. 저장하면 '현장 합의 저장됨'으로 표시됩니다."
              fields={[
                { k: "startDate", label: "시작일 (비우면 미정)", type: "date", optional: true, initial: pilot.startDate ?? undefined },
                { k: "owner", label: "파일럿 담당자", type: "text", initial: pilot.owner },
                { k: "scope", label: "대상 업무", type: "textarea", initial: pilot.scope },
                { k: "targetCount", label: "대상 수 (건)", type: "number", initial: pilot.targetCount },
                { k: "exclusions", label: "제외 조건", type: "textarea", initial: pilot.exclusions },
                { k: "stopCriteria", label: "중단 기준", type: "textarea", initial: pilot.stopCriteria },
                { k: "cadence", label: "측정 주기", type: "text", initial: pilot.cadence },
              ]}
            />
          )}
        </>
      }
    >
      <dl className="grid gap-x-4 gap-y-1.5 text-[0.82rem] @3xl/main:grid-cols-[120px_1fr]">
        {rows.map(([k, val]) => (
          <div key={k} className="contents">
            <dt className="font-semibold text-ink-3">{k}</dt>
            <dd className={pilot.agreed ? "" : "text-ink-2"}>{val}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function PlanSection({ plan, pilot }: { plan: ED["plan"]; pilot: PilotSettings }) {
  return (
    <Section title="12주 실증 계획" sub={`${plan.week === null ? "시작일 미정" : plan.week === 0 ? "시작 전" : `${plan.week}주째`} · 종료 조건은 실증 준비 상태로 자동 확인 · 현장 상황에 맞게 바꿀 수 있음`} testid="pilot-plan">
      <ol className="space-y-2">
        {plan.phases.map((p) => (
          <li key={p.key} className={cx("rounded-xl border p-3", p.state === "DONE" ? "border-ok/25 bg-ok-soft/40" : p.state === "CURRENT" ? "border-[var(--t-active)]/40" : p.state === "BEHIND" ? "border-bad/30" : "border-line")}>
            <p className="flex flex-wrap items-center gap-2 text-[0.86rem] font-bold">
              {p.label} · {p.title} <Badge tone={PHASE_STATE[p.state][1]}>{PHASE_STATE[p.state][0]}</Badge>
            </p>
            <ul className="mt-1 list-disc pl-5 text-[0.78rem] text-ink-2">
              {p.tasks.map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
            <p className="mt-1.5 text-[0.74rem]">
              <span className="font-semibold text-ink-3">종료 조건 </span>
              {p.exitStatus.map((x) => (
                <span key={x.key} className={cx("mr-2 inline-flex items-center gap-1", x.ok ? "text-ok" : "text-ink-3")}>
                  {x.ok ? <CheckCircle2 size={13} aria-hidden /> : <Circle size={13} aria-hidden />} {x.label}
                </span>
              ))}
            </p>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[0.72rem] text-ink-3">측정 주기: {pilot.cadence} · 실제 실증은 시스템 구현으로 대체할 수 없습니다.</p>
    </Section>
  );
}
