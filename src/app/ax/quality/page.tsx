"use client";
/** 품질·재작업 — 검사 대기 · 재작업 처리 · 불량 유형/원인 · 개선 조치 전후 비교 · 최근 검사 (정정은 주문 화면에서) */
import Link from "next/link";
import { useGlass } from "@/lib/client/glass";
import { useFreshOpen } from "@/lib/client/freshOpen";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useState } from "react";
import { useCommand, useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { DEFECT_CAUSE, DEFECT_TYPE, REWORK_DECISION, REWORK_STATUS, STAGE_LABEL } from "@/lib/client/labels";
import { dt, pct, won } from "@/lib/client/format";
import { CaseNo, HBars, Q, SB, Section } from "@/components/common";
import { Improvements } from "@/components/quality/Improvements";
import { InspectionButton } from "@/components/forms/ProdForms";
import { Modal, useToast } from "@/components/ui/overlay";
import { Badge, Button, Empty, ErrorBox, Field, Input, PageHead, Select, Stat, Tabs, cx } from "@/components/ui/ui";
import { AiButton } from "@/components/ai/AiAction";

interface QD {
  days: number;
  inspections: { id: string; order_id: string; lines: { orderLineId: string; passed: number; failed: number; defects: { type: string; cause: string; qty: number }[] }[]; status: string; inspected_at: string; case_no: string; customer_name: string; correction_reason: string; corrects_id: string | null }[];
  passed: number;
  failed: number;
  defectRate: number | null;
  byType: { key: string; n: number }[];
  byCause: { key: string; n: number }[];
  stageDefects: { stage: string; defects: number }[];
  rework: { id: string; order_id: string; case_no: string; line_no: number; description: string; qty: number; defect_type: string; cause: string; decision: string; status: string; est_cost: number; actual_cost: number | null; version: number; created_at: string }[];
  pending: { orderId: string; caseNo: string; customerName: string; orderLineId: string; lineNo: number; description: string; ready: number }[];
}

export default function QualityPage() {
  return (
    <Suspense>
      <Quality />
    </Suspense>
  );
}

function Quality() {
  const glass = useGlass();
  const router = useRouter();
  const path = usePathname();
  const improve = useSearchParams().get("improve");
  const clear = useCallback(() => router.replace(path), [router, path]);
  const [days, setDays] = useState<"30" | "90" | "365">("90");
  const q = useQuery<QD>("quality.overview", { days: Number(days) });
  const { me } = useSession();
  const canAct = me?.role === "ceo" || me?.role === "production";
  // 재작업 비용은 대표만 (서버가 영업·생산 응답에서 뺀다)
  const isCeo = me?.role === "ceo";
  return (
    <div>
      <PageHead title="품질·재작업" sub="불합격은 원인과 함께 기록되고, 재작업 지시로 이어져 다음 생산계획에 자동 포함됩니다." right={
          <>
            <AiButton actionId="QUALITY_CAUSE_ANALYSIS" />
            <Tabs value={days} onChange={setDays} items={[{ id: "30", label: "30일" }, { id: "90", label: "90일" }, { id: "365", label: "1년" }]} />
          </>
        }
      />
      <Q q={q} rows={8}>
        {(d) => {
          const byOrder = new Map<string, QD["pending"]>();
          for (const p of d.pending) byOrder.set(p.orderId, [...(byOrder.get(p.orderId) ?? []), p]);
          const openRework = d.rework.filter((r) => ["OPEN", "IN_PROGRESS"].includes(r.status));
          return (
            <div className="space-y-5">
              <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
                <Stat label="검사 합격" value={d.passed} sub={`최근 ${d.days}일`} />
                <Stat label="불합격" value={d.failed} tone={d.failed ? "bad" : undefined} />
                <Stat label="불량률" value={pct(d.defectRate)} sub="불합격 ÷ 검사 수량" />
                <Stat label="처리 중 재작업" value={openRework.length} tone={openRework.length ? "warn" : undefined} />
              </div>
              <Section primary title="검사 대기" sub="강화·접합까지 끝나 검사할 수 있는 수량 (주문별)">
                {byOrder.size === 0 ? (
                  <Empty title="검사 대기 수량이 없습니다." />
                ) : (
                  <ul className="divide-y divide-line">
                    {[...byOrder.entries()].map(([orderId, ls]) => (
                      <li key={orderId} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-[0.88rem] font-semibold">
                            <CaseNo v={ls[0].caseNo} href={`/ax/orders/${orderId}`} /> {ls[0].customerName}
                          </p>
                          <p className="text-[0.76rem] text-ink-3">{ls.map((l) => `${l.lineNo}번 ${l.ready}장`).join(" · ")}</p>
                        </div>
                        {canAct && <InspectionButton orderId={orderId} lines={ls.map((l) => ({ id: l.orderLineId, lineNo: l.lineNo, description: glass.text(l.description), hint: l.ready }))} />}
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <Section primary title="재작업" sub="불합격 → 재제작·수리·폐기 결정 → 완료 (실제 비용은 원가 정산에 반영)" tour="quality-rework" testid="rework-list">
                {d.rework.length === 0 ? (
                  <Empty title="재작업 기록이 없습니다." />
                ) : (
                  <ul className="space-y-2">
                    {d.rework.map((r) => (
                      <li key={r.id} className={cx("flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3 py-2.5", ["OPEN", "IN_PROGRESS"].includes(r.status) ? "border-bad/25 bg-bad-soft/40" : "border-line")}>
                        <div className="min-w-0 text-[0.84rem]">
                          <p className="font-semibold">
                            <CaseNo v={r.case_no} href={`/ax/orders/${r.order_id}`} /> {r.line_no}. {glass.text(r.description)}
                          </p>
                          <p className="text-[0.76rem] text-ink-2">
                            {r.qty}장 · {DEFECT_TYPE[r.defect_type] ?? r.defect_type} / 원인 {DEFECT_CAUSE[r.cause] ?? r.cause} · {REWORK_DECISION[r.decision]}
                            {isCeo && ` · 예상 ${won(r.est_cost)}${r.actual_cost != null ? ` · 실제 ${won(r.actual_cost)}` : ""}`}
                          </p>
                          <p className="text-[0.7rem] text-ink-3">{dt(r.created_at)}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <SB map={REWORK_STATUS} v={r.status} />
                          {canAct && ["OPEN", "IN_PROGRESS"].includes(r.status) && <ReworkEdit r={r} />}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Section>
              <div className="grid gap-5 @3xl/main:grid-cols-3">
                <Section title="불량 유형">
                  <HBars items={d.byType.map((x) => ({ label: DEFECT_TYPE[x.key] ?? x.key, value: x.n }))} unit="장" tone="bad" />
                </Section>
                <Section title="불량 원인">
                  <HBars items={d.byCause.map((x) => ({ label: DEFECT_CAUSE[x.key] ?? x.key, value: x.n }))} unit="장" tone="warn" />
                </Section>
                <Section title="공정 중 불량 (실적 기록)">
                  <HBars items={d.stageDefects.map((x) => ({ label: STAGE_LABEL[x.stage] ?? x.stage, value: x.defects }))} unit="장" tone="warn" />
                </Section>
              </div>
              <Improvements canAct={canAct} start={improve} onStarted={clear} />
              <Section title="최근 검사" sub="정정된 기록은 흐리게 표시 (원 기록 보존)">
                {d.inspections.length === 0 ? (
                  <Empty title="검사 기록이 없습니다." />
                ) : (
                  <ul className="divide-y divide-line">
                    {d.inspections.slice(0, 30).map((i) => {
                      const p = i.lines.reduce((s, l) => s + l.passed, 0);
                      const f = i.lines.reduce((s, l) => s + l.failed, 0);
                      return (
                        <li key={i.id} className={cx("flex flex-wrap items-center justify-between gap-2 py-2 text-[0.82rem]", i.status !== "ACTIVE" && "opacity-50")}>
                          <span className="min-w-0">
                            <Link href={`/ax/orders/${i.order_id}`} className="whitespace-nowrap font-semibold hover:underline">
                              {i.case_no}
                            </Link>{" "}
                            {i.customer_name} · {dt(i.inspected_at)} {i.corrects_id && <Badge tone="info">정정: {i.correction_reason}</Badge>} {i.status !== "ACTIVE" && <Badge>대체됨</Badge>}
                          </span>
                          <span className="num whitespace-nowrap">
                            합격 {p}
                            {f > 0 && <b className="text-bad"> · 불합격 {f}</b>}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Section>
            </div>
          );
        }}
      </Q>
    </div>
  );
}

function ReworkEdit({ r }: { r: QD["rework"][number] }) {
  const cmd = useCommand();
  const toast = useToast();
  const [decision, setDecision] = useState(r.decision);
  const [status, setStatus] = useState(r.status === "OPEN" ? "IN_PROGRESS" : "DONE");
  const [cost, setCost] = useState<string>(r.actual_cost == null ? "" : String(r.actual_cost));
  const { open, close, openFresh, discard } = useFreshOpen([r.id, r.version], () => {
    setDecision(r.decision);
    setStatus(r.status === "OPEN" ? "IN_PROGRESS" : "DONE");
    setCost(r.actual_cost == null ? "" : String(r.actual_cost));
    cmd.setError(null);
  });
  async function go() {
    const res = await cmd.run("rework.update", { reworkId: r.id, expectedVersion: r.version, decision, status, actualCost: cost === "" ? undefined : Number(cost) });
    if (res) {
      close();
      toast("ok", status === "DONE" ? "재작업을 완료했습니다." : "재작업을 갱신했습니다.");
    }
  }
  return (
    <>
      <Button size="sm" variant="secondary" onClick={openFresh} data-testid="rework-edit">
        처리
      </Button>
      <Modal open={open} onClose={close} discard={discard} title={`재작업 처리 · ${r.case_no} ${r.line_no}번 ${r.qty}장`} footer={<Button busy={cmd.busy} onClick={go} data-testid="rework-save">저장</Button>}>
        <div className="space-y-3">
          <Field label="처리 방법" htmlFor="rw-d">
            <Select id="rw-d" value={decision} onChange={(e) => setDecision(e.target.value)}>
              {Object.entries(REWORK_DECISION).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="상태" htmlFor="rw-s">
            <Select id="rw-s" value={status} onChange={(e) => setStatus(e.target.value)} data-testid="rework-status">
              <option value="IN_PROGRESS">진행 중</option>
              <option value="DONE">완료</option>
              <option value="CANCELLED">취소 (재작업 안 함)</option>
            </Select>
          </Field>
          <Field label="실제 비용 (원, 선택)" hint="비워두면 예상 비용으로 원가 정산" htmlFor="rw-c">
            <Input id="rw-c" type="number" min={0} value={cost} onChange={(e) => setCost(e.target.value)} />
          </Field>
          <p className="text-[0.76rem] text-ink-3">재제작 수량은 이 화면이 아니라 생산계획의 &lsquo;계획 전 주문&rsquo;에 자동으로 다시 나타납니다(불합격 수량만큼 재단 필요).</p>
          <ErrorBox error={cmd.error} />
        </div>
      </Modal>
    </>
  );
}
