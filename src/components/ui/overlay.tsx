"use client";
/**
 * 모달·서랍·하단 시트 · 알림(토스트)
 * 닫힐 때 반드시: 배경 제거 · 스크롤 잠금 해제 · 포인터 복구 · 포커스를 연 버튼으로 복귀 · ESC 닫기 · 경로 이동 시 정리
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type FocusEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { X, CheckCircle2, AlertTriangle, Info } from "lucide-react";
import { Button, cx } from "./ui";

let openCount = 0;
function lockScroll() {
  openCount++;
  if (openCount === 1) {
    document.body.dataset.scrollY = String(window.scrollY);
    document.body.style.overflow = "hidden";
  }
}
function unlockScroll() {
  openCount = Math.max(0, openCount - 1);
  if (openCount === 0) {
    document.body.style.overflow = "";
    document.body.style.pointerEvents = "";
  }
}

/** onDismiss: Esc로 닫을 때 (입력하던 내용이 있으면 먼저 묻는 창이 따로 넘긴다) · 화면 이동은 언제나 onClose */
export function useOverlay(open: boolean, onClose: () => void, onDismiss: () => void = onClose) {
  const pathname = usePathname();
  const first = useRef(pathname);
  const prevFocus = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  // 부르는 쪽은 대개 onClose={() => setOpen(false)}처럼 그릴 때마다 새 함수를 넘긴다. 아래 효과가 그 함수에 매이면
  // 글자를 하나 칠 때마다 창을 다시 연 것처럼 되어 커서가 입력칸에서 빠지고, '12'를 쳐도 '1'만 들어간다 → 최신 함수는 ref로 본다
  const close = useRef(onClose);
  const dismiss = useRef(onDismiss);
  useEffect(() => {
    close.current = onClose;
    dismiss.current = onDismiss;
  });
  useEffect(() => {
    if (!open) return;
    prevFocus.current = document.activeElement as HTMLElement | null;
    lockScroll();
    const key = (e: KeyboardEvent) => {
      // 한글 조합 중의 Esc는 글자 조합을 끝내는 키다 — 창을 닫지 않는다
      if (e.key === "Escape" && !e.isComposing) {
        e.stopPropagation();
        dismiss.current();
      }
      if (e.key === "Tab" && panel.current) {
        const f = panel.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
        if (!f.length) return;
        const a = f[0];
        const b = f[f.length - 1];
        if (e.shiftKey && document.activeElement === a) {
          e.preventDefault();
          b.focus();
        } else if (!e.shiftKey && document.activeElement === b) {
          e.preventDefault();
          a.focus();
        }
      }
    };
    document.addEventListener("keydown", key);
    // 처음 커서: PC는 첫 입력칸(바로 칠 수 있게) · 손가락으로 쓰는 기기는 자판이 창을 가리지 않게 창의 첫 버튼
    const start = setTimeout(() => {
      const p = panel.current;
      if (!p || p.contains(document.activeElement)) return;
      const touch = window.matchMedia("(pointer: coarse)").matches;
      const fields = "input:not([disabled]):not([type=checkbox]):not([type=radio]):not([type=file]), select:not([disabled]), textarea:not([disabled])";
      (p.querySelector<HTMLElement>("[data-autofocus]") ?? (touch ? null : p.querySelector<HTMLElement>(fields)) ?? p.querySelector<HTMLElement>("button, a[href]"))?.focus();
    }, 30);
    return () => {
      clearTimeout(start);
      document.removeEventListener("keydown", key);
      unlockScroll();
      prevFocus.current?.focus?.();
    };
  }, [open]);
  // 경로가 바뀌면 닫는다 (브라우저 뒤로가기 포함)
  useEffect(() => {
    if (open && pathname !== first.current) close.current();
    first.current = pathname;
  }, [pathname, open]);
  return panel;
}

type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const isField = (t: EventTarget): t is Field => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
const valueOf = (f: Field) => (f instanceof HTMLInputElement && (f.type === "checkbox" || f.type === "radio") ? String(f.checked) : f.value);

/**
 * 입력하던 내용이 있으면 바깥 누르기·Esc·닫기(X)로 바로 닫지 않고 먼저 묻는다 (현장에서 장갑 낀 손으로 바깥을 스쳐도 적던 것이 사라지지 않게).
 * 처음 값과 달라진 칸이 남아 있을 때만 묻는다 → 보내고 비워진 칸·찾기 칸(type=search)은 묻지 않는다. 저장이 끝나 닫히는 것은 그대로 닫힌다.
 */
function useGuarded(open: boolean, onClose: () => void, sticky?: boolean) {
  const [ask, setAsk] = useState(false);
  const before = useRef(new Map<Field, string>());
  const last = useRef<Field | null>(null);
  const panel = useOverlay(open, onClose, () => (ask ? keep() : sticky ? undefined : request()));
  useEffect(() => {
    if (open) return;
    before.current.clear();
    last.current = null;
    setAsk(false);
  }, [open]);
  const changed = () => [...before.current].some(([f, v]) => f.isConnected && valueOf(f) !== v);
  function request() {
    if (changed()) setAsk(true);
    else onClose();
  }
  function keep() {
    setAsk(false);
    last.current?.focus();
  }
  const watch = {
    onFocusCapture: (e: FocusEvent<HTMLDivElement>) => {
      const t = e.target;
      if (!isField(t) || t.type === "search" || !panel.current?.contains(t)) return;
      last.current = t;
      if (!before.current.has(t)) before.current.set(t, valueOf(t));
    },
  };
  return { panel, ask, request, keep, watch };
}

function AskClose({ keep, close }: { keep: () => void; close: () => void }) {
  return (
    <div className="safe-b flex flex-wrap items-center justify-end gap-2 border-t border-line bg-warn-soft px-5 py-3" role="alert" data-testid="overlay-ask">
      <p className="mr-auto text-[0.88rem] font-semibold text-ink">적던 내용이 있습니다. 닫으면 사라집니다.</p>
      <Button variant="secondary" onClick={close} data-testid="overlay-ask-close">
        지우고 닫기
      </Button>
      <Button onClick={keep} autoFocus data-testid="overlay-ask-keep">
        계속 적기
      </Button>
    </div>
  );
}

/** sticky: 바깥 누르기·Esc로는 닫히지 않는다 (한 번만 보여 주는 임시 비밀번호처럼 잘못 닫으면 되돌릴 수 없는 창) */
export function Modal({ open, onClose, title, children, footer, wide, testid, sticky }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean; testid?: string; sticky?: boolean }) {
  const { panel, ask, request, keep, watch } = useGuarded(open, onClose, sticky);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" data-testid={testid ?? "modal"}>
      <div className="fade absolute inset-0 bg-[#0b0f14]/45" onClick={sticky ? undefined : request} aria-hidden data-testid="modal-backdrop" />
      <div ref={panel} {...watch} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} className={cx("sheet-in relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[22px] bg-surface shadow-2xl sm:rounded-[22px]", wide ? "sm:max-w-4xl" : "sm:max-w-lg")}>
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="text-[1.02rem] font-bold">{title}</h2>
          <button type="button" onClick={request} className="hov press -mr-2 inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-3 hover:bg-[#eef0f3] hover:text-ink sm:mr-0 sm:h-9 sm:w-9" aria-label="닫기" data-testid="overlay-close">
            <X size={20} />
          </button>
        </div>
        {/* 창은 본문 밖에 그려져서 본문 폭을 보는 표 규칙(tbl-cards 등)이 닿지 않는다 → 휴대폰에서는 창도 같은 기준을 갖게 한다 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 max-sm:@container/main">{children}</div>
        {ask && <AskClose keep={keep} close={onClose} />}
        {footer && !ask && <div className="safe-b flex flex-wrap justify-end gap-2 border-t border-line bg-surface-2 px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, children, side = "right", testid, wide, action }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; side?: "right" | "left"; testid?: string; wide?: boolean; action?: ReactNode }) {
  const { panel, ask, request, keep, watch } = useGuarded(open, onClose);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[55]" data-testid={testid ?? "drawer"}>
      <div className="fade absolute inset-0 bg-[#0b0f14]/40" onClick={request} aria-hidden data-testid="drawer-backdrop" />
      <div ref={panel} {...watch} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} className={cx("drawer-in absolute top-0 flex h-full flex-col bg-surface shadow-2xl", wide ? "w-[min(94vw,430px)]" : "w-[min(88vw,340px)]", side === "right" ? "right-0" : "left-0")} data-side={side}>
        <div className="flex items-center gap-1 border-b border-line px-4 py-3">
          <h2 className="mr-auto text-[1rem] font-bold">{title}</h2>
          {action}
          <button type="button" onClick={request} className="hov press -mr-2 inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-3 hover:bg-[#eef0f3]" aria-label="닫기" data-testid="drawer-close">
            <X size={20} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {ask && <AskClose keep={keep} close={onClose} />}
      </div>
    </div>,
    document.body,
  );
}

// ─────────────── 토스트 ───────────────

type ToastT = { id: number; tone: "ok" | "warn" | "info" | "bad"; text: string };
const ToastCtx = createContext<(tone: ToastT["tone"], text: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<ToastT[]>([]);
  const push = useCallback((tone: ToastT["tone"], text: string) => {
    const id = Date.now() + Math.random();
    setList((l) => [...l.slice(-3), { id, tone, text }]);
    setTimeout(() => setList((l) => l.filter((t) => t.id !== id)), Math.min(12_000, Math.max(tone === "bad" ? 6500 : 3800, text.length * 90))); // 긴 안내는 읽을 시간만큼
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4 sm:bottom-6" aria-live="polite">
        {list.map((t) => {
          const Icon = t.tone === "ok" ? CheckCircle2 : t.tone === "info" ? Info : AlertTriangle;
          return (
            <div key={t.id} className={cx("sheet-in pointer-events-auto flex max-w-md items-center gap-2 rounded-2xl px-4 py-3 text-[0.86rem] font-semibold text-white shadow-xl", t.tone === "ok" ? "bg-[#14301f]" : t.tone === "bad" ? "bg-[#5c1410]" : t.tone === "warn" ? "bg-[#4a2a05]" : "bg-[#17202b]")} role="status">
              <Icon size={18} aria-hidden /> {t.text}
            </div>
          );
        })}
      </div>
    </ToastCtx.Provider>
  );
}
