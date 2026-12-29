"use client";
/** 생산 실적 · 품질 검사 입력/정정 (현장 입력 — 큰 숫자 칸, 줄별 입력, 서버가 단계별 상한을 검사) */
import { useState, type ReactNode } from "react";
import { Plus, X } from "lucide-react";
import { useCommand } from "@/lib/client/data";
import { DEFECT_CAUSE, DEFECT_TYPE, STAGE_LABEL } from "@/lib/client/labels";
import { Modal, useToast } from "@/components/ui/overlay";
import { Button, ErrorBox, Field, Input, Notice, Select, Textarea, cx } from "@/components/ui/ui";

export interface FormLine {
  id: string;
  lineNo: number;
  description: string;
  /** 입력 도움 (예: 검사 대기 수량) */
  hint?: number;
}

/**
 * 품목 한 줄 + 수량 두 칸 (실적·검사·정정 창이 함께 쓴다)
 * 휴대폰: 이름이 한 줄 전체, 수량 칸은 그 아래 반씩 · PC: 이름과 수량이 나란히
 */
function QtyLine({ l, restLabel, a, b, children, action, testid }: { l: FormLine; restLabel?: string; a: QtyCell; b: QtyCell; children?: ReactNode; action?: ReactNode; testid?: string }) {
  const over = l.hint === undefined ? 0 : a.value + b.value - l.hint;
  return (
    <div className="rounded-xl border border-line p-3" data-testid={testid}>
      <div className="sm:flex sm:items-end sm:gap-3">
        <div className="min-w-0 sm:flex-1">
          <p className="text-[0.88rem] font-semibold">
            {l.lineNo}. {l.description}
          </p>
          {l.hint !== undefined && restLabel && (
            <p className={cx("num text-[0.76rem]", over > 0 ? "font-semibold text-bad" : "text-ink-3")} data-testid="qty-rest">
              {restLabel} {l.hint}장{over > 0 && ` — ${over}장 많이 적었습니다`}
            </p>
          )}
        </div>
        <div className="mt-2 grid grid-cols-2 gap-2 sm:mt-0 sm:flex">
          {[a, b].map((c) => (
            <Field key={c.id} label={c.label} htmlFor={c.id}>
              <Input
                id={c.id}
                type="number"
                min={0}
                className="num h-12 w-full text-center text-[1.05rem] font-bold sm:w-24"
                value={c.value}
                onChange={(e) => c.onChange(Math.max(0, Math.round(Number(e.target.value)) || 0))}
                data-testid={c.testid}
              />
            </Field>
          ))}
        </div>
        {action && <div className="mt-2 sm:mt-0">{action}</div>}
      </div>
      {children}
    </div>
  );
}
interface QtyCell {
  id: string;
  label: string;
  value: number;
  onChange: (n: number) => void;
  testid?: string;
}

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
  // 작업 시간·메모는 이 기록의 것 — 남겨 두면 다음 실적에 잘못 붙어 원가 정산이 틀어진다
  const clear = () => (setV({}), setMinutes(0), setNote(""), cmd.setError(null));
  async function go() {
    const ls = lines.map((l) => ({ orderLineId: l.id, good: v[l.id]?.good ?? 0, defect: v[l.id]?.defect ?? 0 })).filter((l) => l.good + l.defect > 0);
    if (!ls.length) return cmd.setError(new Error("수량을 1개 이상 입력해주세요.") as never);
    const r = await cmd.run("result.record", { orderId, stage, lines: ls, workMinutes: minutes, note });
    if (r) {
      setOpen(false);
      clear();
      toast("ok", `${STAGE_LABEL[stage]} 실적을 기록했습니다.`);
    }
  }
  return (
    <>
      <Button variant={variant} size="sm" onClick={() => setOpen(true)} data-testid={`result-${stage}`}>
        {label ?? `${STAGE_LABEL[stage]} 실적 입력`}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} discard={clear} title={`${STAGE_LABEL[stage]} 실적 입력`} footer={<Button busy={cmd.busy} onClick={go}>기록</Button>}>
        <div className="space-y-3">
          <p className="text-[0.82rem] text-ink-3">생산계획 없이 처리한 작업(수작업·외주 등)을 기록합니다. 계획대로 재단·강화한 경우에는 생산계획 화면의 &lsquo;재단 완료&rsquo;·&lsquo;강화로 완료&rsquo;를 쓰세요.</p>
          <FillRest lines={lines} onFill={() => setV(Object.fromEntries(lines.map((l) => [l.id, { good: l.hint ?? 0, defect: 0 }])))} label="남은 수량을 모두 양품으로" />
          {lines.map((l) => (
            <QtyLine
              key={l.id}
              l={l}
              restLabel="남은 수량"
              a={{ id: `g-${l.id}`, label: "양품", value: v[l.id]?.good ?? 0, onChange: (n) => setV({ ...v, [l.id]: { good: n, defect: v[l.id]?.defect ?? 0 } }) }}
              b={{ id: `d-${l.id}`, label: "불량", value: v[l.id]?.defect ?? 0, onChange: (n) => setV({ ...v, [l.id]: { defect: n, good: v[l.id]?.good ?? 0 } }) }}
            />
          ))}
          <div className="grid gap-3 sm:grid-cols-2">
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
          <QtyLine
            key={l.id}
            l={l}
            restLabel="검사 대기"
            testid={`insp-line-${l.lineNo}`}
            a={{ id: `p-${l.id}`, label: "합격", value: x.passed, onChange: (n) => upd(l.id, { passed: n }), testid: `insp-pass-${l.lineNo}` }}
            b={{
              id: `f-${l.id}`,
              label: "불합격",
              value: x.failed,
              onChange: (f) => upd(l.id, { failed: f, defects: f > 0 && x.defects.length === 0 ? [{ type: "BREAKAGE", cause: "UNKNOWN", qty: f }] : f === 0 ? [] : x.defects }),
              testid: `insp-fail-${l.lineNo}`,
            }}
            action={
              l.hint !== undefined && (
                <Button size="sm" variant="secondary" className="w-full sm:w-auto" onClick={() => upd(l.id, { passed: Math.max(0, (l.hint ?? 0) - x.failed) })}>
                  나머지 합격
                </Button>
              )
            }
          >
            {x.failed > 0 && (
              <div className="mt-2 space-y-2 rounded-lg bg-bad-soft/50 p-2">
                <p className="text-[0.76rem] font-semibold text-bad">
                  불량 내용 (합계 {defectSum} / 불합격 {x.failed}) — 유형·원인을 남겨야 재작업 지시와 원인 분석이 됩니다
                </p>
                {x.defects.map((d, i) => (
                  <div key={i} className="grid grid-cols-2 items-center gap-2 sm:grid-cols-[1fr_1fr_5rem_auto]">
                    <Select value={d.type} onChange={(e) => upd(l.id, { defects: x.defects.map((y, k) => (k === i ? { ...y, type: e.target.value } : y)) })} aria-label="불량 유형" className="h-11 sm:h-10">
                      {Object.entries(DEFECT_TYPE).map(([k, t]) => (
                        <option key={k} value={k}>
                          {t}
                        </option>
                      ))}
                    </Select>
                    <Select value={d.cause} onChange={(e) => upd(l.id, { defects: x.defects.map((y, k) => (k === i ? { ...y, cause: e.target.value } : y)) })} aria-label="원인" className="h-11 sm:h-10">
                      {Object.entries(DEFECT_CAUSE).map(([k, t]) => (
                        <option key={k} value={k}>
                          {t}
                        </option>
                      ))}
                    </Select>
                    <Input type="number" min={1} value={d.qty} onChange={(e) => upd(l.id, { defects: x.defects.map((y, k) => (k === i ? { ...y, qty: Math.max(1, Number(e.target.value) || 1) } : y)) })} aria-label="수량" className="h-11 sm:h-10" />
                    <button type="button" onClick={() => upd(l.id, { defects: x.defects.filter((_, k) => k !== i) })} className="hov press inline-flex h-11 items-center justify-center gap-1 justify-self-end rounded-lg px-3 text-[0.8rem] text-ink-3 hover:text-bad sm:h-9 sm:px-2" aria-label="불량 줄 삭제">
                      <X size={16} /> <span className="sm:hidden">이 줄 삭제</span>
                    </button>
                  </div>
                ))}
                <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => upd(l.id, { defects: [...x.defects, { type: "OTHER", cause: "UNKNOWN", qty: 1 }] })}>
                  불량 유형 추가
                </Button>
              </div>
            )}
          </QtyLine>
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
  const clear = () => (setV({}), setNote(""), cmd.setError(null));
  async function go() {
    const ls = inspArgs(lines, v);
    if (!ls.length) return cmd.setError(new Error("검사 수량을 입력해주세요.") as never);
    const r = await cmd.run<{ reworkOrders?: number }>("inspection.record", { orderId, lines: ls, note });
    if (r) {
      setOpen(false);
      clear();
      const failed = ls.reduce((s, l) => s + l.failed, 0);
      toast(failed ? "warn" : "ok", failed ? `검사 기록 — 불합격 ${failed}장은 재작업 지시로 넘어갔습니다.` : "검사를 기록했습니다.");
    }
  }
  return (
    <>
      <Button variant={variant} size="sm" onClick={() => setOpen(true)} disabled={!lines.length} data-testid="inspection-open">
        {label}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} discard={clear} title="품질 검사 기록" wide footer={<Button busy={cmd.busy} onClick={go} data-testid="inspection-save">기록</Button>}>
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
  const iv0 = (): InspV => Object.fromEntries(Object.entries(initial).map(([k, x]) => [k, { passed: x.passed ?? 0, failed: x.failed ?? 0, defects: x.defects ?? [] }]));
  const rv0 = (): Record<string, { good: number; defect: number }> => Object.fromEntries(Object.entries(initial).map(([k, x]) => [k, { good: x.good ?? 0, defect: x.defect ?? 0 }]));
  const [iv, setIv] = useState(iv0);
  const [rv, setRv] = useState(rv0);
  const clear = () => (setIv(iv0()), setRv(rv0()), setReason(""), cmd.setError(null));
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
        discard={clear}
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
              <QtyLine
                key={l.id}
                l={l}
                a={{ id: `cg-${l.id}`, label: "양품", value: rv[l.id]?.good ?? 0, onChange: (n) => setRv({ ...rv, [l.id]: { good: n, defect: rv[l.id]?.defect ?? 0 } }) }}
                b={{ id: `cd-${l.id}`, label: "불량", value: rv[l.id]?.defect ?? 0, onChange: (n) => setRv({ ...rv, [l.id]: { defect: n, good: rv[l.id]?.good ?? 0 } }) }}
              />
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
