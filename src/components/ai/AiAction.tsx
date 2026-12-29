"use client";
/**
 * AI 버튼 · 결과 패널 (v5.1 §4.2)
 * - 보라색 버튼 + 기능 이름 ("AI 견적 분석" 등) · 결과 맨 위에 실제 작동 방식("규칙 기반 분석 · AI 연동 예정")
 * - 결과: TOP1 → 근거(출처) → 위험 → 부족한 데이터 → 다음 행동(화면 이동) → 초안(복사·적용) → 한계
 * - 가짜 생성 애니메이션 없음: 서버 계산이 끝나면 바로 보여준다 · 오래된 요청의 응답은 버린다
 */
import Link from "next/link";
import { useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Check, Copy, Info, Sparkles } from "lucide-react";
import { call } from "@/lib/client/api";
import { recordUsage } from "@/lib/client/data";
import { AI_ACTIONS, type AiActionId, type AiChoice, type AiMethod, type AiResult } from "@/lib/shared/aiRegistry";

const METHOD_LABEL: Record<AiMethod, string> = { RULE: "규칙", STATISTICAL: "통계 집계", OPTIMIZATION: "최적화 계산", TEMPLATE: "문장 틀" };
import { Modal } from "@/components/ui/overlay";
import { Button, ErrorBox, LoadingBlock, cx } from "@/components/ui/ui";

type Input = { use?: string; widthMm?: number; heightMm?: number };

export function useAi(actionId: AiActionId) {
  const [res, setRes] = useState<AiResult | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  async function run(targetId?: string, input?: Input) {
    const my = ++seq.current;
    setBusy(true);
    setErr(null);
    try {
      const r = await call<{ data: AiResult }>("/api/query", { json: { name: "ai.run", args: { actionId, targetId, input } } });
      if (my === seq.current) setRes(r.data);
    } catch (e) {
      if (my === seq.current) setErr(e as Error);
    } finally {
      if (my === seq.current) setBusy(false);
    }
  }
  return { res, err, busy, run, reset: () => setRes(null) };
}

/** 보라색 AI 버튼 — 누르면 결과 패널이 열리고 서버 분석을 실행한다 */
export function AiButton({ actionId, targetId, onApplyDraft, size = "md", className }: { actionId: AiActionId; targetId?: string; onApplyDraft?: (text: string) => void; size?: "sm" | "md"; className?: string }) {
  const def = AI_ACTIONS[actionId];
  const [open, setOpen] = useState(false);
  const ai = useAi(actionId);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void ai.run(targetId);
        }}
        className={cx("hov press inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-ai font-bold text-white hover:bg-ai-strong", size === "sm" ? "min-h-[36px] px-3 text-[0.8rem]" : "min-h-[44px] px-4 text-[0.88rem]", className)}
        title={`${def.label} — ${def.purpose}`}
        data-testid={`ai-${actionId}`}
      >
        <Sparkles size={size === "sm" ? 15 : 17} aria-hidden /> {def.label}
      </button>
      <AiResultModal open={open} onClose={() => setOpen(false)} actionId={actionId} ai={ai} onRetry={() => void ai.run(targetId)} onApplyDraft={onApplyDraft} />
    </>
  );
}

export function AiResultModal({ open, onClose, actionId, ai, onRetry, onApplyDraft, children }: { open: boolean; onClose: () => void; actionId: AiActionId; ai: ReturnType<typeof useAi>; onRetry: () => void; onApplyDraft?: (text: string) => void; children?: React.ReactNode }) {
  const def = AI_ACTIONS[actionId];
  return (
    <Modal open={open} onClose={onClose} title={def.label} wide testid="ai-panel">
      {children}
      {ai.busy && (
        <div aria-live="polite">
          <p className="mb-2 text-[0.8rem] text-ink-3">기록된 데이터를 분석하는 중…</p>
          <LoadingBlock rows={4} />
        </div>
      )}
      {ai.err && !ai.busy && (
        <div className="space-y-2">
          <ErrorBox error={ai.err} />
          <Button size="sm" variant="secondary" onClick={onRetry}>
            다시 실행
          </Button>
        </div>
      )}
      {ai.res && !ai.busy && <AiResultView r={ai.res} onApplyDraft={onApplyDraft} onDone={onClose} />}
    </Modal>
  );
}

export function AiResultView({ r, onApplyDraft, onDone }: { r: AiResult; onApplyDraft?: (text: string) => void; onDone?: () => void }) {
  const [copied, setCopied] = useState(false);
  const chose = (choice: AiChoice) => r.runId && recordUsage("ai.choose", { runId: r.runId, choice });
  return (
    <div className="space-y-4 text-[0.88rem]" data-testid="ai-result">
      {/* 실제 작동 방식 — 항상 맨 위 */}
      <p className="inline-flex flex-wrap items-center gap-1.5 rounded-full border border-ai-line bg-ai-soft px-3 py-1 text-[0.76rem] font-bold text-ai-strong" data-testid="ai-mode">
        <Sparkles size={14} aria-hidden /> {r.modeLabel}
        <span className="font-semibold text-ink-3">· {r.method.map((m) => METHOD_LABEL[m] ?? m).join("·")} · {r.version}{r.dataClass === "DEMO" ? " · 데모 데이터" : ""}</span>
      </p>

      {r.status === "NO_DATA" && !r.top ? (
        <div className="rounded-[var(--radius-card)] border border-line bg-surface-2 p-4">
          <p className="font-bold">{r.risks.length ? "새로 처리할 항목은 없지만 확인할 위험이 있습니다" : "분석할 데이터가 아직 없습니다"}</p>
          {r.missing.map((m) => (
            <p key={m} className="mt-1 text-ink-2">{m}</p>
          ))}
        </div>
      ) : (
        r.top && (
          <section aria-label="추천" className="rounded-[var(--radius-card)] border border-ai-line bg-ai-soft/60 p-4" data-testid="ai-top">
            <p className="text-[0.74rem] font-bold text-ai-strong">추천</p>
            <p className="mt-0.5 text-[1.05rem] font-extrabold leading-snug text-ink">{r.top.title}</p>
            <p className="mt-1 text-ink-2">{r.top.reason}</p>
          </section>
        )
      )}

      {r.reasons.length > 0 && (
        <section aria-label="근거">
          <h3 className="mb-1.5 text-[0.84rem] font-bold text-ink-2">왜 이렇게 판단했나요?</h3>
          <ul className="space-y-1.5">
            {r.reasons.map((x, i) => (
              <li key={i} className="rounded-xl border border-line px-3 py-2">
                <p className="text-ink">{x.text}</p>
                <p className="mt-0.5 text-[0.72rem] text-ink-3">근거 · {x.basis}</p>
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.risks.length > 0 && (
        <section aria-label="위험">
          <h3 className="mb-1.5 text-[0.84rem] font-bold text-bad">확인할 위험</h3>
          <ul className="space-y-1">
            {r.risks.map((x, i) => (
              <li key={i} className="flex gap-2 text-ink-2">
                <AlertTriangle size={16} className="mt-0.5 shrink-0 text-bad" aria-hidden /> {x}
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.missing.length > 0 && r.status !== "NO_DATA" && (
        <section aria-label="부족한 데이터">
          <h3 className="mb-1.5 text-[0.84rem] font-bold text-ink-2">부족한 데이터</h3>
          <ul className="space-y-1">
            {r.missing.map((x, i) => (
              <li key={i} className="flex gap-2 text-ink-2">
                <Info size={16} className="mt-0.5 shrink-0 text-info" aria-hidden /> {x}
              </li>
            ))}
          </ul>
        </section>
      )}

      {r.draft && (
        <section aria-label="초안">
          <h3 className="mb-1.5 text-[0.84rem] font-bold text-ink-2">{r.draft.label}</h3>
          <p className="whitespace-pre-wrap rounded-xl border border-line bg-surface-2 p-3 text-ink" data-testid="ai-draft">
            {r.draft.text}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              icon={copied ? <Check size={15} /> : <Copy size={15} />}
              onClick={() => {
                void navigator.clipboard?.writeText(r.draft!.text).then(() => (setCopied(true), chose("DRAFT_COPY")), () => setCopied(false));
              }}
            >
              {copied ? "복사했습니다" : "초안 복사"}
            </Button>
            {onApplyDraft && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  onApplyDraft(r.draft!.text);
                  chose("DRAFT_APPLY");
                  onDone?.();
                }}
                data-testid="ai-apply-draft"
              >
                입력칸에 넣기 (보내지 않음)
              </Button>
            )}
          </div>
        </section>
      )}

      {r.actions.length > 0 && (
        <section aria-label="다음 행동">
          <h3 className="mb-1.5 text-[0.84rem] font-bold text-ink-2">다음 행동</h3>
          <div className="flex flex-wrap gap-2">
            {r.actions.map((a) => (
              <Link key={a.label + a.route} href={a.route} onClick={() => (chose("NEXT"), onDone?.())} className="hov press inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-line px-3 text-[0.84rem] font-semibold text-ink hover:border-line-strong" data-testid="ai-next">
                {a.label} <ArrowRight size={15} aria-hidden />
              </Link>
            ))}
          </div>
        </section>
      )}

      <section aria-label="한계와 출처" className="border-t border-line pt-3 text-[0.74rem] text-ink-3">
        <p>
          <b className="text-ink-2">사용한 데이터</b> · {r.sources.join(" · ") || "—"}
        </p>
        {r.limits.map((l, i) => (
          <p key={i} className="mt-0.5">
            {l}
          </p>
        ))}
      </section>
    </div>
  );
}
