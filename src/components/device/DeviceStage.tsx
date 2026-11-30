"use client";
/**
 * 기기 보기 — [실제 기기에 맞게] [PC] [모바일] [PC+모바일] (v5.2 · src/lib/shared/deviceViews.ts)
 * - 모바일·PC 미리보기는 같은 앱·같은 주소를 실제 크기 iframe으로 렌더 (?frame=mobile 390px · ?frame=pc 1280px 축소) — 같은 로그인(쿠키)·같은 서버 데이터
 * - PC ↔ 미리보기 주소 양방향 동기화 (postMessage: origin·source 확인, 같은 주소 재전송 안 함 → 루프 방지)
 * - iframe 안에서는 기기 미리보기·데모 바·투어를 만들지 않는다 (재귀 금지). 화면 설정의 기기 보기는 부모 화면에 요청한다.
 * - 공통 제어(DeviceControlHost): 데모 바와 기기 보기 도구 막대는 화면 내용 바깥(위)에 항상 남는다
 *   → 어떤 기기 보기로 바꿔도 전환 버튼·복귀 경로가 사라지지 않는다 (운영 배포 포함)
 * - 주소에 frame=…이 남은 채 새 창으로 열어도(iframe 밖) 갇히지 않는다: 표시를 지우고 일반 화면으로 연다
 * - 저장(명령) 후 화면 갱신은 BroadcastChannel로 양쪽에 전달 (data.ts)
 */
import { createContext, Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Link2, MonitorSmartphone, Smartphone } from "lucide-react";
import { readDeviceView, setPrefs, usePrefs, type DeviceView } from "@/lib/client/prefs";
import { allowedViews, effectiveView, isToolEvent, resolveRender, safePath, VIEW_LABEL, type Render, type View } from "@/lib/shared/deviceViews";
import { useSession } from "@/lib/client/session";
import { DemoBar } from "./DemoBar";
import { Tour } from "@/components/tour/Tour";
import { DemoCourse } from "@/components/tour/DemoCourse";
import { cx } from "@/components/ui/ui";
import { LiveClock } from "@/components/shell/LiveClock";

const MSG = "hb:route";
const AT = "hb:at";
const READY = "hb:ready";
const DEVICE = "hb:device";
const TOOL = "hb:tool";
const PC_W = 1280;

type FrameKind = "mobile" | "pc";

interface DeviceCtx {
  inFrame: boolean;
  frameKind: FrameKind | null;
  /** PC+모바일 나란히(넓은 화면)일 때 PC 쪽을 좁게 (사이드바 아이콘 레일) */
  compact: boolean;
  /** 선택된 기기 보기 (허용 범위 적용) */
  mode: DeviceView;
  /** 지금 실제 표시 방식 */
  render: Render;
  canSwitch: boolean;
  views: View[];
  narrow: boolean;
  choose: (v: DeviceView) => void;
}
const Ctx = createContext<DeviceCtx>({ inFrame: false, frameKind: null, compact: false, mode: "auto", render: "native", canSwitch: false, views: [], narrow: false, choose: () => {} });
export const useDevice = () => useContext(Ctx);

function inIframe(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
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
  const [frame, setFrame] = useState<FrameKind | null>(null);
  // 좁은 화면 PC+모바일: 지금 보고 있는 탭 (이 화면에서만)
  const [tab, setTab] = useState<"pc" | "mobile">("pc");
  const appVisible = useRef(true);
  const isDesktop = useIsDesktop();
  const prefs = usePrefs();
  const { mode: appMode, me } = useSession();
  useEffect(() => {
    if (inIframe()) {
      setFrame(new URLSearchParams(window.location.search).get("frame") === "pc" ? "pc" : "mobile");
    } else if (new URLSearchParams(window.location.search).has("frame")) {
      // 미리보기 주소를 새 창으로 연 경우 — 표시만 지우고 일반 화면으로 (기기 보기 전환·데모 바가 보이게)
      const u = new URL(window.location.href);
      u.searchParams.delete("frame");
      window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
    }
    setMounted(true);
  }, []);
  // 운영(live)에서는 역할별로 허용된 보기만 (PC+모바일은 대표·사무실) — src/lib/shared/deviceViews.ts
  const viewsKey = allowedViews(appMode, me?.role).join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const views = useMemo(() => allowedViews(appMode, me?.role), [viewsKey]);
  const narrow = !isDesktop;
  const canSwitch = mounted && views.length > 1;

  // 미리보기 iframe 안에서 고른 기기 보기 → 이 화면에 적용 (같은 출처의 내 iframe에서 온 요청만)
  useEffect(() => {
    if (!mounted || frame) return;
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const src = e.source as Window | null;
      if (!src || src === window || src.parent !== window) return;
      const d = e.data as { type?: string; view?: string; name?: string };
      if (d?.type === TOOL && isToolEvent(d.name)) {
        // 투어·설명·시연 코스는 실제 업무 화면 위에서 강조한다 — 미리보기만 보이는 보기면 먼저 '기기에 맞게'로 돌아간다
        const name = d.name;
        if (!appVisible.current) {
          setPrefs({ deviceView: "auto" });
          setTimeout(() => window.dispatchEvent(new Event(name)), 450);
        } else window.dispatchEvent(new Event(name));
        return;
      }
      if (d?.type !== DEVICE || typeof d.view !== "string") return;
      if (!(views as string[]).includes(d.view)) return;
      setPrefs({ deviceView: d.view as DeviceView });
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [mounted, frame, views]);

  if (mounted && frame) {
    // iframe 안: 부모의 선택을 읽어 화면 설정에 보여주고, 바꾸기는 부모에 요청한다
    const choose = (v: DeviceView) => window.parent.postMessage({ type: DEVICE, view: v }, window.location.origin);
    return (
      <Ctx.Provider value={{ inFrame: true, frameKind: frame, compact: false, mode: effectiveView(readDeviceView(), views), render: "native", canSwitch: views.length > 1, views, narrow: frame === "mobile", choose }}>
        <Suspense>
          <FrameBridge kind={frame} />
        </Suspense>
        {children}
      </Ctx.Provider>
    );
  }

  const mode: DeviceView = canSwitch ? effectiveView(prefs.deviceView, views) : "auto";
  const render: Render = mounted ? resolveRender(mode, narrow) : "native";
  const choose = (v: DeviceView) => setPrefs({ deviceView: v });
  const demo = appMode === "demo" && mounted;
  // 도구 막대: 데모 바가 이미 전환 버튼을 가진 넓은 화면의 데모에서는 생략 · 그 외 기기 미리보기에서는 항상
  const toolbar = render !== "native" && !(demo && !narrow);
  // 지금 업무 화면(이 기기에서 직접 그린 화면)이 보이는가 — 미리보기만 보일 때는 숨김(언마운트하지 않음)
  const showChildren = render === "native" || render === "dual" || (render === "dualTabs" && tab === "mobile");
  appVisible.current = showChildren;

  return (
    <Ctx.Provider value={{ inFrame: false, frameKind: null, compact: render === "dual", mode, render, canSwitch, views, narrow, choose }}>
      <ControlHost>
        {demo && <DemoBar />}
        {toolbar && <StageToolbar render={render} tab={tab} onTab={setTab} />}
      </ControlHost>
      {mounted && <Tour />}
      {demo && <DemoCourse />}
      {render === "phone" && (
        <Suspense>
          <PhoneStage mode="mobile" />
        </Suspense>
      )}
      {(render === "pcPreview" || render === "dualTabs") && (
        <div className={render === "dualTabs" && tab !== "pc" ? "hidden" : undefined} data-testid={render === "dualTabs" ? "dual-tabs-view" : undefined}>
          <Suspense>
            <PcPreview />
          </Suspense>
        </div>
      )}
      {/*
        업무 화면은 어느 기기 보기에서도 같은 자리에 계속 붙어 있다 (미리보기 중에는 숨김만)
        → 기기 보기를 바꿨다가 돌아와도 입력 중인 내용·펼친 상태가 그대로 남는다 (모드 변경으로 인한 입력 손실 방지)
      */}
      <div className={render === "dual" ? "flex w-full min-w-0" : undefined} data-testid={render === "dual" ? "dual-view" : "app-surface"}>
        <div className={cx(render === "dual" && "min-w-0 flex-1 overflow-x-clip", !showChildren && "hidden")} style={render === "dual" ? { contain: "layout paint" } : undefined}>
          {children}
        </div>
        {render === "dual" && (
          <Suspense>
            <PhoneStage mode="dual" />
          </Suspense>
        )}
      </div>
    </Ctx.Provider>
  );
}

/**
 * 공통 제어 영역 — 화면 내용(모드마다 바뀌는 부분) 바깥 위쪽에 항상 붙어 있다.
 * 높이를 --demo-h로 알려 사이드바·상단 바·미리보기 높이가 그 아래에서 시작하게 한다.
 */
function ControlHost({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty("--demo-h", `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty("--demo-h");
    };
  }, []);
  return (
    <div ref={ref} className="no-print sticky top-0 z-[45]" data-testid="device-control-host">
      {children}
    </div>
  );
}

const RENDER_TITLE: Record<Render, string> = {
  native: "",
  phone: "모바일 화면 미리보기 · 실제 390px",
  dual: "PC+모바일 나란히 보기",
  pcPreview: "PC 화면 미리보기 · 1280px를 화면에 맞춰 축소",
  dualTabs: "PC+모바일 비교 · 좁은 화면에서는 탭으로 번갈아 봅니다",
};

/** 기기 미리보기 도구 막대 — 지금 보기 이름 + 전환 버튼(복귀 경로) */
function StageToolbar({ render, tab, onTab }: { render: Render; tab: "pc" | "mobile"; onTab: (t: "pc" | "mobile") => void }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-line bg-[#f3f4f6] px-3 py-2 text-[0.76rem] text-ink-2" data-testid="stage-toolbar" role="region" aria-label="기기 보기 도구">
      <span className={cx("min-w-0 items-center gap-1.5 font-bold", render === "dualTabs" ? "hidden sm:inline-flex" : "inline-flex")} data-testid="stage-title">
        <MonitorSmartphone size={15} aria-hidden /> <span className="truncate">{RENDER_TITLE[render]}</span>
      </span>
      {/* 미리보기 안의 시계는 축소되어 읽기 어렵다 — 바깥 막대에 같은 시계 (v5.2 host clock) */}
      <LiveClock className="ml-auto shrink-0 text-[0.74rem] text-ink-3 sm:order-last sm:ml-2" />
      {render === "dualTabs" && (
        <div role="tablist" aria-label="비교할 화면" className="inline-flex items-center gap-0.5 rounded-xl bg-[#e4e7eb] p-0.5">
          {(["pc", "mobile"] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => onTab(t)} className={cx("hov press h-11 min-w-[4.5rem] rounded-[10px] px-3 font-bold sm:h-9", tab === t ? "bg-surface text-ink shadow-sm" : "text-ink-3")} data-testid={`dual-tab-${t}`}>
              {t === "pc" ? "PC 화면" : "모바일 화면"}
            </button>
          ))}
        </div>
      )}
      <DeviceSwitch className="w-full sm:w-auto" testid="stage-device-switch" stack />
    </div>
  );
}

const ITEM_ICON: Record<View, ReactNode> = {
  auto: <MonitorSmartphone size={15} aria-hidden />,
  pc: <MonitorIcon />,
  mobile: <Smartphone size={15} aria-hidden />,
  dual: <DualIcon />,
};
const SHORT: Record<View, string> = { auto: "기기 맞춤", pc: "PC", mobile: "모바일", dual: "PC+모바일" };

/**
 * 기기 보기 전환 버튼 묶음 — 데모 바·도구 막대·상단 바에서 같은 부품을 쓴다
 * tight: 좁은 자리(데모 바)에서는 '기기 맞춤'을 아이콘으로만 (이름은 aria-label·title로)
 */
export function DeviceSwitch({ className, dark, testid = "device-switch", tight, stack }: { className?: string; dark?: boolean; testid?: string; tight?: boolean; stack?: boolean }) {
  const { canSwitch, views, mode, render, choose, inFrame } = useDevice();
  if (!canSwitch || inFrame) return null;
  const now = render === "native" ? (mode === "auto" ? "지금 이 기기 화면" : "") : RENDER_TITLE[render];
  // 표시 여부(hidden/lg:…)는 바깥 className으로만 — 안쪽 inline-flex가 hidden을 덮어쓰지 않게 감싼다
  return (
    <div className={cx("shrink-0", className)}>
    <div role="group" aria-label="기기 보기" className={cx("shrink-0 items-center gap-0.5 p-0.5", stack ? "grid w-full grid-cols-[repeat(auto-fit,minmax(0,1fr))] sm:inline-flex sm:w-auto" : "inline-flex", dark ? "rounded-lg bg-white/10" : "rounded-xl bg-[#e4e7eb]")} data-testid={testid}>
      {views.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => choose(id)}
          aria-pressed={mode === id}
          aria-label={VIEW_LABEL[id]}
          title={id === "auto" ? `실제 기기에 맞게 — PC에서는 PC 화면, 휴대폰에서는 모바일 화면${now ? ` (${now})` : ""}` : VIEW_LABEL[id]}
          className={cx(
            "hov press inline-flex items-center justify-center whitespace-nowrap font-bold",
            dark ? "h-7 min-w-7 gap-1.5 rounded-md px-2 text-[0.74rem]" : stack ? "h-12 min-w-0 flex-col gap-0.5 rounded-[10px] px-1 text-[0.7rem] sm:h-9 sm:flex-row sm:gap-1.5 sm:px-2.5 sm:text-[0.76rem]" : "h-9 min-w-9 gap-1.5 rounded-[10px] px-2.5 text-[0.76rem]",
            mode === id ? (dark ? "bg-white text-[#14171c]" : "bg-surface text-ink shadow-sm ring-1 ring-ink/15") : dark ? "text-[#d5dae1] hover:bg-white/10" : "text-ink-3 hover:text-ink",
          )}
          data-testid={`${testid === "device-switch" ? "device" : testid.replace(/-switch$/, "")}-${id}`}
        >
          {ITEM_ICON[id]}
          <span className={cx(tight && id === "auto" && "hidden 2xl:inline")}>{SHORT[id]}</span>
        </button>
      ))}
    </div>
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
function FrameBridge({ kind }: { kind: FrameKind }) {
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
      if (d?.type !== MSG || !safePath(d.path)) return;
      if (d.path === pathRef.current) return;
      fromParent.current = d.path;
      router.push(withFrame(d.path, kind));
    };
    window.addEventListener("message", on);
    window.parent.postMessage({ type: READY, path: pathRef.current }, window.location.origin);
    return () => window.removeEventListener("message", on);
  }, [router, kind]);
  return null;
}

function withFrame(path: string, kind: FrameKind) {
  return path + (path.includes("?") ? "&" : "?") + `frame=${kind}`;
}

/** 부모 화면 ↔ 미리보기 iframe 주소 동기화 (모바일·PC 미리보기 공통) */
function useFrameSync(kind: FrameKind, follow: boolean) {
  const path = useCurrentPath();
  const router = useRouter();
  const iframe = useRef<HTMLIFrameElement>(null);
  const framePath = useRef<string | null>(null);
  const fromFrame = useRef<string | null>(null);
  // iframe 주소는 처음 한 번만 (이후 이동은 메시지로 — 새로고침 없이)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const src = useMemo(() => withFrame(path, kind), [kind]);
  const [shown, setShown] = useState(path);
  const post = useCallback((p: string) => iframe.current?.contentWindow?.postMessage({ type: MSG, path: p }, window.location.origin), []);
  // 부모 주소 변화 → 미리보기
  useEffect(() => {
    if (fromFrame.current === path) {
      fromFrame.current = null;
      return;
    }
    if (framePath.current && framePath.current !== path) post(path);
  }, [path, post]);
  // 미리보기 주소 변화 → 부모 (주소창·뒤로가기·새로고침이 미리보기 화면을 따라가게)
  useEffect(() => {
    const on = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || !iframe.current || e.source !== iframe.current.contentWindow) return;
      const d = e.data as { type?: string; path?: string };
      if (!safePath(d?.path)) return;
      // 첫 보고는 iframe이 처음 열린 주소 — 그 사이 바깥에서 이동했으면 바깥 주소를 보낸다 (바깥을 옛 주소로 되돌리지 않음)
      const first = framePath.current === null;
      framePath.current = d.path;
      setShown(d.path);
      if (d.type === READY || first) {
        const cur = window.location.pathname + window.location.search;
        if (d.path !== cur) post(cur);
        return;
      }
      if (d.type === AT || !follow) return;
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
  }, [router, post, follow]);
  return { iframe, src, shown };
}

function PhoneStage({ mode }: { mode: "mobile" | "dual" }) {
  const { iframe, src, shown } = useFrameSync("mobile", true);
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
          <Smartphone size={15} aria-hidden /> 모바일 390 · 같은 로그인·같은 데이터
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

type Zoom = "fit" | 0.5 | 0.75 | 1;
const ZOOMS: { id: Zoom; label: string }[] = [
  { id: "fit", label: "화면 맞춤" },
  { id: 0.5, label: "50%" },
  { id: 0.75, label: "75%" },
  { id: 1, label: "100%" },
];

/**
 * 좁은 화면(휴대폰)에서 PC 화면 보기 — 같은 주소를 1280px iframe으로 열고 화면 폭에 맞춰 축소한다
 * (확대하면 좌우로 밀어서 봅니다). 같은 로그인·같은 데이터 · 미리보기 안에서 이동하면 주소도 따라간다.
 */
function PcPreview() {
  const { iframe, src, shown } = useFrameSync("pc", true);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [zoom, setZoom] = useState<Zoom>("fit");
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const set = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const s = zoom === "fit" ? Math.min(1, size.w / PC_W || 0.3) : zoom;
  return (
    <section className="flex h-[calc(100dvh-var(--demo-h,0px))] flex-col bg-[#e9ebef]" aria-label="PC 화면 미리보기 (1280px 축소)" data-testid="pc-preview">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-1.5 text-[0.72rem] text-ink-2">
        <span className="inline-flex min-w-0 items-center gap-1 rounded-full bg-surface px-2 py-0.5 font-semibold text-ink-3">
          <Link2 size={13} aria-hidden /> <span className="num max-w-[10rem] truncate">{shown}</span>
        </span>
        <span className="num text-ink-3">배율 {Math.round(s * 100)}%</span>
        <div role="group" aria-label="확대·축소" className="ml-auto inline-flex items-center gap-0.5 rounded-xl bg-[#dfe2e7] p-0.5">
          {ZOOMS.map((z) => (
            <button key={String(z.id)} type="button" onClick={() => setZoom(z.id)} aria-pressed={zoom === z.id} className={cx("hov press h-11 min-w-[2.75rem] rounded-[10px] px-2 font-bold sm:h-9", zoom === z.id ? "bg-surface text-ink shadow-sm" : "text-ink-3")} data-testid={`pc-zoom-${z.id}`}>
              {z.label}
            </button>
          ))}
        </div>
      </div>
      <div ref={box} className="min-h-0 flex-1 overflow-auto" data-testid="pc-preview-scroll">
        <div style={{ width: PC_W * s, height: size.h || "100%" }} className="relative">
          <iframe
            ref={iframe}
            src={src}
            title="PC 화면 (같은 앱·같은 데이터 · 1280px)"
            className="absolute left-0 top-0 border-0 bg-white"
            style={{ width: PC_W, height: size.h ? size.h / s : "100%", transform: `scale(${s})`, transformOrigin: "0 0" }}
            data-testid="pc-frame"
          />
        </div>
      </div>
    </section>
  );
}
