"use client";
/**
 * 보기 방식 공통 부품 (v5.1 §2 — 기본 보기 / 간편하게 보기)
 * - ViewToggle: 화면 상단·설정에서 바꾸는 전환 (현재 상태를 글자로 표시)
 * - Disclose: 간편 보기에서는 접힌 '더 보기'로, 기본 보기에서는 그대로 펼쳐 보여준다 (같은 내용·같은 기능)
 * - StepBar: 업무의 현재 단계 · 남은 단계
 * 중요한 경고·필수 고지·권한·실제/데모 구분은 Disclose 안에 넣지 않는다.
 */
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { ChevronDown, LayoutList, Leaf } from "lucide-react";
import { useView } from "@/lib/client/view";
import { cx } from "@/components/ui/ui";

/**
 * 보기 방식 전환 (v5.2 Q22 색상 구분) — 기본 보기: 은은한 블루 · 간편하게 보기: 민트·틸
 * 선택 상태는 색만으로 알리지 않는다: 바탕색 + 네 면 2px 테두리(ring · 트랙 대비 3:1 이상) + 굵은 글씨 + aria-checked · ←/→ 키로 바꾸기
 * 간편 아이콘은 AI 버튼(반짝이)과 헷갈리지 않는 잎 모양
 */
const VIEW_STYLE = {
  standard: { on: "bg-[var(--view-std-bg)] text-[var(--view-std-ink)] ring-2 ring-inset ring-[var(--view-std-ring)] font-bold", icon: "text-[var(--view-std-ink)]" },
  simple: { on: "bg-[var(--view-simple-bg)] text-[var(--view-simple-ink)] ring-2 ring-inset ring-[var(--view-simple-ring)] font-bold", icon: "text-[var(--view-simple-ink)]" },
} as const;

export function ViewToggle({ compact, className }: { compact?: boolean; className?: string }) {
  const { view, setView } = useView();
  const items = [
    { id: "standard" as const, label: "기본 보기", short: "기본", Icon: LayoutList },
    { id: "simple" as const, label: "간편하게 보기", short: "간편", Icon: Leaf },
  ];
  // 표시 여부(hidden/sm:…)는 바깥 className으로만 — 안쪽 inline-flex가 hidden을 덮어쓰지 않게 감싼다
  return (
    <div className={cx("shrink-0", className)}>
      <div role="radiogroup" aria-label="보기 방식" className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#f0f1f4] p-0.5" data-testid="view-toggle">
        {items.map(({ id, label, short, Icon }) => {
          const on = view === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setView(id)}
              onKeyDown={(e) => {
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
                e.preventDefault();
                const next = id === "standard" ? "simple" : "standard";
                setView(next);
                (e.currentTarget.parentElement?.querySelector(`[data-testid="view-${next}"]`) as HTMLElement | null)?.focus();
              }}
              tabIndex={on ? 0 : -1}
              title={label}
              className={cx("hov press inline-flex h-11 items-center gap-1 whitespace-nowrap rounded-[10px] px-2.5 text-[0.76rem] lg:h-8", on ? VIEW_STYLE[id].on : "font-semibold text-ink-3 hover:text-ink")}
              data-testid={`view-${id}`}
              data-view-color={id}
            >
              <Icon size={14} aria-hidden className={VIEW_STYLE[id].icon} />
              {compact ? short : label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** 이 안의 Section은 접지 않는다 (이미 '더 보기'를 펼친 영역 안 — 두 번 펼치게 하지 않음) */
const OpenScope = createContext(false);
export const useOpenScope = () => useContext(OpenScope);
export function OpenSections({ children }: { children: ReactNode }) {
  return <OpenScope.Provider value>{children}</OpenScope.Provider>;
}

/**
 * 간편하게 보기에서 Section 접기 상태 — 기본 보기·핵심(primary)·펼친 영역 안은 항상 펼침
 * 투어·시연 대상(names)이면 revealTarget으로 자동으로 펼친다
 */
export function useFold(primary: boolean | undefined, names: (string | undefined)[]): { folded: boolean; open: () => void; close: () => void; canFold: boolean } {
  const { simple } = useView();
  const scoped = useOpenScope();
  const [open, setOpen] = useState(false);
  const key = names.filter(Boolean).join("|");
  useEffect(() => {
    if (!key) return;
    const list = key.split("|");
    const on = (e: Event) => {
      if (list.includes(String((e as CustomEvent).detail))) setOpen(true);
    };
    window.addEventListener("hb:reveal", on);
    return () => window.removeEventListener("hb:reveal", on);
  }, [key]);
  const canFold = simple && !primary && !scoped;
  return { folded: canFold && !open, open: () => setOpen(true), close: () => setOpen(false), canFold };
}

/** 안내 투어·시연 코스가 강조할 대상이 접힌 영역 안에 있으면 먼저 펼친다 */
export function revealTarget(target: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("hb:reveal", { detail: target }));
}

/**
 * 간편 보기: 제목 버튼(무엇을 보여주는지 + 건수) → 눌러야 펼침 · 기본 보기: 처음부터 펼침
 * forceOpen: 이 화면에서 반드시 보여야 하는 내용이면 간편 보기에서도 펼친다
 * reveals: 이 영역 안의 투어·시연 대상 이름 (revealTarget으로 펼침)
 */
export function Disclose({ label, hint, count, children, testid, forceOpen, reveals, navLabel }: { label: string; hint?: string; count?: number; children: ReactNode; testid?: string; forceOpen?: boolean; reveals?: string[]; /** 접혀 있을 때 화면 목차에 쓸 이름 (펼치면 안쪽 Section 이름이 목차에 나온다) */ navLabel?: string }) {
  const { simple } = useView();
  const [open, setOpen] = useState(false);
  const id = useId();
  const key = reveals?.join("|") ?? "";
  useEffect(() => {
    if (!key) return;
    const names = key.split("|");
    const on = (e: Event) => {
      if (names.includes(String((e as CustomEvent).detail))) setOpen(true);
    };
    window.addEventListener("hb:reveal", on);
    return () => window.removeEventListener("hb:reveal", on);
  }, [key]);
  if (!simple || forceOpen) return <>{children}</>;
  return (
    <div data-testid={testid} data-nav-label={open ? undefined : (navLabel ?? label.replace(/ 보기$/, ""))}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="hov press flex min-h-[48px] w-full items-center justify-between gap-3 rounded-[var(--radius-card)] border border-line bg-surface px-4 py-3 text-left"
        data-testid={testid ? `${testid}-toggle` : undefined}
      >
        <span className="min-w-0">
          <span className="block text-[0.92rem] font-semibold text-ink">
            {label}
            {count !== undefined && <span className="num ml-1.5 text-ink-3">{count}건</span>}
          </span>
          {hint && <span className="mt-0.5 block text-[0.76rem] text-ink-3">{hint}</span>}
        </span>
        <ChevronDown size={18} aria-hidden className={cx("shrink-0 text-ink-3 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div id={id} className="mt-3 space-y-5">
          <OpenSections>{children}</OpenSections>
        </div>
      )}
    </div>
  );
}

/** 기본 보기에만 / 간편 보기에만 보이는 부분 (내용은 다른 쪽에서도 Disclose·상세로 갈 수 있어야 한다) */
export function StandardOnly({ children }: { children: ReactNode }) {
  const { simple } = useView();
  return simple ? null : <>{children}</>;
}
export function SimpleOnly({ children }: { children: ReactNode }) {
  const { simple } = useView();
  return simple ? <>{children}</> : null;
}

/** 업무 진행 단계 — 지난 단계 · 현재 단계(강조) · 남은 단계 (색만으로 구분하지 않고 글자로도 표시) */
export function StepBar({ steps, current, label = "진행 단계", testid }: { steps: string[]; current: number; label?: string; testid?: string }) {
  return (
    <nav aria-label={label} data-testid={testid}>
      <ol className="flex flex-wrap items-center gap-1.5 text-[0.76rem]">
        {steps.map((s, i) => {
          const state = i < current ? "done" : i === current ? "now" : "next";
          return (
            <li key={s} className="flex items-center gap-1.5">
              <span
                aria-current={state === "now" ? "step" : undefined}
                className={cx("rounded-full border px-2.5 py-1 font-semibold", state === "now" ? "border-[var(--t-active)] bg-active-soft text-tink" : state === "done" ? "border-line bg-surface-2 text-ink-2" : "border-line bg-surface text-ink-3")}
              >
                {state === "done" ? "✓ " : state === "now" ? "● " : ""}
                {s}
              </span>
              {i < steps.length - 1 && <span aria-hidden className="text-ink-3">›</span>}
            </li>
          );
        })}
      </ol>
      <p className="sr-only">
        {steps.length}단계 중 {current + 1}단계: {steps[current]}
      </p>
    </nav>
  );
}
