"use client";
/**
 * 내부 Business AX Shell
 * - PC: 그룹별 사이드바(운영·AX·고객·관리) + 상단 바(실시간 시계·데이터 구분·기기 보기·고객 화면 미리보기·화면 설정)
 * - PC+Mobile 보기에서는 좁아진 PC 화면에 맞춰 사이드바를 아이콘 레일로 줄인다
 * - Mobile(실제 390px 포함): 상단 바(둘째 줄: 현재 위치 · 날짜·요일·시계) + 하단 탭 + 왼쪽 전체 메뉴 서랍
 *   상단 ☰ 과 하단 '전체'는 같은 왼쪽 서랍을 연다 (v5.2 Q21 · 아래에서 올라오는 시트 아님) — PC 사이드바와 같은 그룹·순서·권한·현재 위치
 * - 왼쪽 아래: 로그인 사용자 · 로그아웃 · 개발사 표시(미래에이아이랩)
 */
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Eye, LayoutGrid, LogOut, Menu, Palette } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { DemoEnterNotice, useDemoAutoEnter } from "@/lib/client/demo";
import { ROLE_LABEL } from "@/lib/shared/roles";
import { DeviceSwitch, useDevice } from "@/components/device/DeviceStage";
import { Drawer, Modal } from "@/components/ui/overlay";
import { Badge, Button, Input, LinkButton, LoadingBlock, Notice, cx } from "@/components/ui/ui";
import { ViewToggle } from "@/components/view";
import { CrumbProvider, HeaderTitle, MobileCrumb, useCurrentPlace } from "./crumb";
import { Brand, DataClassBadge, ForcePasswordChange, LiveClock, OfflineBanner, PrefsButton, PrefsModal, useHeadHeightVar, Watermark } from "./parts";
import { NotifyBell } from "./NotifyCenter";
import { GlobalSearch } from "./SearchPalette";
import { NAV, WHY_ITEM, searchPages, bottomTabs, isActive, navFor, type NavItem } from "./nav";

interface ShellData {
  company: { name: string; dataClass: string; practiceMode: boolean };
  mode: "demo" | "live";
  config: { version: number; status: string };
  cost: { version: number; source: string; label: string; confirmed: boolean } | null;
  badges: Record<string, number>;
  today: string;
}

export function AxShell({ children }: { children: ReactNode }) {
  const { me, mode, ready, logout } = useSession();
  const router = useRouter();
  const path = usePathname();
  const { compact, render } = useDevice();
  const [drawer, setDrawer] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);
  const head = useRef<HTMLElement>(null);
  useHeadHeightVar(head);
  const shell = useQuery<ShellData>(me && me.role !== "customer" ? "ax.shell" : null, {}, { poll: 45_000 });
  // 데모: 로그인 화면 없이 바로 내부 데모 계정(마지막에 고른 역할, 없으면 대표)으로 들어간다 · 운영은 로그인 화면
  const auto = useDemoAutoEnter("internal");

  useEffect(() => {
    if (!ready) return;
    if (!me) {
      if (mode !== "demo" || auto.failed) router.replace(`/login?next=${encodeURIComponent(path)}`);
    } else if (me.role === "customer") router.replace("/portal");
  }, [ready, me, mode, auto.failed, path, router]);

  if (!ready || !me || me.role === "customer")
    return (
      <div className="min-h-dvh bg-canvas p-8">
        <DemoEnterNotice entering={auto.entering} />
        <LoadingBlock rows={6} />
      </div>
    );

  const groups = navFor(me.role);
  const pages = searchPages(me.role);
  // 메뉴 권한 밖 화면을 주소로 열면 안내만 (데이터는 서버가 이미 403으로 막음)
  const current = NAV.flatMap((g) => g.items).find((i) => isActive(i, path));
  const denied = !!current && !current.roles.includes(me.role);
  const badges = shell.data?.badges ?? {};
  const cls = shell.data?.company.dataClass;

  return (
    <CrumbProvider>
    <div className="doc-shell flex min-h-[calc(100dvh-var(--demo-h,0px))] w-full min-w-0 bg-canvas">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[90] focus:rounded-lg focus:bg-ink focus:px-3 focus:py-2 focus:text-white">
        본문으로 건너뛰기
      </a>
      {/* PC 사이드바 */}
      <aside
        className={cx("no-print sticky top-[var(--demo-h,0px)] hidden h-[calc(100dvh-var(--demo-h,0px))] shrink-0 flex-col border-r border-[var(--t-shell-line)] bg-[var(--t-shell)] text-[var(--t-shell-text)] lg:flex", compact ? "w-[76px]" : "w-[262px]")}
        aria-label="주 메뉴"
        data-testid="sidebar"
      >
        <Link href="/ax" className={cx("hov flex h-16 shrink-0 items-center border-b border-[var(--t-shell-line)]", compact ? "justify-center px-2" : "px-5")} aria-label={compact ? "HANBYEOL GLASS AX 오늘의 업무" : undefined}>
          <Brand compact={compact} shell />
        </Link>
        <nav className="side-scroll min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
          {groups.map((g) => (
            <div key={g.id} className="mb-2">
              {!compact && <p className="px-2.5 pb-1 pt-1 text-[0.68rem] font-bold tracking-wide text-[var(--t-shell-muted)]">{g.label}</p>}
              {compact && <div className="mx-auto my-1.5 h-px w-8 bg-[var(--t-shell-line)]" aria-hidden />}
              <ul className="space-y-0.5">
                {g.items.map((it) => (
                  <li key={it.href}>
                    <SideLink item={it} group={g.id} active={isActive(it, path)} badge={it.badge ? badges[it.badge] : 0} compact={compact} />
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <div className="mt-2 border-t border-[var(--t-shell-line)] pt-3">
            <SideLink item={WHY_ITEM} group="sys" active={path.startsWith("/ax/why")} compact={compact} />
          </div>
        </nav>
        <div className={cx("shrink-0 border-t border-[var(--t-shell-line)]", compact ? "px-2 py-3" : "px-4 py-3")} data-testid="sidebar-user">
          <div className={cx("flex items-center gap-2.5", compact && "justify-center")}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--t-shell-active-bg)] text-[0.84rem] font-bold text-[var(--t-shell-strong)]" title={`${me.name} · ${ROLE_LABEL[me.role]}`}>
              {me.name.slice(0, 1)}
            </span>
            {!compact && (
              <div className="min-w-0 flex-1">
                <p className="truncate text-[0.84rem] font-bold text-[var(--t-shell-strong)]">{me.name}</p>
                <p className="truncate text-[0.7rem] text-[var(--t-shell-muted)]">
                  {ROLE_LABEL[me.role]} · {shell.data?.company.name ?? "㈜한별강화"}
                </p>
              </div>
            )}
            {!compact && (
              <button type="button" onClick={() => void logout().then(() => router.replace("/login"))} className="hov press rounded-lg p-2 text-[var(--t-shell-muted)] hover:bg-[var(--t-shell-hover)] hover:text-[var(--t-shell-strong)]" aria-label="로그아웃" data-testid="logout">
                <LogOut size={17} />
              </button>
            )}
          </div>
          {!compact && <Watermark className="mt-2.5" />}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* 상단 바 */}
        <header ref={head} className="no-print sticky top-[var(--demo-h,0px)] z-30 border-b border-line bg-surface/92 backdrop-blur-md">
          <div className="flex min-h-12 items-center gap-1 px-3 py-0.5 sm:gap-2 sm:px-5 lg:min-h-16 lg:py-1">
            <button type="button" onClick={() => setDrawer(true)} className="hov press -ml-1.5 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-2 hover:bg-[#eef0f3] lg:hidden" aria-label="전체 메뉴 열기" aria-haspopup="dialog" data-testid="menu-open">
              <Menu size={22} aria-hidden />
            </button>
            <HeaderTitle clock={<LiveClock className={cx("hidden text-[0.72rem] text-ink-3 lg:block", !compact && "xl:hidden")} />} />
            {!compact && <LiveClock className="hidden shrink-0 text-[0.8rem] text-ink-3 xl:block" />}
            {/* 데모 배포의 휴대폰은 맨 위 데모 바가 이미 DEMO를 알린다 · 운영·연습 모드 표시는 모든 폭에서 유지 */}
            <span className={cx("shrink-0", mode === "demo" && !shell.data?.company.practiceMode && "hidden sm:inline-flex")}>
              <DataClassBadge cls={cls} practice={shell.data?.company.practiceMode} />
            </span>
            <GlobalSearch query="ax.search" pages={pages} compact={compact} placeholder={me.role === "production" ? "사건·계획·적재 번호, 현장" : "번호·거래처·현장·초성"} hint="사건번호, 거래처·현장 이름, 발주번호, 계획·적재·출하·청구 번호로 찾을 수 있습니다." />
            <NotifyBell query="ax.notifications" />
            {/* 상단 바는 짧은 이름(기본·간편) — 전체 이름은 메뉴 서랍·화면 설정에 */}
            <ViewToggle compact className="hidden sm:block" />
            {(me.role === "ceo" || me.role === "office") && <PreviewButton compact={compact} />}
            {/* 운영: PC 상단 바에서 바로 (좁은 폭은 '기기 맞춤'을 아이콘으로) · 휴대폰은 화면 설정 · 미리보기 중에는 도구 막대 (기능은 같음) */}
            {mode !== "demo" && render === "native" && <DeviceSwitch tight className="hidden lg:inline-flex" />}
            <PrefsButton />
          </div>
          {/* 모바일 둘째 줄: 현재 위치 + 날짜·요일·시계 (메뉴를 열지 않아도 항상 보임) */}
          <div className="flex h-7 items-center justify-between gap-3 border-t border-line/70 px-3 sm:px-5 lg:hidden" data-testid="header-sub">
            <MobileCrumb />
            <LiveClock className="shrink-0 text-[0.74rem] text-ink-3" />
          </div>
          {shell.data && (shell.data.config.status !== "CONFIRMED" || shell.data.cost?.confirmed === false) && <HypothesisBanner config={shell.data.config} cost={shell.data.cost} />}
        </header>
        <OfflineBanner />
        <main id="main" data-shell="ax" tabIndex={-1} className={cx("@container/main mx-auto w-full min-w-0 max-w-[1480px] flex-1 px-3 pb-28 pt-4 outline-none sm:px-5 lg:px-7 lg:pb-12 lg:pt-6")}>
          {denied ? (
            <div className="mx-auto max-w-lg py-10" data-testid="role-denied">
              <Notice tone="warn" title={`${current?.label} 화면은 ${ROLE_LABEL[me.role]} 권한으로 볼 수 없습니다`}>
                판매가·원가·마진·거래처 정보는 대표·사무실 직원만 볼 수 있습니다. 필요한 경우 대표에게 권한을 요청하세요.
              </Notice>
              <div className="mt-4">
                <LinkButton href="/ax">오늘의 업무로</LinkButton>
              </div>
            </div>
          ) : (
            children
          )}
        </main>
      </div>

      {/* 모바일 하단 탭 */}
      <nav className="no-print safe-b fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface/95 backdrop-blur-md lg:hidden" aria-label="하단 메뉴" data-testid="bottom-tabs">
        <ul className="mx-auto grid max-w-lg grid-cols-5">
          {bottomTabs(me.role).map((it) => {
            const on = isActive(it, path);
            const Icon = it.icon;
            const b = it.badge ? badges[it.badge] : 0;
            return (
              <li key={it.href}>
                <Link href={it.href} className={cx("press relative flex h-14 flex-col items-center justify-center gap-0.5 text-[0.68rem] font-semibold", on ? "text-tink" : "text-ink-3")} aria-current={on ? "page" : undefined}>
                  <Icon size={21} aria-hidden />
                  {it.short}
                  {b > 0 && <span className="num absolute right-[calc(50%-1.4rem)] top-1.5 min-w-[1.05rem] rounded-full bg-bad px-1 text-center text-[0.6rem] font-bold leading-[1.05rem] text-white">{b > 99 ? "99+" : b}</span>}
                </Link>
              </li>
            );
          })}
          <li>
            <button type="button" onClick={() => setDrawer(true)} className="press flex h-14 w-full flex-col items-center justify-center gap-0.5 text-[0.68rem] font-semibold text-ink-3" aria-label="전체 메뉴 열기" aria-haspopup="dialog" data-testid="menu-open-bottom">
              <LayoutGrid size={21} aria-hidden />
              전체
            </button>
          </li>
        </ul>
      </nav>

      <Drawer open={drawer} onClose={() => setDrawer(false)} title="전체 메뉴" side="left" testid="menu-drawer">
        <div className="flex min-h-full flex-col">
          <div className="border-b border-line px-4 py-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#eef0f3] text-[0.84rem] font-bold text-ink-2" aria-hidden>
                {me.name.slice(0, 1)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[0.86rem] font-bold">{me.name}</p>
                <p className="truncate text-[0.72rem] text-ink-3">
                  {ROLE_LABEL[me.role]} · {shell.data?.company.name ?? "㈜한별강화"}
                </p>
              </div>
            </div>
            <DrawerPlace />
          </div>
          <div className="border-b border-line px-4 py-3" data-testid="drawer-view">
            <p className="mb-1.5 text-[0.7rem] font-bold text-ink-3">보기 방식</p>
            <ViewToggle />
            <button type="button" onClick={() => (setDrawer(false), setPrefsOpen(true))} className="hov press mt-2 inline-flex min-h-[44px] w-full items-center gap-2 rounded-xl border border-line px-3 text-[0.84rem] font-semibold text-ink-2 hover:bg-surface-2" data-testid="drawer-prefs">
              <Palette size={17} aria-hidden className="shrink-0" />
                <span className="flex min-w-0 flex-col items-start py-1.5 text-left leading-tight">
                  화면 설정<span className="truncate text-[0.7rem] font-normal text-ink-3">기기 보기·테마·글자 크기·도움말</span>
                </span>
            </button>
          </div>
          <nav className="flex-1 px-3 py-3" aria-label="전체 메뉴" data-testid="drawer-nav">
            {groups.map((g) => (
              <div key={g.id} className="mb-3">
                <p className="px-2 pb-1 text-[0.7rem] font-bold text-ink-3">{g.label}</p>
                {g.items.map((it) => (
                  <MobileLink key={it.href} item={it} group={g.id} active={isActive(it, path)} badge={it.badge ? badges[it.badge] : 0} onGo={() => setDrawer(false)} />
                ))}
              </div>
            ))}
            <div className="mt-2 border-t border-line pt-3">
              <MobileLink item={WHY_ITEM} group="sys" active={path.startsWith("/ax/why")} onGo={() => setDrawer(false)} />
            </div>
            {(me.role === "ceo" || me.role === "office") && (
              <button type="button" onClick={() => (setDrawer(false), setTimeout(() => window.dispatchEvent(new Event("hb:customer-preview")), 60))} className="hov press flex h-12 w-full items-center gap-3 rounded-xl px-2 text-left text-[0.92rem] font-semibold text-ink-2 hover:bg-[#f2f4f7]" data-testid="drawer-preview">
                <span className="gicon" data-g="growth">
                  <Eye size={17} aria-hidden />
                </span>
                고객 화면 미리보기
              </button>
            )}
          </nav>
          <div className="border-t border-line px-4 py-3">
            <Button size="sm" variant="secondary" icon={<LogOut size={15} />} onClick={() => void logout().then(() => router.replace("/login"))} data-testid="drawer-logout">
              로그아웃
            </Button>
            <p className="mt-3 text-[0.66rem] text-ink-3">
              Developed by <b>미래에이아이랩</b>
            </p>
          </div>
        </div>
      </Drawer>
      <PrefsModal open={prefsOpen} onClose={() => setPrefsOpen(false)} />

      <ForcePasswordChange />
    </div>
    </CrumbProvider>
  );
}

/**
 * 가설 설정값 안내 (정직성 — 숨기지 않음)
 * PC: 한 줄 전체 문장 · 휴대폰: 고정 상단이 화면의 1/3을 차지하지 않도록 한 줄 요약 + '자세히'로 전체 문장
 */
function HypothesisBanner({ config, cost }: { config: ShellData["config"]; cost: ShellData["cost"] }) {
  const [open, setOpen] = useState(false);
  const full = (
    <>
      제조조건 v{config.version}
      {config.status === "CONFIRMED" ? (
        <>
          {" "}공장 확인됨 · 원가 설정은 <b>원가표 확인 전</b>입니다
        </>
      ) : (
        <>
          은 <b>가설(수정 가능한 데모 설정값)</b>입니다
        </>
      )}
      {cost && ` · 원가 설정 v${cost.version} (${cost.label})`} — 공장 확인 전에는 계산 결과를 참고용으로만 쓰세요.
    </>
  );
  return (
    <div className="border-t border-line bg-warn-soft/60 px-3 text-[0.72rem] text-warn sm:px-5" data-testid="hypothesis-banner">
      <p className="hidden py-1 lg:block">{full}</p>
      <div className="lg:hidden">
        <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-h-7 w-full items-center gap-2 py-0.5 text-left" data-testid="hypothesis-toggle">
          <span className="min-w-0 flex-1 truncate">
            <b>가설 설정값</b> ·{" "}
            {[config.status !== "CONFIRMED" && `제조조건 v${config.version}`, cost?.confirmed === false && `원가 v${cost.version}`].filter(Boolean).join(" · ")} — 계산은 참고용
          </span>
          <span className="shrink-0 font-semibold underline underline-offset-2">{open ? "접기" : "자세히"}</span>
        </button>
        {open && <p className="pb-1.5" data-testid="hypothesis-full">{full}</p>}
      </div>
    </div>
  );
}

/** 서랍 맨 위: 지금 보고 있는 화면 */
function DrawerPlace() {
  const place = useCurrentPlace();
  if (!place) return null;
  return (
    <p className="mt-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-[0.74rem] text-ink-2" data-testid="drawer-place">
      <span className="font-bold text-ink-3">현재 위치</span> {place}
    </p>
  );
}

function SideLink({ item, group, active, badge = 0, compact }: { item: NavItem; group: string; active: boolean; badge?: number; compact?: boolean }) {
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      title={compact ? item.label : undefined}
      aria-current={active ? "page" : undefined}
      className={cx(
        "hov press group relative flex items-center rounded-xl text-[0.86rem] font-semibold",
        compact ? "h-11 justify-center" : "h-10 gap-2.5 px-2",
        active ? "bg-[var(--t-shell-active-bg)] text-[var(--t-shell-strong)]" : "text-[var(--t-shell-text)] hover:bg-[var(--t-shell-hover)]",
      )}
      data-testid={`nav-${item.href.replace(/\//g, "-").slice(1)}`}
    >
      <span className="gicon" data-g={group}>
        <Icon size={17} aria-hidden />
      </span>
      {!compact && <span className="min-w-0 flex-1 truncate">{item.label}</span>}
      {badge > 0 && (compact ? <span className="num absolute right-1.5 top-1 min-w-[1rem] rounded-full bg-bad px-1 text-center text-[0.58rem] font-bold leading-4 text-white">{badge}</span> : <span className="num rounded-full bg-bad px-1.5 text-[0.68rem] font-bold leading-5 text-white">{badge > 99 ? "99+" : badge}</span>)}
    </Link>
  );
}

function MobileLink({ item, group, active, badge = 0, onGo }: { item: NavItem; group: string; active: boolean; badge?: number; onGo: () => void }) {
  const Icon = item.icon;
  return (
    <Link href={item.href} onClick={onGo} aria-current={active ? "page" : undefined} className={cx("hov press flex h-12 items-center gap-3 rounded-xl px-2 text-[0.92rem] font-semibold", active ? "bg-active-soft text-tink" : "text-ink-2 hover:bg-[#f2f4f7]")}>
      <span className="gicon" data-g={group}>
        <Icon size={17} aria-hidden />
      </span>
      <span className="flex-1">{item.label}</span>
      {badge > 0 && <span className="num rounded-full bg-bad px-1.5 text-[0.7rem] font-bold leading-5 text-white">{badge}</span>}
    </Link>
  );
}

/** 대표·사무실: 특정 거래처가 보는 포털 화면을 그대로(같은 서버 권한·RLS) 읽기 전용으로 열어본다 */
function PreviewButton({ compact }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const router = useRouter();
  // 상단 버튼이 없는 좁은 화면에서는 전체 메뉴·화면 설정에서 연다 (같은 기능)
  useEffect(() => {
    const on = () => setOpen(true);
    window.addEventListener("hb:customer-preview", on);
    return () => window.removeEventListener("hb:customer-preview", on);
  }, []);
  const opts = useQuery<{ customers: { id: string; name: string; segment: string; status: string }[] }>(open ? "form.options" : null, {});
  const list = (opts.data?.customers ?? []).filter((c) => !q || c.name.includes(q));
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title="고객 화면 미리보기" aria-label="고객 화면 미리보기" className="hov press hidden h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-line px-2.5 text-[0.78rem] font-semibold text-ink-2 hover:border-line-strong hover:bg-surface-2 sm:inline-flex" data-testid="preview-open">
        <Eye size={16} aria-hidden /> {!compact && <span className="hidden min-[1400px]:inline">고객 화면 미리보기</span>}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="어느 거래처의 화면을 볼까요?">
        <p className="mb-3 text-[0.82rem] text-ink-3">선택한 거래처 계정과 같은 서버 권한으로 포털을 엽니다. 원가·마진·다른 거래처 정보는 서버에서 제외되어 화면에 도착하지 않으며, 저장은 할 수 없습니다(읽기 전용).</p>
        <Input type="search" placeholder="거래처 이름 검색" value={q} onChange={(e) => setQ(e.target.value)} aria-label="거래처 검색" />
        <div className="mt-3 max-h-[50dvh] space-y-1 overflow-y-auto">
          {opts.loading && <LoadingBlock rows={3} />}
          {list.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => {
                setOpen(false);
                router.push(`/portal?as=${c.id}`);
              }}
              className="hov hov-row flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left"
              data-testid="preview-customer"
            >
              <span className="font-semibold">{c.name}</span>
              <Badge>{c.status === "ACTIVE" ? "거래 중" : c.status === "PROSPECT" ? "잠재" : c.status}</Badge>
            </button>
          ))}
        </div>
      </Modal>
    </>
  );
}
