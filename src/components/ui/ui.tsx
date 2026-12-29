"use client";
/** 기본 UI 부품 — 큰 글자·명확한 상태·모든 클릭 요소에 hover/pressed 피드백 */
import Link from "next/link";
import { forwardRef, useEffect, useRef, type ButtonHTMLAttributes, type ChangeEvent, type FocusEvent, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes, type WheelEvent } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, OctagonX, RefreshCw } from "lucide-react";
import type { ApiError } from "@/lib/client/api";

export const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");

type Variant = "primary" | "secondary" | "ghost" | "danger" | "soft";
const VAR: Record<Variant, string> = {
  primary: "bg-cta text-white hover:brightness-110 shadow-sm",
  secondary: "bg-surface text-ink border border-line-strong hover:bg-surface-2 hover:border-ink-3",
  ghost: "text-ink-2 hover:bg-[#eef0f3]",
  danger: "bg-bad text-white hover:brightness-110",
  soft: "bg-active-soft text-tink hover:brightness-[0.97]",
};
const SIZE = { sm: "min-h-[44px] px-3 text-[0.82rem] rounded-xl gap-1.5", md: "h-11 px-4 text-[0.9rem] rounded-xl gap-2", lg: "h-13 px-6 text-[1rem] rounded-2xl gap-2" };

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: keyof typeof SIZE; busy?: boolean; icon?: ReactNode }>(function Button({ variant = "primary", size = "md", busy, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button ref={ref} className={cx("hov press inline-flex shrink-0 items-center justify-center whitespace-nowrap font-semibold disabled:cursor-not-allowed disabled:opacity-50", VAR[variant], SIZE[size], className)} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
});

export function LinkButton({ href, variant = "secondary", size = "md", icon, children, className, testid, label }: { href: string; variant?: Variant; size?: keyof typeof SIZE; icon?: ReactNode; children: ReactNode; className?: string; testid?: string; label?: string }) {
  return (
    <Link href={href} className={cx("hov press inline-flex shrink-0 items-center justify-center whitespace-nowrap font-semibold", VAR[variant], SIZE[size], className)} data-testid={testid} aria-label={label}>
      {icon}
      {children}
    </Link>
  );
}

export function Card({ children, className, lift, as: As = "section", ...rest }: { children: ReactNode; className?: string; lift?: boolean; as?: "section" | "div" | "article" } & Record<string, unknown>) {
  return (
    <As className={cx("rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-card)]", lift && "hov hov-lift", className)} {...rest}>
      {children}
    </As>
  );
}

export function CardHead({ title, sub, right, icon }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-2">
      <div className="flex min-w-0 items-start gap-2.5">
        {icon}
        <div className="min-w-0">
          <h2 className="text-[1.02rem] font-bold leading-snug text-ink">{title}</h2>
          {sub && <p className="mt-0.5 text-[0.8rem] text-ink-3">{sub}</p>}
        </div>
      </div>
      {right && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

const TONE = {
  neutral: "bg-[#eef0f3] text-ink-2",
  ok: "bg-ok-soft text-ok",
  warn: "bg-warn-soft text-warn",
  bad: "bg-bad-soft text-bad",
  info: "bg-info-soft text-info",
  theme: "bg-active-soft text-tink",
  dark: "bg-ink text-white",
};
export type Tone = keyof typeof TONE;
/** 상태 배지 — 짧은 글은 한 줄, 긴 글(12자 넘음)은 좁은 화면에서 단어 단위로 줄바꿈 (가로 넘침 방지) */
export function Badge({ tone = "neutral", children, className, title, wrap }: { tone?: Tone; children: ReactNode; className?: string; title?: string; wrap?: boolean }) {
  const textLen = (Array.isArray(children) ? children : [children]).reduce<number>((n, c) => n + (typeof c === "string" || typeof c === "number" ? String(c).length : 0), 0);
  const canWrap = wrap ?? textLen > 12;
  return (
    <span title={title} className={cx("inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-[0.74rem] font-semibold", canWrap ? "whitespace-normal break-keep leading-snug" : "whitespace-nowrap", TONE[tone], className)}>
      {children}
    </span>
  );
}

export function PageHead({ title, sub, right, kicker }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; kicker?: ReactNode }) {
  return (
    <header className="mb-5 flex flex-wrap items-end justify-between gap-3 rise">
      {/* 기준 폭: 제목만 있는 화면 16rem · 상세 화면(kicker: 상태·번호 줄) 26rem — 버튼이 많으면 제목을 짜부라뜨리지 않고 버튼이 아래 줄로 */}
      <div className={cx("min-w-0", kicker ? "flex-[1_1_26rem]" : "flex-[1_1_16rem]")}>
        {kicker && <div className="mb-1 text-[0.78rem] font-semibold tracking-wide text-ink-3">{kicker}</div>}
        {/* 휴대폰의 내부 AX는 상단 바가 같은 화면 이름을 이미 보여주므로 제목 줄을 겹쳐 쓰지 않는다 (globals.css · 읽어주기에는 그대로) */}
        <h1 className="page-h1 text-[1.45rem] font-extrabold leading-tight tracking-tight text-ink sm:text-[1.6rem] md:text-[1.75rem]" data-same={typeof title === "string" && !kicker ? "" : undefined}>
          {title}
        </h1>
        {sub && <p className="mt-1 max-w-3xl break-keep text-[0.82rem] text-ink-3 @2xl/main:text-[0.9rem]">{sub}</p>}
      </div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </header>
  );
}

export function Stat({ label, value, sub, tone, onClick, href, icon, testid }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: Tone; onClick?: () => void; href?: string; icon?: ReactNode; testid?: string }) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <span className="text-[0.8rem] font-semibold text-ink-3">{label}</span>
        {icon}
      </div>
      <div className={cx("num mt-1.5 break-keep text-[clamp(1.25rem,17cqi,1.75rem)] font-extrabold leading-none tracking-tight", tone === "bad" ? "text-bad" : tone === "warn" ? "text-warn" : tone === "ok" ? "text-ok" : "text-ink")}>{value}</div>
      {sub && <div className="mt-1.5 text-[0.76rem] text-ink-3">{sub}</div>}
    </>
  );
  // 버튼은 내용을 가운데로 모으므로 위에서부터 채운다 (옆 카드와 숫자 줄이 맞게)
  const cls = "@container flex min-w-0 flex-col items-stretch justify-start rounded-[var(--radius-card)] border border-line bg-surface p-4 text-left shadow-[var(--shadow-card)]";
  if (href)
    return (
      <Link href={href} className={cx(cls, "hov hov-lift press")} data-testid={testid}>
        {body}
      </Link>
    );
  if (onClick)
    return (
      <button type="button" onClick={onClick} className={cx(cls, "hov hov-lift press w-full")} data-testid={testid}>
        {body}
      </button>
    );
  return (
    <div className={cls} data-testid={testid}>
      {body}
    </div>
  );
}

export function Empty({ title, sub, action, icon }: { title: string; sub?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon && <div className="text-ink-3">{icon}</div>}
      <p className="text-[0.95rem] font-semibold text-ink-2">{title}</p>
      {sub && <p className="max-w-md text-[0.82rem] text-ink-3">{sub}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Skeleton({ h = 18, w = "100%", className }: { h?: number; w?: number | string; className?: string }) {
  return <div className={cx("skeleton", className)} style={{ height: h, width: w }} aria-hidden />;
}

export function LoadingBlock({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3 p-5" role="status" aria-label="불러오는 중">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} h={i === 0 ? 26 : 18} w={i === 0 ? "40%" : `${90 - i * 8}%`} />
      ))}
    </div>
  );
}

export function ErrorBox({ error, retry }: { error: ApiError | Error | null | undefined; retry?: () => void }) {
  // 긴 폼에서 저장이 거부됐을 때 이유가 화면 밖에 있으면 '버튼이 안 눌린다'로 보인다 → 안내가 보이는 곳까지 옮긴다
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) ref.current?.scrollIntoView({ block: "nearest" });
  }, [error]);
  if (!error) return null;
  return (
    <div ref={ref} role="alert" className="flex scroll-my-4 items-start gap-2.5 rounded-xl border border-bad/30 bg-bad-soft px-4 py-3 text-[0.86rem] text-bad">
      <OctagonX size={18} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{error.message}</p>
        {(error as ApiError).code === "VERSION_CONFLICT" && <p className="mt-0.5 text-[0.78rem]">최신 내용을 다시 불러왔습니다. 확인 후 다시 저장해주세요.</p>}
        {(error as ApiError).network && <p className="mt-0.5 text-[0.78rem]">입력한 내용은 이 기기에 보관되어 있습니다. 연결 후 다시 시도하세요.</p>}
      </div>
      {retry && (
        <button type="button" onClick={retry} className="hov press inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold hover:bg-white/60">
          <RefreshCw size={14} aria-hidden /> 다시 시도
        </button>
      )}
    </div>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "warn" | "ok" | "bad"; title?: ReactNode; children?: ReactNode }) {
  const Icon = tone === "ok" ? CheckCircle2 : tone === "warn" ? AlertTriangle : tone === "bad" ? OctagonX : Info;
  const cls = tone === "ok" ? "border-ok/25 bg-ok-soft text-ok" : tone === "warn" ? "border-warn/25 bg-warn-soft text-warn" : tone === "bad" ? "border-bad/25 bg-bad-soft text-bad" : "border-info/20 bg-info-soft text-info";
  return (
    <div className={cx("flex items-start gap-2.5 rounded-xl border px-4 py-3 text-[0.84rem]", cls)}>
      <Icon size={18} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0 text-ink-2">
        {title && <p className={cx("font-semibold", tone === "ok" ? "text-ok" : tone === "warn" ? "text-warn" : tone === "bad" ? "text-bad" : "text-info")}>{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function Field({ label, hint, error, children, required, htmlFor }: { label: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; required?: boolean; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[0.82rem] font-semibold text-ink-2">
        {label}
        {required && <span className="ml-0.5 text-bad">*</span>}
      </label>
      {children}
      {error ? <p className="text-[0.76rem] font-semibold text-bad">{error}</p> : hint ? <p className="text-[0.76rem] text-ink-3">{hint}</p> : null}
    </div>
  );
}

const inputCls = "h-11 rounded-xl border border-line-strong bg-surface px-3 text-[0.92rem] text-ink placeholder:text-[#9aa3ad] hov focus:border-active focus:outline-none focus:ring-3 focus:ring-active-soft disabled:bg-surface-2";
/** 너비 클래스(w-…)를 주면 기본 w-full 대신 그 값을 쓴다 */
const widthOf = (c?: string) => (c && /(^|\s)(w-|max-w-full)/.test(c) ? "" : "w-full");
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  const prev = useRef("");
  // 숫자 칸: 누르면 들어 있던 값이 통째로 선택된다 (0이 있는 칸에 2를 쳐서 20·02가 되지 않게) · 휴대폰은 숫자 자판
  // 마우스 휠로 창을 내리다가 수량·단가가 몰래 바뀌지 않게, 휠이 닿으면 칸에서 빠져나온다
  const num =
    p.type === "number"
      ? {
          inputMode: p.inputMode ?? (p.step ? ("decimal" as const) : ("numeric" as const)),
          onFocus: (e: FocusEvent<HTMLInputElement>) => {
            prev.current = e.currentTarget.value;
            e.currentTarget.select();
          },
          // 0만 있던 칸에 5를 치면 '05'가 아니라 5로. 그때만이다 — 100000의 첫 자리를 고치는 중간값 '00000'까지 줄이면 200000이 2가 된다
          onChange: (e: ChangeEvent<HTMLInputElement>) => {
            const el = e.currentTarget;
            if (prev.current === "0" && /^0\d$/.test(el.value)) el.value = el.value.slice(1);
            prev.current = el.value;
            p.onChange?.(e);
          },
          onWheel: (e: WheelEvent<HTMLInputElement>) => e.currentTarget.blur(),
        }
      : {};
  return <input ref={ref} className={cx(inputCls, widthOf(className), className)} {...p} {...num} />;
});
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...p }, ref) {
  return (
    <select ref={ref} className={cx(inputCls, widthOf(className), "pr-8", className)} {...p}>
      {children}
    </select>
  );
});
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} className={cx(inputCls, widthOf(className), "h-auto min-h-[88px] py-2.5 leading-relaxed", className)} {...p} />;
});

export function Toggle({ checked, onChange, label, id }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; id?: string }) {
  return (
    <label htmlFor={id} className="hov inline-flex min-h-[44px] cursor-pointer select-none items-center gap-2.5 rounded-xl px-1 py-1 text-[0.86rem] text-ink-2">
      <span className={cx("relative inline-block h-6 w-11 rounded-full transition-colors", checked ? "bg-cta" : "bg-line-strong")}>
        <span className={cx("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", checked ? "left-[22px]" : "left-0.5")} />
      </span>
      <input id={id} type="checkbox" className="sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function Tabs<T extends string>({ value, onChange, items, className }: { value: T; onChange: (v: T) => void; items: { id: T; label: ReactNode; count?: number }[]; className?: string }) {
  const box = useRef<HTMLDivElement>(null);
  // 건수는 나중에 도착해 탭 폭을 바꾼다 — 그때도 고른 탭이 잘리지 않게 다시 맞춘다
  const widths = items.map((i) => i.count ?? "").join();
  // 좁은 화면에서 고른 탭이 가려져 있으면 보이는 곳으로 (화면 전체는 움직이지 않는다)
  useEffect(() => {
    const el = box.current;
    const on = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!el || !on || el.scrollWidth <= el.clientWidth) return;
    el.scrollLeft = on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
  }, [value, widths]);
  return (
    <div ref={box} role="tablist" className={cx("relative flex max-w-full gap-1 overflow-x-auto rounded-2xl bg-[#eceef2] p-1", className)}>
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          role="tab"
          aria-selected={value === it.id}
          onClick={() => onChange(it.id)}
          className={cx("hov press inline-flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl px-3.5 text-[0.84rem] font-semibold lg:h-9", value === it.id ? "bg-surface text-ink shadow-sm" : "text-ink-3 hover:text-ink")}
        >
          {it.label}
          {it.count !== undefined && it.count > 0 && <span className={cx("num rounded-full px-1.5 text-[0.7rem]", value === it.id ? "bg-active-soft text-tink" : "bg-white/70 text-ink-3")}>{it.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function KV({ items, cols = 2 }: { items: [ReactNode, ReactNode][]; cols?: 1 | 2 | 3 | 4 }) {
  return (
    <dl className={cx("grid gap-x-6 gap-y-3", cols === 1 ? "grid-cols-1" : cols === 2 ? "grid-cols-2" : cols === 3 ? "grid-cols-2 lg:grid-cols-3" : "grid-cols-2 lg:grid-cols-4")}>
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-[0.75rem] font-semibold text-ink-3">{k}</dt>
          <dd className="mt-0.5 text-[0.92rem] font-semibold text-ink wrap-any">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Meter({ value, max = 1, tone = "theme", label }: { value: number; max?: number; tone?: "theme" | "ok" | "warn" | "bad"; label?: string }) {
  const r = Math.max(0, Math.min(1, max ? value / max : 0));
  const color = tone === "ok" ? "bg-ok" : tone === "warn" ? "bg-warn" : tone === "bad" ? "bg-bad" : "bg-active";
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-[#e9ecf0]" role="meter" aria-valuenow={Math.round(r * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <div className={cx("grow-x h-full rounded-full", color)} style={{ width: `${r * 100}%` }} />
    </div>
  );
}

export function Spinner({ label = "불러오는 중" }: { label?: string }) {
  return (
    <span role="status" className="inline-flex items-center gap-2 text-[0.84rem] text-ink-3">
      <Loader2 size={16} className="animate-spin" aria-hidden /> {label}
    </span>
  );
}
