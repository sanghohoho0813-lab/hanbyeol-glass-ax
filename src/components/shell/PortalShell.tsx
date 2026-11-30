"use client";
/**
 * 거래처 포털 Shell — 거래처 계정 전용. 내부 직원은 ?as=거래처ID 로 '고객 화면 미리보기'(읽기 전용, 서버가 그 거래처 권한·RLS로 조회)만 가능.
 * 주소에 미리보기 대상이 들어 있어 PC ↔ 모바일 미리보기(iframe)도 같은 거래처 화면을 본다.
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, Suspense, useContext, useEffect, useState, type ReactNode } from "react";
import { Eye, History, Home, LogOut, MessageSquare, Plus, UserRound, X } from "lucide-react";
import { setPreviewCustomer, useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { DemoEnterNotice, useDemoAutoEnter } from "@/lib/client/demo";
import { DeviceSwitch } from "@/components/device/DeviceStage";
import { Badge, LinkButton, LoadingBlock, Notice, cx } from "@/components/ui/ui";
import { ViewToggle } from "@/components/view";
import { PortalCrumb } from "./crumb";
import { Brand, ForcePasswordChange, OfflineBanner, PrefsButton } from "./parts";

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
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    setPreviewCustomer(preview);
    setArmed(true);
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

  if (!ready || !me)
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
  return (
    <Ctx.Provider value={{ preview, href, readOnly: !!preview }}>
      <div className="min-h-[calc(100dvh-var(--demo-h,0px))] bg-[#f6f6f4]">
        <OfflineBanner />
        {preview && (
          <div className="no-print sticky top-[var(--demo-h,0px)] z-40 flex flex-wrap items-center justify-between gap-2 bg-[#1d2733] px-4 py-2 text-[0.8rem] text-white" data-testid="preview-banner">
            <span className="inline-flex items-center gap-1.5">
              <Eye size={15} aria-hidden /> 고객 화면 미리보기 · <b>{name || "거래처"}</b> 계정과 같은 서버 권한 · 읽기 전용
            </span>
            <Link href={`/ax/customers/${preview}`} className="hov inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1 font-semibold hover:bg-white/20">
              <X size={14} aria-hidden /> 미리보기 끝내기
            </Link>
          </div>
        )}
        <header className={cx("no-print sticky z-30 border-b border-line/80 bg-white/90 backdrop-blur-md", preview ? "top-[calc(var(--demo-h,0px)+2.25rem)]" : "top-[var(--demo-h,0px)]")}>
          <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 lg:h-16">
            <Link href={href("/portal")} className="shrink-0">
              <Brand sub={false} />
            </Link>
            <span className="hidden shrink-0 whitespace-nowrap rounded-full bg-surface-2 px-2.5 py-0.5 text-[0.72rem] font-bold text-ink-3 xl:inline">거래처 포털</span>
            <nav className="ml-auto hidden min-w-0 items-center gap-1 md:flex" aria-label="포털 메뉴">
              {NAV.map((n) => {
                const on = n.href === "/portal" ? path === "/portal" : path.startsWith(n.href);
                return (
                  <Link key={n.href} href={href(n.href)} aria-current={on ? "page" : undefined} className={cx("hov inline-flex h-10 shrink-0 items-center whitespace-nowrap rounded-xl px-3.5 text-[0.9rem] font-semibold", on ? "bg-active-soft text-tink" : "text-ink-2 hover:bg-[#f1f2f4]")}>
                    {n.label}
                  </Link>
                );
              })}
            </nav>
            <div className="ml-auto flex shrink-0 items-center gap-1 md:ml-1">
              <ViewToggle compact className="hidden xl:block" />
              {appMode !== "demo" && <DeviceSwitch className="hidden xl:inline-flex" />}
              <PrefsButton />
              {!preview && (
                <button type="button" onClick={() => void logout().then(() => router.replace("/login"))} className="hov press rounded-lg p-2 text-ink-3 hover:bg-[#f1f2f4]" aria-label="로그아웃" data-testid="portal-logout">
                  <LogOut size={18} />
                </button>
              )}
            </div>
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
        <nav className="no-print safe-b fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 backdrop-blur-md md:hidden" aria-label="하단 메뉴">
          <ul className="mx-auto grid max-w-lg grid-cols-5">
            {NAV.map((n) => {
              const on = n.href === "/portal" ? path === "/portal" : path.startsWith(n.href);
              return (
                <li key={n.href}>
                  <Link href={href(n.href)} className={cx("press flex h-14 flex-col items-center justify-center gap-0.5 text-[0.68rem] font-semibold", on ? "text-tink" : "text-ink-3")} aria-current={on ? "page" : undefined}>
                    <n.icon size={21} aria-hidden />
                    {n.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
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

