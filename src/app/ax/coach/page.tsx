"use client";
/**
 * AX 코치 — 오늘 할 일 최대 3개. 화면을 열거나 버튼을 눌렀다고 '완료'가 아니라,
 * 같은 사용자의 실제 업무 이벤트(예: 견적 발송·생산계획 수립)가 기록될 때만 '검증 완료'가 된다.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, ChevronDown, RefreshCw, Sparkles } from "lucide-react";
import { runCommand, useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { EVENT_LABEL, MISSION_STATUS } from "@/lib/client/labels";
import { day, dt, pct } from "@/lib/client/format";
import { Q, SB, Section } from "@/components/common";
import { CmdButton, ReasonButton } from "@/components/actions";
import { Badge, Card, Empty, PageHead, Tabs, cx } from "@/components/ui/ui";

interface Mission {
  id: string;
  kind: string;
  case_no: string | null;
  title: string;
  reason: string;
  expected_effect: string;
  route: string;
  verify_event: string;
  status: string;
  shown_at: string;
  adopted_at: string | null;
  verified_at: string | null;
  dismissed_reason: string | null;
}
const RESULT: Record<string, [string, "ok" | "bad" | "neutral" | "info"]> = { PENDING: ["대기", "info"], SUCCESS: ["성공", "ok"], FAILURE: ["실패", "bad"], NO_RESULT: ["14일 안 결과 없음", "neutral"] };

interface Report {
  from: string;
  to: string;
  members: { id: string; name: string; shown: number; adopted: number; verified: number; expired: number; dismissed: number; adoptRate: number; verifyRate: number }[];
  list: { id: string; day: string; kind: string; title: string; status: string; reason: string; verified_at: string | null; dismissed_reason: string | null; member_name: string; verify_type: string | null; result_status: string | null; result_note: string }[];
  funnel: { shown: number; adopted: number; executed: number; windowDays: number; result: { success: number; failure: number; pending: number; noResult: number; notApplicable: number }; d7: { eligible: number; known: number; success: number }; d14: { eligible: number; known: number; success: number }; notDone: { reason: string; n: number }[] };
}

export default function CoachPage() {
  const { me } = useSession();
  const today = useQuery<{ missions: Mission[] }>("coach.today", {});
  const [days, setDays] = useState<"7" | "14" | "30">("14");
  const report = useQuery<Report>("coach.report", { days: Number(days) });
  const auto = useRef(false);
  // 오늘 미션이 없으면 한 번 만든다 (업무 데이터에서 후보 계산 — 저장되는 것은 '제안' 기록뿐)
  useEffect(() => {
    if (auto.current || !today.data || today.data.missions.length > 0) return;
    auto.current = true;
    void runCommand("coach.refresh", {}).catch(() => {});
  }, [today.data]);
  return (
    <div>
      <PageHead
        title="AX 코치"
        sub="매출·원가·납기에 영향이 큰 일을 최대 3개 고릅니다. 본인 계정으로 한 업무 기록이 남아야 '검증 완료'입니다."
        right={
          <CmdButton name="coach.refresh" args={{}} icon={<RefreshCw size={16} />} done="오늘의 미션을 다시 골랐습니다.">
            다시 고르기
          </CmdButton>
        }
      />
      <div className="space-y-5">
        <Card className="p-5" data-tour="coach-missions" data-testid="coach-missions">
          <div className="mb-3 flex items-center gap-2">
            <Sparkles size={18} className="text-[var(--t-chart-2)]" aria-hidden />
            <h2 className="text-[1.02rem] font-bold">{me?.name}님의 오늘 미션</h2>
            <span className="ml-auto text-right text-[0.74rem] text-ink-3">업무 기록에서 규칙·통계로 고름 · AI 모델 아님</span>
          </div>
          <Q q={today} rows={3}>
            {(d) =>
              d.missions.length === 0 ? (
                <Empty title="오늘 추천할 일이 없습니다." sub="급한 견적·계획·재작업·청구가 없으면 미션이 만들어지지 않습니다." />
              ) : (
                <ul className="grid gap-3 @3xl/main:grid-cols-3">
                  {d.missions.map((m, i) => (
                    <li key={m.id} className={cx("rise flex flex-col rounded-2xl border p-4", `rise-${i + 1}`, m.status === "VERIFIED" ? "border-ok/30 bg-ok-soft/50" : m.status === "ADOPTED" ? "border-active/40 bg-active-soft/40" : "border-line bg-surface-2")} data-testid="mission">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-[0.95rem] font-bold leading-snug">{m.title}</p>
                        <SB map={MISSION_STATUS} v={m.status} />
                      </div>
                      <p className="mt-1.5 text-[0.82rem] text-ink-2">{m.reason}</p>
                      <Why m={m} />
                      {m.status === "VERIFIED" && <p className="mt-1 text-[0.76rem] font-semibold text-ok">검증 {dt(m.verified_at)}</p>}
                      {m.status === "EXPIRED" && <p className="mt-1 text-[0.74rem] text-ink-3">{m.dismissed_reason}</p>}
                      <div className="mt-auto flex flex-wrap gap-2 pt-3">
                        {["SHOWN", "ADOPTED"].includes(m.status) && (
                          <Link href={m.route} onClick={() => m.status === "SHOWN" && void runCommand("coach.adopt", { missionId: m.id }).catch(() => {})} className="hov press inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-cta px-3 text-[0.82rem] font-semibold text-white" data-testid="mission-go">
                            처리하러 가기 <ArrowRight size={15} />
                          </Link>
                        )}
                        {m.status === "SHOWN" && (
                          <ReasonButton name="coach.dismiss" args={{ missionId: m.id }} title="오늘은 보류" label="보류 사유" size="sm" variant="ghost" min={1} done="보류했습니다.">
                            보류
                          </ReasonButton>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )
            }
          </Q>
        </Card>
        <Section title="코치 실행 기록" sub="노출 → 채택 → 실행(실제 업무 이벤트) → 결과(실행 뒤 정해진 기간 안의 수주·입금·재요청·약속일 안 출하). 다른 사람이 처리했거나 대상이 사라지면 '만료'. 결과가 '성공'이어도 추천 덕분이라는 뜻은 아닙니다(인과 아님)." right={<Tabs value={days} onChange={setDays} items={[{ id: "7", label: "7일" }, { id: "14", label: "14일" }, { id: "30", label: "30일" }]} />}>
          <Q q={report} rows={4}>
            {(r) => (
              <>
                <p className="mb-3 rounded-xl bg-surface-2 px-3 py-2 text-[0.8rem] text-ink-2" data-testid="coach-funnel">
                  노출 <b className="num">{r.funnel.shown}</b> → 채택 <b className="num">{r.funnel.adopted}</b> → 실행 <b className="num">{r.funnel.executed}</b> → 결과 성공 <b className="num text-ok">{r.funnel.result.success}</b> · 실패 <b className="num">{r.funnel.result.failure}</b> · 대기 {r.funnel.result.pending} · 결과 없음 {r.funnel.result.noResult} · 결과 판정 없음 {r.funnel.result.notApplicable}
                  <span className="block text-[0.74rem] text-ink-3">
                    실행 7일 지난 {r.funnel.d7.eligible}건 중 결과 확인 {r.funnel.d7.known}건 · 14일 지난 {r.funnel.d14.eligible}건 중 {r.funnel.d14.known}건
                    {r.funnel.notDone.length > 0 && ` · 미완료 이유: ${r.funnel.notDone.map((x) => `${x.reason} ${x.n}`).join(", ")}`}
                  </span>
                </p>
                {r.members.length === 0 ? (
                  <Empty title="기록이 없습니다." />
                ) : (
                  <div className="-mx-5 overflow-x-auto border-y border-line">
                    <table className="tbl tbl-cards min-w-[560px]" data-cols="3">
                      <thead>
                        <tr>
                          <th>사용자</th>
                          <th className="text-right">제안</th>
                          <th className="text-right">시작</th>
                          <th className="text-right">검증 완료</th>
                          <th className="text-right">만료</th>
                          <th className="text-right">보류</th>
                          <th className="text-right">검증률</th>
                        </tr>
                      </thead>
                      <tbody>
                        {r.members.map((m) => (
                          <tr key={m.id}>
                            <td className="font-semibold" data-c="sub">{m.name}</td>
                            <td className="num text-right" data-label="제안">{m.shown}</td>
                            <td className="num text-right" data-label="시작">{m.adopted}</td>
                            <td className="num text-right font-bold text-ok" data-label="검증 완료">{m.verified}</td>
                            <td className="num text-right text-ink-3" data-label="만료">{m.expired}</td>
                            <td className="num text-right text-ink-3" data-label="보류">{m.dismissed}</td>
                            <td className="num text-right font-semibold" data-label="검증률">{pct(m.verifyRate)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <ul className="mt-4 divide-y divide-line">
                  {r.list.slice(0, 30).map((x) => (
                    <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[0.82rem]">
                      <span className="min-w-0">
                        <span className="num text-ink-3">{day(x.day)}</span> · {x.member_name} · {x.title}
                        {x.verify_type && <Badge tone="ok" className="ml-1">{EVENT_LABEL[x.verify_type] ?? x.verify_type}</Badge>}
                        {x.result_status && RESULT[x.result_status] && (
                          <Badge tone={RESULT[x.result_status][1]} className="ml-1" title={x.result_note || undefined}>
                            결과: {RESULT[x.result_status][0]}
                            {x.result_note ? ` · ${x.result_note}` : ""}
                          </Badge>
                        )}
                      </span>
                      <SB map={MISSION_STATUS} v={x.status} />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Q>
        </Section>
      </div>
    </div>
  );
}

/** 왜 골랐고 무엇을 하면 완료인지 — 할 일(제목·이유·버튼)이 먼저 읽히게 접어 둔다 */
function Why({ m }: { m: Mission }) {
  const [open, setOpen] = useState(false);
  const done = m.verify_event.split("|").map((t) => EVENT_LABEL[t] ?? t);
  return (
    <div className="mt-1">
      <button type="button" className="press inline-flex min-h-[44px] items-center gap-1 text-[0.8rem] font-semibold text-ink-3 hover:text-ink" aria-expanded={open} onClick={() => setOpen(!open)} data-testid="mission-why">
        완료로 치는 일 · 고른 이유 <ChevronDown size={15} className={cx("transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open && (
        <div className="space-y-2.5 rounded-xl bg-surface-2 p-3 text-[0.8rem] text-ink-2" data-testid="mission-why-body">
          <div>
            <p className="text-ink-3">{done.length > 1 ? "이 중 하나를 본인 계정으로 기록하면 완료" : "본인 계정으로 기록하면 완료"}</p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {done.map((t) => (
                <li key={t} className="rounded-lg bg-surface px-2 py-0.5 font-semibold">{t}</li>
              ))}
            </ul>
          </div>
          <p><span className="text-ink-3">기대 효과(미검증)</span> {m.expected_effect}</p>
          <p><span className="text-ink-3">고른 방법</span> {m.kind === "REORDER_DUE" ? "통계(평균 주문 간격)" : "규칙(현재 업무 기록)"}</p>
        </div>
      )}
    </div>
  );
}
