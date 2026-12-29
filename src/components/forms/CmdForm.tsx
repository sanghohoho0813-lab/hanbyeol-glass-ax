"use client";
/** 간단한 입력 명령용 대화상자 폼 (필드 정의 → 입력 → 명령 실행). 서버가 값을 다시 검증한다. */
import { useState, type ReactNode } from "react";
import { useFreshOpen } from "@/lib/client/freshOpen";
import { useCommand } from "@/lib/client/data";
import { todayStr } from "@/lib/client/format";
import { Modal, useToast } from "@/components/ui/overlay";
import { Button, ErrorBox, Field, Input, Select, Textarea, Toggle } from "@/components/ui/ui";

export interface FieldDef {
  k: string;
  label: string;
  type: "text" | "number" | "date" | "select" | "textarea" | "toggle" | "email";
  options?: [string, string][];
  optional?: boolean;
  hint?: string;
  today?: boolean;
  initial?: string | number | boolean;
  /** 숫자 입력 단위 — 있으면 휴대폰 자판에 소수점이 나온다 */
  step?: string;
  /** 다른 입력값에 따라 필요할 때만 — 안 보이는 칸은 보내지도 않는다 */
  show?: (v: Record<string, string | boolean>) => boolean;
}

function initOf(fields: FieldDef[]): Record<string, string | boolean> {
  return Object.fromEntries(fields.map((f) => [f.k, f.initial !== undefined ? (typeof f.initial === "boolean" ? f.initial : String(f.initial)) : f.type === "toggle" ? false : f.today ? todayStr() : f.type === "select" ? (f.options?.[0]?.[0] ?? "") : ""]));
}

export function CmdForm({ name, title, button, fields, fixed = {}, done, onDone, variant = "secondary", size = "sm", intro, okLabel = "저장", testid, map }: { name: string; title: string; button: ReactNode; fields: FieldDef[]; fixed?: Record<string, unknown>; done?: string | ((r: unknown) => { tone: "ok" | "warn"; text: string }); onDone?: (r: unknown) => void; variant?: "primary" | "secondary" | "ghost"; size?: "sm" | "md"; intro?: ReactNode; okLabel?: string; testid?: string; map?: (args: Record<string, unknown>) => Record<string, unknown> }) {
  const cmd = useCommand();
  const toast = useToast();
  const [v, setV] = useState(() => initOf(fields));
  const shown = fields.filter((f) => !f.show || f.show(v));
  const { open, close, openFresh, discard } = useFreshOpen(initOf(fields), () => (setV(initOf(fields)), setMissing([]), cmd.setError(null)));
  const [missing, setMissing] = useState<string[]>([]);
  async function go(extra: Record<string, unknown> = {}) {
    // 고르는 칸을 비워 두면 서버까지 보내지 않고 그 칸에 바로 알려준다 ('대상 번호가 올바르지 않습니다' 같은 말 대신)
    const empty = shown.filter((f) => f.type === "select" && !f.optional && v[f.k] === "").map((f) => f.k);
    setMissing(empty);
    if (empty.length) return;
    const args: Record<string, unknown> = { ...fixed, ...extra };
    for (const f of shown) {
      const x = v[f.k];
      if (f.type === "toggle") args[f.k] = !!x;
      else if (x === "" || x === undefined) {
        if (!f.optional) args[f.k] = f.type === "number" ? undefined : "";
      } else args[f.k] = f.type === "number" ? Number(x) : x;
    }
    const r = await cmd.run(name, map ? map(args) : args);
    if (r !== null) {
      close();
      setV(initOf(fields));
      const d = typeof done === "function" ? done(r) : done ? { tone: "ok" as const, text: done } : null;
      if (d) toast(d.tone, d.text);
      onDone?.(r);
    }
  }
  const fe = cmd.error?.fieldErrors ?? {};
  // 서버가 '확인하면 진행 가능'한 중복 경고를 보낸 경우 (예: 비슷한 거래처) — 목록을 보여주고 확인 후 다시 실행
  const dup = cmd.error?.code === "DUPLICATE" ? (cmd.error.details as { matches?: { name: string; reason: string; hard?: boolean }[]; confirmArg?: string }) : null;
  return (
    <>
      <Button variant={variant} size={size} onClick={openFresh} data-testid={testid}>
        {button}
      </Button>
      <Modal
        open={open}
        onClose={close}
        discard={discard}
        title={title}
        footer={
          <Button busy={cmd.busy} onClick={() => go()} data-testid={testid ? `${testid}-ok` : undefined}>
            {okLabel}
          </Button>
        }
      >
        <div className="space-y-3">
          {intro && <div className="text-[0.84rem] text-ink-2">{intro}</div>}
          {shown.map((f) => {
            const id = `cf-${name}-${f.k}`;
            const val = v[f.k];
            if (f.type === "toggle") return <Toggle key={f.k} id={id} checked={!!val} onChange={(x) => setV({ ...v, [f.k]: x })} label={f.label} />;
            return (
              <Field key={f.k} label={f.label} required={!f.optional} hint={f.hint} error={missing.includes(f.k) && val === "" ? "골라주세요" : fe[f.k]} htmlFor={id}>
                {f.type === "select" ? (
                  <Select id={id} value={String(val)} onChange={(e) => setV({ ...v, [f.k]: e.target.value })}>
                    {f.options?.map(([k, t]) => (
                      <option key={k} value={k}>
                        {t}
                      </option>
                    ))}
                  </Select>
                ) : f.type === "textarea" ? (
                  <Textarea id={id} value={String(val)} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} />
                ) : (
                  <Input id={id} type={f.type} inputMode={f.type === "number" ? (f.step ? "decimal" : "numeric") : undefined} step={f.step} value={String(val)} onChange={(e) => setV({ ...v, [f.k]: e.target.value })} data-testid={testid ? `${testid}-${f.k}` : undefined} />
                )}
              </Field>
            );
          })}
          {dup?.matches?.length ? (
            <div className="rounded-xl border border-warn/30 bg-warn-soft/60 p-3 text-[0.84rem]" role="alert" data-testid="dup-warning">
              <p className="font-bold text-ink">{cmd.error?.message}</p>
              <ul className="mt-1.5 space-y-0.5">
                {dup.matches.map((m, i) => (
                  <li key={i}>
                    · {m.name} <span className="text-ink-3">({m.reason})</span>
                  </li>
                ))}
              </ul>
              {dup.confirmArg && (
                <Button className="mt-2" size="sm" variant="secondary" busy={cmd.busy} onClick={() => go({ [dup.confirmArg!]: true })} data-testid={testid ? `${testid}-confirm-dup` : undefined}>
                  다른 거래처가 맞습니다 · 그래도 등록
                </Button>
              )}
            </div>
          ) : (
            <ErrorBox error={cmd.error} />
          )}
        </div>
      </Modal>
    </>
  );
}
