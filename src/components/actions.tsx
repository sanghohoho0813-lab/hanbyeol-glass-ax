"use client";
/** 명령 버튼 · 확인 대화상자 · 사유 입력 대화상자 — 실행 중 잠금, 같은 시도 재시도 키, 오류는 대화상자 안에 표시 */
import { useState, type ReactNode } from "react";
import { useCommand } from "@/lib/client/data";
import { Modal, useToast } from "@/components/ui/overlay";
import { Button, ErrorBox, Field, Input, Textarea } from "@/components/ui/ui";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "soft";

export function CmdButton({ name, args, children, variant = "secondary", size = "md", icon, confirm, done, onDone, disabled, title, testid }: { name: string; args: unknown; children: ReactNode; variant?: Variant; size?: "sm" | "md" | "lg"; icon?: ReactNode; confirm?: { title: string; body: ReactNode; ok?: string }; done?: string | ((r: unknown) => { tone: "ok" | "warn"; text: string }); onDone?: (r: unknown) => void; disabled?: boolean; title?: string; testid?: string }) {
  const cmd = useCommand();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  async function go() {
    const r = await cmd.run(name, args, confirm ? undefined : (e) => toast("bad", e.message));
    if (r !== null) {
      setOpen(false);
      const d = typeof done === "function" ? done(r) : done ? { tone: "ok" as const, text: done } : null;
      if (d) toast(d.tone, d.text);
      onDone?.(r);
    }
  }
  return (
    <>
      <Button variant={variant} size={size} icon={icon} busy={cmd.busy} disabled={disabled} title={title} onClick={() => (confirm ? setOpen(true) : void go())} data-testid={testid}>
        {children}
      </Button>
      {!confirm && cmd.error && (
        <span className="sr-only" role="alert">
          {cmd.error.message}
        </span>
      )}
      {confirm && (
        <Modal
          open={open}
          onClose={() => setOpen(false)}
          title={confirm.title}
          footer={
            <>
              <Button variant="secondary" onClick={() => setOpen(false)}>
                닫기
              </Button>
              <Button variant={variant === "danger" ? "danger" : "primary"} busy={cmd.busy} onClick={go} data-testid={testid ? `${testid}-ok` : undefined}>
                {confirm.ok ?? "확인"}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-[0.88rem] text-ink-2">
            {confirm.body}
            <ErrorBox error={cmd.error} />
          </div>
        </Modal>
      )}
    </>
  );
}

/** 사유(또는 메모)가 필요한 명령 */
export function ReasonButton({ name, args, field = "reason", label = "사유", title, body, children, variant = "secondary", size = "md", icon, ok = "저장", done, onDone, min = 2, multiline = true, disabled, testid, extra }: { name: string; args: Record<string, unknown>; field?: string; label?: string; title: string; body?: ReactNode; children: ReactNode; variant?: Variant; size?: "sm" | "md" | "lg"; icon?: ReactNode; ok?: string; done?: string | ((r: unknown) => { tone: "ok" | "warn"; text: string }); onDone?: (r: unknown) => void; min?: number; multiline?: boolean; disabled?: boolean; testid?: string; extra?: (v: Record<string, unknown>, set: (p: Record<string, unknown>) => void) => ReactNode }) {
  const cmd = useCommand();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [more, setMore] = useState<Record<string, unknown>>({});
  async function go() {
    const r = await cmd.run(name, { ...args, ...more, [field]: text.trim() });
    if (r !== null) {
      setOpen(false);
      setText("");
      setMore({});
      const d = typeof done === "function" ? done(r) : done ? { tone: "ok" as const, text: done } : null;
      if (d) toast(d.tone, d.text);
      onDone?.(r);
    }
  }
  return (
    <>
      {/* 되돌리기 어려운 일은 여는 버튼을 조용하게, 마지막 확인 버튼만 빨갛게 */}
      <Button variant={variant === "danger" ? "secondary" : variant} className={variant === "danger" ? "!text-bad" : undefined} size={size} icon={icon} disabled={disabled} onClick={() => setOpen(true)} data-testid={testid}>
        {children}
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={title}
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              닫기
            </Button>
            <Button variant={variant === "danger" ? "danger" : "primary"} busy={cmd.busy} disabled={text.trim().length < min} onClick={go} data-testid={testid ? `${testid}-ok` : undefined}>
              {ok}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {body && <div className="text-[0.86rem] text-ink-2">{body}</div>}
          {extra?.(more, (p) => setMore((m) => ({ ...m, ...p })))}
          <Field label={label} required={min > 0} htmlFor={`reason-${name}`} hint={min > 0 ? `${min}자 이상 · 기록(감사 로그)에 남습니다` : undefined}>
            {multiline ? <Textarea id={`reason-${name}`} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} data-autofocus data-testid={testid ? `${testid}-text` : undefined} /> : <Input id={`reason-${name}`} value={text} onChange={(e) => setText(e.target.value)} data-autofocus data-testid={testid ? `${testid}-text` : undefined} />}
          </Field>
          <ErrorBox error={cmd.error} />
        </div>
      </Modal>
    </>
  );
}
