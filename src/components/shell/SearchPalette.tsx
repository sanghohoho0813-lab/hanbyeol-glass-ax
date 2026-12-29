"use client";
/**
 * 통합 검색 — PC: Ctrl/⌘+K 또는 상단 돋보기 · 휴대폰: 상단 돋보기 (전체 화면)
 * 번호·거래처·현장은 서버가 역할에 맞는 결과만 돌려주고, 메뉴 이름은 이 사용자에게 보이는 메뉴에서만 찾는다.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Building2, ClipboardList, CornerDownLeft, Factory, FileText, Flame, MessageSquare, Package, Search, Truck, X, type LucideIcon } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { textMatches } from "@/lib/shared/searchText";
import { useOverlay } from "@/components/ui/overlay";
import { ErrorBox, cx } from "@/components/ui/ui";

type HitKind = "case" | "order" | "customer" | "plan" | "load" | "shipment" | "invoice" | "inquiry";
interface Hit {
  kind: HitKind;
  id: string;
  title: string;
  sub: string;
  status: string | null;
  href: string;
}
export interface SearchPage {
  href: string;
  label: string;
  /** 같은 화면을 찾을 다른 말 */
  words?: string;
  icon: LucideIcon;
}
interface Row {
  key: string;
  icon: LucideIcon;
  title: string;
  sub?: string;
  status?: string | null;
  href: string;
}

const KIND: Record<HitKind, { label: string; icon: LucideIcon }> = {
  customer: { label: "거래처", icon: Building2 },
  order: { label: "주문", icon: Package },
  case: { label: "견적 요청", icon: ClipboardList },
  plan: { label: "생산계획", icon: Factory },
  load: { label: "강화로 적재", icon: Flame },
  shipment: { label: "출하", icon: Truck },
  invoice: { label: "청구서", icon: FileText },
  inquiry: { label: "문의", icon: MessageSquare },
};

/** 입력이 멈춘 뒤에만 서버에 묻는다 */
function useDebounced(value: string, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function SearchButton({ onClick, compact }: { onClick: () => void; compact?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+K Meta+K"
      title="검색 (Ctrl+K)"
      className={cx("hov press inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl text-[0.8rem] font-semibold text-ink-2 hover:bg-[#eef0f3] lg:h-9 lg:min-w-9", !compact && "xl:border xl:border-line xl:px-2.5 xl:text-ink-3 xl:hover:border-line-strong xl:hover:bg-surface-2")}
      data-testid="search-open"
    >
      <Search size={18} aria-hidden />
      {/* 좁은 화면에서도 이름은 '검색' (화면 읽기 프로그램) — 보이는 글자와 이름을 같게 */}
      <span className={cx("sr-only", !compact && "xl:not-sr-only")}>검색</span>
      {!compact && (
        <span className="hidden items-center xl:inline-flex">
          <kbd className="hidden rounded-md border border-line bg-surface-2 px-1.5 text-[0.66rem] font-bold leading-5 text-ink-3 min-[1400px]:inline">Ctrl K</kbd>
        </span>
      )}
    </button>
  );
}

/** 상단 돋보기 + Ctrl/⌘+K + 검색창 */
export function GlobalSearch({ query, pages, mapHref, placeholder, hint, compact }: { query: "ax.search" | "portal.search"; pages: SearchPage[]; mapHref?: (h: string) => string; placeholder: string; hint: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  // 화면이 보이는 순간부터 듣는다 (느린 PC에서 그린 뒤 연결하는 사이에 누른 Ctrl+K를 놓치지 않게)
  useLayoutEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k") {
        // 다른 창(확인·입력)이 열려 있으면 그 위에 겹쳐 열지 않는다
        if (document.querySelector('[role="dialog"][aria-modal="true"]:not([data-search])')) return;
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <SearchButton onClick={() => setOpen(true)} compact={compact} />
      {open && <Palette onClose={close} query={query} pages={pages} mapHref={mapHref} placeholder={placeholder} hint={hint} />}
    </>
  );
}

function Palette({ onClose, query, pages, mapHref, placeholder, hint }: { onClose: () => void; query: string; pages: SearchPage[]; mapHref?: (h: string) => string; placeholder: string; hint: string }) {
  const panel = useOverlay(true, onClose);
  const router = useRouter();
  const id = useId();
  const [text, setText] = useState("");
  const [sel, setSel] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const typed = text.trim();
  const q = useDebounced(typed, 180);
  const ask = q.length >= 2;
  const r = useQuery<{ hits: Hit[] }>(ask ? query : null, { q: q.slice(0, 60) }, { poll: 120_000 });
  const settled = typed === q && (!ask || !!r.data || !!r.error);

  const groups = useMemo(() => {
    const out: { label: string; rows: Row[] }[] = [];
    const page = (p: SearchPage): Row => ({ key: `p-${p.href}`, icon: p.icon, title: p.label, href: p.href });
    if (!typed) return [{ label: "바로 가기", rows: pages.map(page) }];
    const hits = ask ? (r.data?.hits ?? []) : [];
    for (const kind of Object.keys(KIND) as HitKind[]) {
      const rows = hits.filter((h) => h.kind === kind).map((h): Row => ({ key: `${h.kind}-${h.id}`, icon: KIND[kind].icon, title: h.title, sub: h.sub, status: h.status, href: h.href }));
      if (rows.length) out.push({ label: KIND[kind].label, rows });
    }
    const found = pages.filter((p) => textMatches(`${p.label} ${p.words ?? ""}`, typed)).map(page);
    if (found.length) out.push({ label: "화면", rows: found });
    return out;
  }, [typed, ask, r.data, pages]);
  const flat = groups.flatMap((g) => g.rows);
  const at = Math.min(sel, Math.max(0, flat.length - 1));

  useEffect(() => {
    list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at]);

  const go = (row: Row | undefined) => {
    if (!row) return;
    onClose();
    router.push(mapHref ? mapHref(row.href) : row.href);
  };
  const onKey = (e: React.KeyboardEvent) => {
    // 한글 조합 중 Enter는 글자 확정 — 이동하지 않는다
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (flat.length) setSel((at + (e.key === "ArrowDown" ? 1 : flat.length - 1)) % flat.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (settled) go(flat[at]);
    }
  };

  let i = -1;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex justify-center sm:items-start sm:px-4 sm:pt-[10dvh]" data-testid="search-palette">
      <div className="fade absolute inset-0 hidden bg-[#0b0f14]/45 sm:block" onClick={onClose} aria-hidden data-testid="search-backdrop" />
      <div ref={panel} role="dialog" aria-modal="true" aria-label="통합 검색" data-search className="relative flex h-dvh w-full flex-col overflow-hidden bg-surface sm:h-auto sm:max-h-[76dvh] sm:max-w-[640px] sm:rounded-[22px] sm:shadow-2xl">
        <div data-search-row className="m-2 flex shrink-0 items-center gap-2 rounded-2xl border border-line-strong bg-surface-2 px-2 py-0.5 sm:m-3">
          <Search size={20} className="ml-1 shrink-0 text-ink-3" aria-hidden />
          <input
            data-autofocus
            type="search"
            role="combobox"
            aria-expanded={flat.length > 0}
            aria-controls={`${id}-list`}
            aria-activedescendant={flat.length ? `${id}-${at}` : undefined}
            aria-label="통합 검색"
            autoComplete="off"
            enterKeyHint="go"
            maxLength={60}
            value={text}
            placeholder={placeholder}
            onChange={(e) => (setText(e.target.value), setSel(0))}
            onKeyDown={onKey}
            className="h-11 min-w-0 flex-1 bg-transparent text-[1rem] font-semibold text-ink outline-none focus-visible:shadow-none focus-visible:outline-none placeholder:font-normal placeholder:text-ink-3 [&::-webkit-search-cancel-button]:hidden"
            data-testid="search-input"
          />
          <button type="button" onClick={onClose} className="hov press inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-3 hover:bg-[#eef0f3] hover:text-ink" aria-label="검색 닫기" data-testid="search-close">
            <X size={20} aria-hidden />
          </button>
        </div>
        <div ref={list} id={`${id}-list`} role="listbox" aria-label="검색 결과" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2">
          {typed.length === 1 && <Msg testid="search-short">두 글자 이상 입력하세요.</Msg>}
          {r.error && ask && <div className="p-3"><ErrorBox error={r.error} /></div>}
          {groups.map((g) => (
            <div key={g.label} role="group" aria-label={g.label} className="mb-1.5">
              <p className="px-2.5 pb-1 pt-1.5 text-[0.7rem] font-bold text-ink-3" aria-hidden>
                {g.label}
              </p>
              {g.rows.map((row) => {
                i += 1;
                const n = i;
                const Icon = row.icon;
                return (
                  <button
                    key={row.key}
                    id={`${id}-${n}`}
                    data-i={n}
                    type="button"
                    role="option"
                    aria-selected={n === at}
                    tabIndex={-1}
                    onMouseMove={() => n !== at && setSel(n)}
                    onClick={() => go(row)}
                    className={cx("press flex min-h-[48px] w-full items-center gap-3 rounded-xl px-2.5 py-1.5 text-left", n === at && "bg-active-soft")}
                    data-testid="search-hit"
                  >
                    <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-ink-2">
                      <Icon size={16} aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[0.88rem] font-bold text-ink">{row.title}</span>
                      {row.sub && <span className="block truncate text-[0.74rem] text-ink-3">{row.sub}</span>}
                    </span>
                    {row.status && <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-[0.7rem] font-semibold text-ink-2">{row.status}</span>}
                    <CornerDownLeft size={14} className={cx("hidden shrink-0 text-ink-3 sm:block", n !== at && "invisible")} aria-hidden />
                  </button>
                );
              })}
            </div>
          ))}
          {ask && !settled && !flat.length && <Msg testid="search-loading">찾는 중…</Msg>}
          {ask && settled && !r.error && !flat.length && (
            <Msg testid="search-empty">
              <b className="block text-ink">&lsquo;{typed}&rsquo; 결과가 없습니다</b>
              {hint}
            </Msg>
          )}
        </div>
        <p className="safe-b hidden shrink-0 border-t border-line bg-surface-2 px-4 py-2 text-[0.72rem] text-ink-3 sm:block">↑↓ 고르기 · Enter 열기 · Esc 닫기</p>
        <p className="sr-only" role="status">
          {ask && settled ? `검색 결과 ${flat.length}건` : ""}
        </p>
      </div>
    </div>,
    document.body,
  );
}

function Msg({ children, testid }: { children: ReactNode; testid: string }) {
  return (
    <p className="px-4 py-8 text-center text-[0.84rem] text-ink-3" data-testid={testid}>
      {children}
    </p>
  );
}
