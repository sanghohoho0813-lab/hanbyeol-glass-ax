"use client";
/**
 * 모달·서랍·하단 시트 · 알림(토스트)
 * 닫힐 때 반드시: 배경 제거 · 스크롤 잠금 해제 · 포인터 복구 · 포커스를 연 버튼으로 복귀 · ESC 닫기 · 경로 이동 시 정리
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import { X, CheckCircle2, AlertTriangle, Info } from "lucide-react";
import { cx } from "./ui";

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

export function useOverlay(open: boolean, onClose: () => void) {
  const pathname = usePathname();
  const first = useRef(pathname);
  const prevFocus = useRef<HTMLElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    prevFocus.current = document.activeElement as HTMLElement | null;
    lockScroll();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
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
    setTimeout(() => panel.current?.querySelector<HTMLElement>("[data-autofocus], input, select, textarea, button")?.focus(), 30);
    return () => {
      document.removeEventListener("keydown", key);
      unlockScroll();
      prevFocus.current?.focus?.();
    };
  }, [open, onClose]);
  // 경로가 바뀌면 닫는다 (브라우저 뒤로가기 포함)
  useEffect(() => {
    if (open && pathname !== first.current) onClose();
    first.current = pathname;
  }, [pathname, open, onClose]);
  return panel;
}

export function Modal({ open, onClose, title, children, footer, wide, testid }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean; testid?: string }) {
  const panel = useOverlay(open, onClose);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center" data-testid={testid ?? "modal"}>
      <div className="fade absolute inset-0 bg-[#0b0f14]/45" onClick={onClose} aria-hidden data-testid="modal-backdrop" />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} className={cx("sheet-in relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-[22px] bg-surface shadow-2xl sm:rounded-[22px]", wide ? "sm:max-w-4xl" : "sm:max-w-lg")}>
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 className="text-[1.02rem] font-bold">{title}</h2>
          <button type="button" onClick={onClose} className="hov press -mr-2 inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-3 hover:bg-[#eef0f3] hover:text-ink sm:mr-0 sm:h-9 sm:w-9" aria-label="닫기" data-testid="overlay-close">
            <X size={20} />
          </button>
        </div>
        {/* 창은 본문 밖에 그려져서 본문 폭을 보는 표 규칙(tbl-cards 등)이 닿지 않는다 → 휴대폰에서는 창도 같은 기준을 갖게 한다 */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 max-sm:@container/main">{children}</div>
        {footer && <div className="safe-b flex flex-wrap justify-end gap-2 border-t border-line bg-surface-2 px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Drawer({ open, onClose, title, children, side = "right", testid, wide, action }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; side?: "right" | "left"; testid?: string; wide?: boolean; action?: ReactNode }) {
  const panel = useOverlay(open, onClose);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[55]" data-testid={testid ?? "drawer"}>
      <div className="fade absolute inset-0 bg-[#0b0f14]/40" onClick={onClose} aria-hidden data-testid="drawer-backdrop" />
      <div ref={panel} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} className={cx("drawer-in absolute top-0 flex h-full flex-col bg-surface shadow-2xl", wide ? "w-[min(94vw,430px)]" : "w-[min(88vw,340px)]", side === "right" ? "right-0" : "left-0")} data-side={side}>
        <div className="flex items-center gap-1 border-b border-line px-4 py-3">
          <h2 className="mr-auto text-[1rem] font-bold">{title}</h2>
          {action}
          <button type="button" onClick={onClose} className="hov press -mr-2 inline-flex h-11 w-11 items-center justify-center rounded-xl text-ink-3 hover:bg-[#eef0f3]" aria-label="닫기" data-testid="drawer-close">
            <X size={20} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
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
