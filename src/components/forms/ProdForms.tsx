"use client";
/** 생산 실적 · 품질 검사 입력/정정 (현장 입력 — 큰 숫자 칸, 줄별 입력, 서버가 단계별 상한을 검사) */
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { useCommand } from "@/lib/client/data";
import { DEFECT_CAUSE, DEFECT_TYPE, STAGE_LABEL } from "@/lib/client/labels";
import { Modal, useToast } from "@/components/ui/overlay";
import { Button, ErrorBox, Field, Input, Notice, Select, Textarea } from "@/components/ui/ui";

export interface FormLine {
  id: string;
  lineNo: number;
  description: string;
  /** 입력 도움 (예: 검사 대기 수량) */
  hint?: number;
}

const numIn = "h-12 w-24 text-center text-[1.05rem] font-bold num";

/** 남은 수량 채우기 — 채운 뒤 확인하고 저장한다 (바로 저장하지 않음) */
function FillRest({ lines, onFill, label }: { lines: FormLine[]; onFill: () => void; label: string }) {
  const total = lines.reduce((s, l) => s + (l.hint ?? 0), 0);
  if (!total) return null;
  return (
    <Button size="sm" variant="secondary" onClick={onFill} data-testid="fill-rest">
      {label} ({total}장)
    </Button>
  );
}

export function ResultButton({ orderId, lines, stage, label, variant = "secondary" }: { orderId: string; lines: FormLine[]; stage: "CUT" | "TEMPER" | "LAMINATE"; label?: string; variant?: "primary" | "secondary" }) {
  const cmd = useCommand();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<Record<string, { good: number; defect: number }>>({});
  const [minutes, setMinutes] = useState(0);
  const [note, setNote] = useState("");
  async function go() {
    const ls = lines.map((l) => ({ orderLineId: l.id, good: v[l.id]?.good ?? 0, defect: v[l.id]?.defect ?? 0 })).filter((l) => l.good + l.defect > 0);
    if (!ls.length) return cmd.setError(new Error("수량을 1개 이상 입력해주세요.") as never);
    const r = await cmd.run("result.record", { orderId, stage, lines: ls, workMinutes: minutes, note });
    if (r) {
      setOpen(false);
      setV({});
      // 작업 시간·메모는 이 기록의 것 — 남겨 두면 다음 실적에 잘못 붙어 원가 정산이 틀어진다
      setMinutes(0);
      setNote("");
      toast("ok", `${STAGE_LABEL[stage]} 실적을 기록했습니다.`);
    }
  }
  return (
    <>
      <Button variant={variant} size="sm" onClick={() => setOpen(true)} data-testid={`result-${stage}`}>
        {label ?? `${STAGE_LABEL[stage]} 실적 입력`}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title={`${STAGE_LABEL[stage]} 실적 입력`} footer={<Button busy={cmd.busy} onClick={go}>기록</Button>}>
        <div className="space-y-3">
          <p className="text-[0.82rem] text-ink-3">생산계획 없이 처리한 작업(수작업·외주 등)을 기록합니다. 계획대로 재단·강화한 경우에는 생산계획 화면의 &lsquo;재단 완료&rsquo;·&lsquo;강화로 완료&rsquo;를 쓰세요.</p>
          <FillRest lines={lines} onFill={() => setV(Object.fromEntries(lines.map((l) => [l.id, { good: l.hint ?? 0, defect: 0 }])))} label="남은 수량을 모두 양품으로" />
          {lines.map((l) => (
            <div key={l.id} className="flex flex-wrap items-end justify-between gap-2 rounded-xl border border-line p-3">
              <p className="min-w-0 flex-1 text-[0.84rem] font-semibold">
                {l.lineNo}. {l.description}
                {l.hint !== undefined && <span className="block text-[0.72rem] font-normal text-ink-3">남은 수량 {l.hint}</span>}
              </p>
              <Field label="양품" htmlFor={`g-${l.id}`}>
                <Input id={`g-${l.id}`} type="number" inputMode="numeric" min={0} className={numIn} value={v[l.id]?.good ?? 0} onChange={(e) => setV({ ...v, [l.id]: { good: Math.max(0, Number(e.target.value) || 0), defect: v[l.id]?.defect ?? 0 } })} />
              </Field>
              <Field label="불량" htmlFor={`d-${l.id}`}>
                <Input id={`d-${l.id}`} type="number" inputMode="numeric" min={0} className={numIn} value={v[l.id]?.defect ?? 0} onChange={(e) => setV({ ...v, [l.id]: { defect: Math.max(0, Number(e.target.value) || 0), good: v[l.id]?.good ?? 0 } })} />
              </Field>
            </div>
          ))}
          <div className="grid grid-cols-2 gap-3">
            <Field label="작업 시간(분)" htmlFor="wm">
              <Input id="wm" type="number" min={0} value={minutes} onChange={(e) => setMinutes(Math.max(0, Number(e.target.value) || 0))} />
            </Field>
            <Field label="메모" htmlFor="rn">
              <Input id="rn" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          <ErrorBox error={cmd.error} />
        </div>
      </Modal>
    </>
  );
}

type Defect = { type: string; cause: string; qty: number };
type InspV = Record<string, { passed: number; failed: number; defects: Defect[] }>;

function InspectionFields({ lines, v, setV }: { lines: FormLine[]; v: InspV; setV: (x: InspV) => void }) {
  const get = (id: string) => v[id] ?? { passed: 0, failed: 0, defects: [] };
  const upd = (id: string, p: Partial<InspV[string]>) => setV({ ...v, [id]: { ...get(id), ...p } });
  return (
    <div className="space-y-3">
      <FillRest lines={lines} onFill={() => setV(Object.fromEntries(lines.map((l) => [l.id, { passed: l.hint ?? 0, failed: 0, defects: [] }])))} label="검사 대기 수량을 모두 합격으로" />
      {lines.map((l) => {
        const x = get(l.id);
        const defectSum = x.defects.reduce((s, d) => s + d.qty, 0);
        return (
          <div key={l.id} className="rounded-xl border border-line p-3" data-testid={`insp-line-${l.lineNo}`}>
            <div className="flex flex-wrap items-end justify-between gap-2">
              <p className="min-w-0 flex-1 text-[0.84rem] font-semibold">
                {l.lineNo}. {l.description}
                {l.hint !== undefined && <span className="block text-[0.72rem] font-normal text-ink-3">검사 대기 {l.hint}장</span>}
              </p>
              <Field label="합격" htmlFor={`p-${l.id}`}>
                <Input id={`p-${l.id}`} type="number" inputMode="numeric" min={0} className={numIn} value={x.passed} onChange={(e) => upd(l.id, { passed: Math.max(0, Number(e.target.value) || 0) })} data-testid={`insp-pass-${l.lineNo}`} />
              </Field>
              <Field label="불합격" htmlFor={`f-${l.id}`}>
                <Input
                  id={`f-${l.id}`}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  className={numIn}
                  value={x.failed}
                  onChange={(e) => {
                    const f = Math.max(0, Number(e.target.value) || 0);
                    upd(l.id, { failed: f, defects: f > 0 && x.defects.length === 0 ? [{ type: "BREAKAGE", cause: "UNKNOWN", qty: f }] : f === 0 ? [] : x.defects });
                  }}
                  data-testid={`insp-fail-${l.lineNo}`}
                />
              </Field>
              {l.hint !== undefined && (
                <Button size="sm" variant="ghost" onClick={() => upd(l.id, { passed: Math.max(0, (l.hint ?? 0) - x.failed) })}>
                  나머지 합격
                </Button>
              )}
            </div>
            {x.failed > 0 && (
              <div className="mt-2 space-y-2 rounded-lg bg-bad-soft/50 p-2">
                <p className="text-[0.76rem] font-semibold text-bad">
                  불량 내용 (합계 {defectSum} / 불합격 {x.failed}) — 유형·원인을 남겨야 재작업 지시와 원인 분석이 됩니다
                </p>
                {x.defects.map((d, i) => (
                  <div key={i} className="grid grid-cols-[1fr_1fr_5rem_auto] items-center gap-2">
                    <Select value={d.type} onChange={(e) => upd(l.id, { defects: x.defects.map((y, k) => (k === i ? { ...y, type: e.target.value } : y)) })} aria-label="불량 유형" className="h-10">
                      {Object.entries(DEFECT_TYPE).map(([k, t]) => (
                        <option key={k} value={k}>
                          {t}
                        </option>
                      ))}
                    </Select>
                    <Select value={d.cause} onChange={(e) => upd(l.id, { defects: x.defects.map((y, k) => (k === i ? { ...y, cause: e.target.value } : y)) })} aria-label="원인" className="h-10">
                      {Object.entries(DEFECT_CAUSE).map(([k, t]) => (
                        <option key={k} value={k}>
                          {t}
                        </option>
                      ))}
                    </Select>
                    <Input type="number" min={1} value={d.qty} onChange={(e) => upd(l.id, { defects: x.defects.map((y, k) => (k === i ? { ...y, qty: Math.max(1, Number(e.target.value) || 1) } : y)) })} aria-label="수량" className="h-10" />
                    <button type="button" onClick={() => upd(l.id, { defects: x.defects.filter((_, k) => k !== i) })} className="hov press rounded-lg p-1.5 text-ink-3 hover:text-bad" aria-label="불량 줄 삭제">
                      <X size={16} />
                    </button>
                  </div>
                ))}
                <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => upd(l.id, { defects: [...x.defects, { type: "OTHER", cause: "UNKNOWN", qty: 1 }] })}>
                  불량 유형 추가
                </Button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function inspArgs(lines: FormLine[], v: InspV) {
  return lines.map((l) => ({ orderLineId: l.id, passed: v[l.id]?.passed ?? 0, failed: v[l.id]?.failed ?? 0, defects: v[l.id]?.defects ?? [] })).filter((l) => l.passed + l.failed > 0);
}

export function InspectionButton({ orderId, lines, variant = "primary", label = "검사 기록" }: { orderId: string; lines: FormLine[]; variant?: "primary" | "secondary"; label?: string }) {
  const cmd = useCommand();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<InspV>({});
  const [note, setNote] = useState("");
  async function go() {
    const ls = inspArgs(lines, v);
    if (!ls.length) return cmd.setError(new Error("검사 수량을 입력해주세요.") as never);
    const r = await cmd.run<{ reworkOrders?: number }>("inspection.record", { orderId, lines: ls, note });
    if (r) {
      setOpen(false);
      setV({});
      setNote("");
      const failed = ls.reduce((s, l) => s + l.failed, 0);
      toast(failed ? "warn" : "ok", failed ? `검사 기록 — 불합격 ${failed}장은 재작업 지시로 넘어갔습니다.` : "검사를 기록했습니다.");
    }
  }
  return (
    <>
      <Button variant={variant} size="sm" onClick={() => setOpen(true)} disabled={!lines.length} data-testid="inspection-open">
        {label}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="품질 검사 기록" wide footer={<Button busy={cmd.busy} onClick={go} data-testid="inspection-save">기록</Button>}>
        <div className="space-y-3">
          <InspectionFields lines={lines} v={v} setV={setV} />
          <Field label="메모" htmlFor="in-note">
            <Textarea id="in-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <ErrorBox error={cmd.error} />
        </div>
      </Modal>
    </>
  );
}

/** 검사·실적 정정: 원 기록은 지우지 않고 '대체됨'으로 남기고 새 기록이 유효해진다 */
export function CorrectButton({ kind, id, lines, initial }: { kind: "result" | "inspection"; id: string; lines: FormLine[]; initial: Record<string, { good?: number; defect?: number; passed?: number; failed?: number; defects?: Defect[] }> }) {
  const cmd = useCommand();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [iv, setIv] = useState<InspV>(() => Object.fromEntries(Object.entries(initial).map(([k, x]) => [k, { passed: x.passed ?? 0, failed: x.failed ?? 0, defects: x.defects ?? [] }])));
  const [rv, setRv] = useState<Record<string, { good: number; defect: number }>>(() => Object.fromEntries(Object.entries(initial).map(([k, x]) => [k, { good: x.good ?? 0, defect: x.defect ?? 0 }])));
  async function go() {
    const r =
      kind === "inspection"
        ? await cmd.run("inspection.correct", { inspectionId: id, lines: lines.map((l) => ({ orderLineId: l.id, passed: iv[l.id]?.passed ?? 0, failed: iv[l.id]?.failed ?? 0, defects: iv[l.id]?.defects ?? [] })), reason })
        : await cmd.run("result.correct", { resultId: id, lines: lines.map((l) => ({ orderLineId: l.id, good: rv[l.id]?.good ?? 0, defect: rv[l.id]?.defect ?? 0 })), reason });
    if (r) {
      setOpen(false);
      toast("ok", "정정했습니다. 원 기록은 '대체됨'으로 남았습니다.");
    }
  }
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)} data-testid={`correct-${kind}`}>
        정정
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={kind === "inspection" ? "검사 기록 정정" : "공정 실적 정정"}
        wide
        footer={
          <Button busy={cmd.busy} disabled={reason.trim().length < 2} onClick={go} data-testid={`correct-${kind}-ok`}>
            정정 저장
          </Button>
        }
      >
        <div className="space-y-3">
          <Notice tone="info">원 기록은 삭제되지 않고 &lsquo;대체됨&rsquo;으로 남습니다. 주문 진행 수량·고객 진행 단계·원가 정산이 정정된 값으로 다시 계산됩니다.</Notice>
          {kind === "inspection" ? (
            <InspectionFields lines={lines} v={iv} setV={setIv} />
          ) : (
            lines.map((l) => (
              <div key={l.id} className="flex flex-wrap items-end justify-between gap-2 rounded-xl border border-line p-3">
                <p className="min-w-0 flex-1 text-[0.84rem] font-semibold">
                  {l.lineNo}. {l.description}
                </p>
                <Field label="양품" htmlFor={`cg-${l.id}`}>
                  <Input id={`cg-${l.id}`} type="number" min={0} className={numIn} value={rv[l.id]?.good ?? 0} onChange={(e) => setRv({ ...rv, [l.id]: { good: Math.max(0, Number(e.target.value) || 0), defect: rv[l.id]?.defect ?? 0 } })} />
                </Field>
                <Field label="불량" htmlFor={`cd-${l.id}`}>
                  <Input id={`cd-${l.id}`} type="number" min={0} className={numIn} value={rv[l.id]?.defect ?? 0} onChange={(e) => setRv({ ...rv, [l.id]: { defect: Math.max(0, Number(e.target.value) || 0), good: rv[l.id]?.good ?? 0 } })} />
                </Field>
              </div>
            ))
          )}
          <Field label="정정 사유" required htmlFor={`cr-${id}`}>
            <Input id={`cr-${id}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="예: 검사 수량 입력 실수" data-testid={`correct-${kind}-reason`} />
          </Field>
          <ErrorBox error={cmd.error} />
        </div>
      </Modal>
    </>
  );
}
