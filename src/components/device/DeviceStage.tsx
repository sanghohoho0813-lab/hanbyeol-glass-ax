"use client";
/**
 * Device View — [PC] [Mobile] [PC+Mobile] (Unified v4.1)
 * - Mobile/PC+Mobile: 같은 앱·같은 주소를 실제 390px iframe으로 렌더 (?frame=mobile) — 같은 로그인(쿠키)·같은 서버 데이터
 * - PC ↔ Mobile 주소 양방향 동기화 (postMessage: origin·source 확인, 같은 주소 재전송 안 함 → 루프 방지)
 * - iframe 안에서는 Device View·데모 바·투어를 만들지 않는다 (재귀 미리보기 금지)
 * - 저장(명령) 후 화면 갱신은 BroadcastChannel로 양쪽에 전달 (data.ts)
 */
import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Link2, Smartphone } from "lucide-react";
import { setPrefs, usePrefs, type DeviceView } from "@/lib/client/prefs";
import { allowedViews, effectiveView, type View } from "@/lib/shared/deviceViews";
import { useSession } from "@/lib/client/session";
import { DemoBar } from "./DemoBar";
import { Tour } from "@/components/tour/Tour";
import { DemoCourse } from "@/components/tour/DemoCourse";
import { cx } from "@/components/ui/ui";

const MSG = "hb:route";
const AT = "hb:at";
const READY = "hb:ready";

interface DeviceCtx {
  inFrame: boolean;
  compact: boolean;
  mode: DeviceView;
  canSwitch: boolean;
  views?: View[];
}
const Ctx = createContext<DeviceCtx>({ inFrame: false, compact: false, mode: "pc", canSwitch: false });
export const useDevice = () => useContext(Ctx);

function isFrame(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top || new URLSearchParams(window.location.search).get("frame") === "mobile";
  } catch {
    return true;
  }
}

function useIsDesktop() {
  const [v, setV] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const on = () => !window.matchMedia("print").matches && setV(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return v;
}

/** 현재 주소 (경로 + 검색어, frame 표시는 제외) */
function useCurrentPath() {
  const p = usePathname();
  const sp = useSearchParams();
  const q = new URLSearchParams(sp?.toString() ?? "");
  q.delete("frame");
  const s = q.toString();
  return p + (s ? `?${s}` : "");
}

export function DeviceStage({ children }: { children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  const [frame, setFrame] = useState(false);
  const isDesktop = useIsDesktop();
  const prefs = usePrefs();
  const { mode: appMode, me } = useSession();
  useEffect(() => {
    setFrame(isFrame());
    setMounted(true);
  }, []);
  // 운영(live)에서는 역할별로 허용된 보기만 (PC+Mobile은 대표·사무실) — src/lib/shared/deviceViews.ts
  const views = allowedViews(appMode, me?.role);
  const canSwitch = mounted && !frame && isDesktop && views.length > 1;
  const mode: DeviceView = canSwitch ? effectiveView(prefs.deviceView, views) : "pc";

  if (mounted && frame)
    return (
      <Ctx.Provider value={{ inFrame: true, compact: false, mode: "pc", canSwitch: false }}>
        <Suspense>
          <FrameBridge />
        </Suspense>
        {children}
      </Ctx.Provider>
    );

  return (
    <Ctx.Provider value={{ inFrame: false, compact: mode === "dual", mode, canSwitch, views }}>
      {appMode === "demo" && mounted && <DemoBar />}
      {mounted && <Tour />}
      {appMode === "demo" && mounted && <DemoCourse />}
      {mode === "pc" && children}
      {mode === "mobile" && (
        <Suspense>
          <PhoneStage mode="mobile" />
        </Suspense>
      )}
      {mode === "dual" && (
        <div className="flex w-full min-w-0" data-testid="dual-view">
          <div className="min-w-0 flex-1 overflow-x-clip" style={{ contain: "layout paint" }}>
            {children}
          </div>
          <Suspense>
            <PhoneStage mode="dual" />
          </Suspense>
        </div>
      )}
    </Ctx.Provider>
  );
}

export function DeviceSwitch({ className, dark }: { className?: string; dark?: boolean }) {
  const prefs = usePrefs();
  const { canSwitch, views = [], mode } = useDevice();
  if (!canSwitch) return null;
  const items: { id: DeviceView; label: string; icon: ReactNode }[] = (
    [
      { id: "pc", label: "PC", icon: <MonitorIcon /> },
      { id: "mobile", label: "Mobile", icon: <Smartphone size={15} aria-hidden /> },
      { id: "dual", label: "PC+Mobile", icon: <DualIcon /> },
    ] as { id: DeviceView; label: string; icon: ReactNode }[]
  ).filter((it) => views.includes(it.id));
  return (
    <div role="group" aria-label="화면 보기" className={cx("inline-flex items-center gap-0.5 p-0.5", dark ? "rounded-lg bg-white/10" : "rounded-xl bg-[#eceef2]", className)} data-testid="device-switch">
      {items.map((it) => (
        <button
          key={it.id}
          type="button"
          onClick={() => setPrefs({ deviceView: it.id })}
          aria-pressed={mode === it.id}
          className={cx(
            "hov press inline-flex items-center gap-1.5 whitespace-nowrap font-bold",
            dark ? "h-7 rounded-md px-2 text-[0.74rem]" : "h-8 rounded-[10px] px-2.5 text-[0.76rem]",
            mode === it.id ? (dark ? "bg-white text-[#14171c]" : "bg-surface text-ink shadow-sm") : dark ? "text-[#d5dae1] hover:bg-white/10" : "text-ink-3 hover:text-ink",
          )}
          data-testid={`device-${it.id}`}
        >
          {it.icon}
          {it.label}
        </button>
      ))}
    </div>
  );
}

function MonitorIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="2" y="4" width="20" height="13" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </svg>
  );
}
function DualIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="2" y="5" width="13" height="10" rx="1.5" />
      <rect x="17" y="4" width="5.5" height="14" rx="1.2" />
      <path d="M6 19h5" />
    </svg>
  );
}

/** iframe 안: 내 주소 변화를 부모에 알리고, 부모가 보낸 주소로 이동 */
function FrameBridge() {
  const path = useCurrentPath();
  const router = useRouter();
  const fromParent = useRef<string | null>(null);
  const pathRef = useRef(path);
  pathRef.current = path;
  useEffect(() => {
    if (window.parent === window) return;
    if (fromParent.current === path) {
      fromParent.current = null;
      window.parent.postMessage({ type: AT, path }, window.location.origin);
      return;
    }
    window.parent.postMessage({ type: MSG, path }, window.location.origin);
  }, [path]);
  useEffect(() => {
    if (window.parent === window) return;
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const d = e.data as { type?: string; path?: string };
      if (d?.type !== MSG || typeof d.path !== "string" || !d.path.startsWith("/") || d.path.startsWith("//")) return;
      if (d.path === pathRef.current) return;
      fromParent.current = d.path;
      router.push(withFrame(d.path));
    };
    window.addEventListener("message", on);
    window.parent.postMessage({ type: READY, path: pathRef.current }, window.location.origin);
    return () => window.removeEventListener("message", on);
  }, [router]);
  return null;
}

function withFrame(path: string) {
  return path + (path.includes("?") ? "&" : "?") + "frame=mobile";
}

function PhoneStage({ mode }: { mode: "mobile" | "dual" }) {
  const path = useCurrentPath();
  const router = useRouter();
  const iframe = useRef<HTMLIFrameElement>(null);
  const framePath = useRef<string | null>(null);
  const fromFrame = useRef<string | null>(null);
  // iframe 주소는 처음 한 번만 (이후 이동은 메시지로 — 새로고침 없이)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const src = useMemo(() => withFrame(path), [mode]);
  const [shown, setShown] = useState(path);
  const post = useCallback((p: string) => iframe.current?.contentWindow?.postMessage({ type: MSG, path: p }, window.location.origin), []);
  // PC 주소 변화 → 모바일
  useEffect(() => {
    if (fromFrame.current === path) {
      fromFrame.current = null;
      return;
    }
    if (framePath.current && framePath.current !== path) post(path);
  }, [path, post]);
  // 모바일 주소 변화 → PC (dual일 때)
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || !iframe.current || e.source !== iframe.current.contentWindow) return;
      const d = e.data as { type?: string; path?: string };
      if (typeof d?.path !== "string" || !d.path.startsWith("/")) return;
      framePath.current = d.path;
      setShown(d.path);
      if (d.type === READY) {
        const cur = window.location.pathname + window.location.search;
        if (d.path !== cur) post(cur);
        return;
      }
      if (d.type === AT) return;
      if (d.type === MSG) {
        const cur = window.location.pathname + window.location.search;
        if (d.path !== cur) {
          fromFrame.current = d.path;
          router.push(d.path);
        }
      }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [router, post]);
  return (
    <aside
      className={cx(
        "no-print flex flex-col items-center",
        mode === "dual" ? "sticky top-[var(--demo-h,0px)] h-[calc(100dvh-var(--demo-h,0px))] w-[max(33%,27rem)] shrink-0 border-l border-line bg-[#e9ebef] px-3 pt-3" : "h-[calc(100dvh-var(--demo-h,0px))] w-full bg-[radial-gradient(ellipse_at_top,#f7f8fa,#e3e6eb)] px-4 pt-4",
      )}
      aria-label="모바일 화면 미리보기 (실제 390px)"
    >
      <div className="mb-2 flex w-[410px] max-w-full shrink-0 items-center justify-between gap-2 text-[0.72rem] text-ink-2">
        <span className="inline-flex items-center gap-1.5 font-bold">
          <Smartphone size={15} aria-hidden /> Mobile 390 · 같은 로그인·같은 데이터
        </span>
        <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-surface px-2 py-0.5 font-semibold text-ink-3">
          <Link2 size={13} aria-hidden /> <span className="num max-w-[9rem] truncate">{shown}</span>
        </span>
      </div>
      <div className="flex min-h-0 w-full flex-1 justify-center pb-3">
        <div className="flex h-full max-h-[880px] flex-col rounded-[44px] bg-[#101216] p-[9px] shadow-[0_24px_60px_-20px_rgba(16,24,40,0.45)]">
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[35px] bg-white">
            <div className="flex h-6 shrink-0 items-center justify-center bg-white" aria-hidden>
              <span className="h-[18px] w-[84px] rounded-full bg-[#101216]" />
            </div>
            <iframe ref={iframe} key={mode} src={src} title="모바일 화면 (같은 앱·같은 데이터)" className="device-iframe min-h-0 flex-1" data-testid="device-frame" />
          </div>
        </div>
      </div>
    </aside>
  );
}
