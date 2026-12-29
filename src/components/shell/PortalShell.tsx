"use client";
/**
 * 거래처 포털 Shell — 거래처 계정 전용. 내부 직원은 ?as=거래처ID 로 '고객 화면 미리보기'(읽기 전용, 서버가 그 거래처 권한·RLS로 조회)만 가능.
 * 주소에 미리보기 대상이 들어 있어 PC ↔ 모바일 미리보기(iframe)도 같은 거래처 화면을 본다.
 * v5.2: 상단 둘째 줄에 현재 위치 + 날짜·요일·시계(모든 폭) · 모바일 ☰ 과 하단 '전체'는 같은 왼쪽 메뉴(PC 상단 메뉴와 같은 순서)
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Eye, History, Home, LayoutGrid, LogOut, Menu, MessageSquare, Palette, Plus, UserRound, X } from "lucide-react";
import { setPreviewCustomer, useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { DemoEnterNotice, useDemoAutoEnter } from "@/lib/client/demo";
import { DeviceSwitch, useDevice } from "@/components/device/DeviceStage";
import { Drawer } from "@/components/ui/overlay";
import { Badge, LinkButton, LoadingBlock, Notice, cx } from "@/components/ui/ui";
import { ViewToggle } from "@/components/view";
import { PortalCrumb, portalPlace } from "./crumb";
import { NotifyBell } from "./NotifyCenter";
import { GlobalSearch } from "./SearchPalette";
import { Brand, BrandMark, ForcePasswordChange, LiveClock, OfflineBanner, PrefsButton, PrefsModal, useHeadHeightVar } from "./parts";

interface PortalCtx {
  preview: string | null;
  href: (p: string) => string;
  readOnly: boolean;
}
const Ctx = createContext<PortalCtx>({ preview: null, href: (p) => p, readOnly: false });
export const usePortal = () => useContext(Ctx);

const NAV = [
  { href: "/portal", label: "홈", icon: Home },
  { href: "/portal/request", label: "견적 요청", icon: Plus },
  { href: "/portal/history", label: "거래 내역", icon: History },
  { href: "/portal/inquiries", label: "문의", icon: MessageSquare },
  { href: "/portal/account", label: "내 정보", icon: UserRound },
];

const SEARCH_PAGES = NAV.map((n) => ({ ...n, words: { "/portal/request": "새 견적 주문 발주", "/portal/history": "주문 내역 출하 청구서 입금 진행", "/portal/inquiries": "상담 질문", "/portal/account": "계정 비밀번호 연락처" }[n.href] }));

export function PortalShell({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <Inner>{children}</Inner>
    </Suspense>
  );
}

function Inner({ children }: { children: ReactNode }) {
  const { mode: appMode, me, ready, logout } = useSession();
  const router = useRouter();
  const path = usePathname();
  const sp = useSearchParams();
  const as = sp.get("as");
  const internal = !!me && me.role !== "customer";
  const preview = internal && as && /^cus_[A-Za-z0-9_\-]{6,40}$/.test(as) ? as : null;
  // 조회가 어느 거래처로 나갈지 정해진 뒤에만 화면을 그린다 (undefined = 아직)
  const [armedFor, setArmedFor] = useState<string | null | undefined>(undefined);
  const armed = armedFor === preview;
  const [drawer, setDrawer] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const head = useRef<HTMLElement>(null);
  const banner = useRef<HTMLDivElement>(null);
  useHeadHeightVar(head);
  useHeadHeightVar(banner, "--preview-h");
  const { render } = useDevice();

  useEffect(() => {
    setPreviewCustomer(preview);
    setArmedFor(preview);
    return () => setPreviewCustomer(null);
  }, [preview]);
  // 데모: 로그인 화면 없이 바로 거래처 데모 계정(마지막에 고른 거래처, 없으면 첫 거래처)으로 들어간다 · 운영은 로그인 화면
  const auto = useDemoAutoEnter("customer");
  useEffect(() => {
    if (!ready) return;
    if (!me && (appMode !== "demo" || auto.failed)) router.replace(`/login?next=${encodeURIComponent(path)}`);
  }, [ready, me, appMode, auto.failed, path, router]);

  const href = (p: string) => (preview ? `${p}${p.includes("?") ? "&" : "?"}as=${preview}` : p);
  const home = useQuery<{ customer: { name: string } }>(me && armed && (me.role === "customer" || preview) ? "portal.home" : null, {});

  if (!ready || !me || (preview && !armed))
    return (
      <div className="p-6">
        <DemoEnterNotice entering={auto.entering} />
        <LoadingBlock rows={6} />
      </div>
    );
  if (internal && !preview)
    return (
      <div className="mx-auto max-w-lg p-6">
        <Notice tone="info" title="거래처 전용 화면입니다">
          내부 직원은 &lsquo;고객 화면 미리보기&rsquo;로 특정 거래처가 보는 화면을 읽기 전용으로 열 수 있습니다.
        </Notice>
        <div className="mt-4 flex gap-2">
          <LinkButton href="/ax/customers" variant="primary">
            거래처 선택
          </LinkButton>
          <LinkButton href="/ax">AX 업무 화면으로</LinkButton>
        </div>
      </div>
    );
  const name = home.data?.customer?.name ?? "";
  const place = portalPlace(path, NAV);
  const isOn = (h: string) => (h === "/portal" ? path === "/portal" : path.startsWith(h));
  const doLogout = () => void logout().then(() => router.replace("/login"));
  return (
    <Ctx.Provider value={{ preview, href, readOnly: !!preview }}>
      <div className="doc-shell min-h-[calc(100dvh-var(--demo-h,0px))] bg-[#f6f6f4]">
        <OfflineBanner />
        {preview && (
          <div ref={banner} className="no-print sticky top-[var(--demo-h,0px)] z-40 flex flex-wrap items-center justify-between gap-2 bg-[#1d2733] px-4 py-2 text-[0.8rem] text-white" data-testid="preview-banner">
            <span className="inline-flex items-center gap-1.5">
              <Eye size={15} aria-hidden /> 고객 화면 미리보기 · <b>{name || "거래처"}</b> 계정과 같은 서버 권한 · 읽기 전용
            </span>
            <Link href={`/ax/customers/${preview}`} className="hov inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 font-semibold hover:bg-white/20">
              <X size={14} aria-hidden /> 미리보기 끝내기
            </Link>
          </div>
        )}
        <header ref={head} className={cx("no-print sticky z-30 border-b border-line/80 bg-white/90 backdrop-blur-md", preview ? "top-[calc(var(--demo-h,0px)+var(--preview-h,2.25rem))]" : "top-[var(--demo-h,0px)]")}>
          <div className="mx-auto flex h-12 max-w-6xl items-center gap-1.5 px-3 sm:h-14 sm:gap-3 sm:px-4 lg:h-16">
            <button type="button" onClick={() => setDrawer(true)} className="hov press -ml-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-2 hover:bg-[#f1f2f4] md:hidden" aria-label="전체 메뉴 열기" aria-haspopup="dialog" data-testid="menu-open">
              <Menu size={22} aria-hidden />
            </button>
            <Link href={href("/portal")} className="min-w-0 shrink">
              {/* 휴대폰: 거래처가 아는 회사 이름만 짧게 (검색·알림 자리 확보) */}
              <span className="inline-flex items-center gap-2 sm:hidden">
                <BrandMark size={28} />
                <span className="truncate text-[0.92rem] font-extrabold tracking-tight text-ink">㈜한별강화</span>
              </span>
              <span className="hidden sm:inline-flex">
                <Brand sub={false} />
              </span>
            </Link>
            <span className="hidden shrink-0 whitespace-nowrap rounded-full bg-surface-2 px-2.5 py-0.5 text-[0.72rem] font-bold text-ink-3 xl:inline">거래처 포털</span>
            <nav className="ml-auto hidden min-w-0 items-center gap-1 md:flex" aria-label="포털 메뉴">
              {NAV.map((n) => {
                const on = isOn(n.href);
                return (
                  <Link key={n.href} href={href(n.href)} aria-current={on ? "page" : undefined} className={cx("hov inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-xl px-3.5 text-[0.9rem] font-semibold", on ? "bg-active-soft text-tink" : "text-ink-2 hover:bg-[#f1f2f4]")}>
                    {n.label}
                  </Link>
                );
              })}
            </nav>
            <div className="ml-auto flex shrink-0 items-center sm:gap-1 md:ml-1">
              <ViewToggle compact className="hidden xl:block" />
              {appMode !== "demo" && render === "native" && <DeviceSwitch className="hidden xl:inline-flex" />}
              <GlobalSearch query="portal.search" pages={SEARCH_PAGES} mapHref={href} compact placeholder="주문 번호·현장·품목" hint="주문·견적 번호, 현장 이름, 발주번호, 품목으로 찾을 수 있습니다." />
              <NotifyBell query="portal.notifications" mapHref={href} readOnly={!!preview} />
              <PrefsButton />
              {/* 로그아웃: 넓은 화면은 상단, 휴대폰은 전체 메뉴 맨 아래 (잘못 누르기 쉬운 자리에 검색·알림을 둔다 — D-42) */}
              {!preview && (
                <button type="button" onClick={doLogout} className="hov press hidden h-11 w-11 items-center justify-center md:inline-flex rounded-xl text-ink-3 hover:bg-[#f1f2f4] lg:h-9 lg:w-9" aria-label="로그아웃" data-testid="portal-logout">
                  <LogOut size={18} />
                </button>
              )}
            </div>
          </div>
          {/* 둘째 줄: 현재 위치 + 날짜·요일·시계 — PC·모바일 모두 상단에 항상 */}
          <div className="mx-auto flex h-8 max-w-6xl items-center justify-between gap-3 border-t border-line/60 px-4" data-testid="header-sub">
            <p className="min-w-0 truncate text-[0.72rem] font-semibold text-ink-3" data-testid="portal-place">
              <span className="hidden sm:inline">거래처 포털 › </span>
              {place}
            </p>
            <LiveClock className="shrink-0 text-[0.74rem] text-ink-3" />
          </div>
          {appMode === "demo" && (
            <p className="border-t border-line/70 bg-warn-soft/60 px-4 py-0.5 text-center text-[0.68rem] font-semibold text-warn" data-testid="demo-badge">
              DEMO · 가상 데이터 — 실제 거래처·주문·금액이 아닙니다
            </p>
          )}
        </header>
        <main id="main" className="@container/main mx-auto w-full min-w-0 max-w-6xl px-4 pb-28 pt-5 md:pb-12">
          {name && (
            <p className="mb-1 text-[0.8rem] font-semibold text-ink-3" data-testid="portal-customer">
              {name} {me.role === "customer" && <span className="font-normal">· {me.name}님</span>}
            </p>
          )}
          <PortalCrumb href={href} />
          {children}
          <p className="mt-10 text-center text-[0.68rem] text-ink-3">㈜한별강화 거래처 포털 · Developed by 미래에이아이랩</p>
        </main>
        <nav className="no-print safe-b fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 backdrop-blur-md md:hidden" aria-label="하단 메뉴" data-testid="portal-bottom-tabs">
          <ul className="mx-auto grid max-w-lg grid-cols-5">
            {NAV.slice(0, 4).map((n) => {
              const on = isOn(n.href);
              return (
                <li key={n.href}>
                  <Link href={href(n.href)} className={cx("press flex h-14 flex-col items-center justify-center gap-0.5 text-[0.68rem] font-semibold", on ? "text-tink" : "text-ink-3")} aria-current={on ? "page" : undefined}>
                    <n.icon size={21} aria-hidden />
                    {n.label}
                  </Link>
                </li>
              );
            })}
            <li>
              <button type="button" onClick={() => setDrawer(true)} className={cx("press flex h-14 w-full flex-col items-center justify-center gap-0.5 text-[0.68rem] font-semibold", isOn("/portal/account") ? "text-tink" : "text-ink-3")} aria-label="전체 메뉴 열기" aria-haspopup="dialog" data-testid="menu-open-bottom">
                <LayoutGrid size={21} aria-hidden />
                전체
              </button>
            </li>
          </ul>
        </nav>
        <Drawer open={drawer} onClose={() => setDrawer(false)} title="전체 메뉴" side="left" testid="menu-drawer">
          <div className="flex min-h-full flex-col">
            <div className="border-b border-line px-4 py-3">
              <p className="truncate text-[0.86rem] font-bold">{name || "거래처"}</p>
              <p className="truncate text-[0.72rem] text-ink-3">{preview ? "고객 화면 미리보기 · 읽기 전용" : `${me.name}님 · ㈜한별강화 거래처 포털`}</p>
              {place && (
                <p className="mt-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-[0.74rem] text-ink-2" data-testid="drawer-place">
                  <span className="font-bold text-ink-3">현재 위치</span> {place}
                </p>
              )}
            </div>
            <div className="border-b border-line px-4 py-3" data-testid="drawer-view">
              <p className="mb-1.5 text-[0.7rem] font-bold text-ink-3">보기 방식</p>
              <ViewToggle />
              <button type="button" onClick={() => (setDrawer(false), setPrefsOpen(true))} className="hov press mt-2 inline-flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-line px-3 text-[0.84rem] font-semibold text-ink-2 hover:bg-surface-2" data-testid="drawer-prefs">
                <Palette size={17} aria-hidden className="shrink-0" />
                <span className="flex min-w-0 flex-col items-start py-1.5 text-left leading-tight">
                  화면 설정<span className="truncate text-[0.7rem] font-normal text-ink-3">테마·글자 크기·도움말</span>
                </span>
              </button>
            </div>
            <nav className="flex-1 px-3 py-3" aria-label="전체 메뉴" data-testid="drawer-nav">
              {NAV.map((n) => {
                const on = isOn(n.href);
                return (
                  <Link key={n.href} href={href(n.href)} onClick={() => setDrawer(false)} aria-current={on ? "page" : undefined} className={cx("hov press flex h-12 items-center gap-3 rounded-xl px-2 text-[0.92rem] font-semibold", on ? "bg-active-soft text-tink" : "text-ink-2 hover:bg-[#f2f4f7]")}>
                    <n.icon size={18} aria-hidden />
                    {n.label}
                  </Link>
                );
              })}
            </nav>
            <div className="border-t border-line px-4 py-3">
              {preview ? (
                <Link href={`/ax/customers/${preview}`} className="hov inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line px-3 text-[0.84rem] font-semibold">
                  <X size={15} aria-hidden /> 미리보기 끝내기
                </Link>
              ) : (
                <button type="button" onClick={doLogout} className="hov press inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-line px-3 text-[0.84rem] font-semibold" data-testid="drawer-logout">
                  <LogOut size={15} aria-hidden /> 로그아웃
                </button>
              )}
              <p className="mt-3 text-[0.66rem] text-ink-3">㈜한별강화 거래처 포털 · Developed by 미래에이아이랩</p>
            </div>
          </div>
        </Drawer>
        <PrefsModal open={prefsOpen} onClose={() => setPrefsOpen(false)} />
        {!preview && <ForcePasswordChange />}
      </div>
    </Ctx.Provider>
  );
}

/** 미리보기(읽기 전용)에서는 저장 버튼 대신 안내 */
export function ReadOnlyGuard({ children }: { children: ReactNode }) {
  const { readOnly } = usePortal();
  if (readOnly) return <Badge tone="neutral">미리보기 · 거래처만 실행 가능</Badge>;
  return <>{children}</>;
}

export function PortalLink({ href, children, className, testid }: { href: string; children: ReactNode; className?: string; testid?: string }) {
  const p = usePortal();
  return (
    <Link href={p.href(href)} className={className} data-testid={testid}>
      {children}
    </Link>
  );
}

