"use client";
/**
 * 공개 화면 공통 틀 (홈·제품·견적 안내) — 그림(일러스트)과 '참고 이미지' 표시를 붙인 제품 사진만 사용: 실제 시설·시공 실적으로 오인될 이미지를 쓰지 않는다
 * 모바일: ☰ → 왼쪽 메뉴 (PC 상단 메뉴와 같은 항목·순서 — 화면이 좁아도 메뉴가 사라지지 않게)
 */
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Menu } from "lucide-react";
import { Drawer } from "@/components/ui/overlay";
import { useSession } from "@/lib/client/session";
import { homeOf } from "@/components/device/DemoBar";
import { Brand } from "@/components/shell/parts";
import { LinkButton } from "@/components/ui/ui";

export function PublicShell({ children }: { children: ReactNode }) {
  const { mode: appMode, me } = useSession();
  const [menu, setMenu] = useState(false);
  const links = [
    { href: "/products/tempered", label: "제품" },
    { href: "/quote", label: "견적 요청 안내" },
    { href: "/#register", label: "거래처 등록" },
  ];
  return (
    <div className="min-h-dvh bg-[#fbfbfa] text-ink">
      <header className="sticky top-[var(--demo-h,0px)] z-30 border-b border-line/80 bg-white/85 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-3 px-4 sm:px-6">
          <button type="button" onClick={() => setMenu(true)} className="hov press -ml-2 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-2 hover:bg-[#f1f2f4] md:hidden" aria-label="전체 메뉴 열기" aria-haspopup="dialog" data-testid="public-menu-open">
            <Menu size={22} aria-hidden />
          </button>
          <Link href="/" className="min-w-0">
            <Brand sub={false} />
          </Link>
          <nav className="ml-auto hidden items-center gap-1 text-[0.86rem] font-semibold text-ink-2 md:flex" aria-label="공개 메뉴">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className="hov rounded-lg px-3 py-2 hover:bg-[#f1f2f4]">
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2 md:ml-2">
            {me ? (
              <LinkButton href={homeOf(me.role)} variant="primary" size="sm">
                {me.role === "customer" ? "거래처 포털" : "AX 업무 화면"}
              </LinkButton>
            ) : (
              <LinkButton href="/login" variant="primary" size="sm">
                로그인
              </LinkButton>
            )}
          </div>
        </div>
        {appMode === "demo" && (
          <p className="border-t border-line/70 bg-warn-soft/60 px-4 py-0.5 text-center text-[0.68rem] font-semibold text-warn" data-testid="demo-badge">
            DEMO · 가상 데이터 — 실제 거래처·주문·금액이 아닙니다
          </p>
        )}
      </header>
      <Drawer open={menu} onClose={() => setMenu(false)} title="전체 메뉴" side="left" testid="public-menu">
        <nav className="px-3 py-3" aria-label="공개 메뉴">
          {links.map((l) => (
            <Link key={l.href} href={l.href} onClick={() => setMenu(false)} className="hov press flex h-12 items-center rounded-xl px-3 text-[0.94rem] font-semibold text-ink-2 hover:bg-[#f2f4f7]">
              {l.label}
            </Link>
          ))}
          <Link href={me ? homeOf(me.role) : "/login"} onClick={() => setMenu(false)} className="hov press mt-2 flex h-12 items-center rounded-xl px-3 text-[0.94rem] font-semibold text-ink-2 hover:bg-[#f2f4f7]">
            {me ? (me.role === "customer" ? "거래처 포털" : "AX 업무 화면") : "직원·거래처 로그인"}
          </Link>
        </nav>
      </Drawer>
      <main>{children}</main>
      <footer className="border-t border-line bg-white">
        <div className="mx-auto grid max-w-6xl gap-4 px-4 py-8 text-[0.78rem] text-ink-3 sm:grid-cols-2 sm:px-6">
          <div>
            <p className="font-bold text-ink-2">㈜한별강화</p>
            <p className="mt-1">강화·배강도·접합 판유리 가공 (B2B)</p>
            <p className="mt-1">이 화면의 그림·사진은 설명용 일러스트와 참고 이미지이며 실제 공장·생산품·시공 사진이 아닙니다.</p>
          </div>
          <div className="sm:text-right">
            <p>
              <Link href="/login" className="hover:underline">
                직원·거래처 로그인
              </Link>
            </p>
            <p className="mt-2">
              Developed by <b className="text-ink-2">미래에이아이랩</b>
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}

/** 판유리 겹침 일러스트 (SVG · 외부 이미지 없음) */
export function GlassIllustration({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 520 380" className={className} role="img" aria-label="판유리 패널을 표현한 설명용 그림 (실제 사진 아님)">
      <defs>
        <linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#e9f1f6" />
          <stop offset="1" stopColor="#c9dbe6" />
        </linearGradient>
        <linearGradient id="g2" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6f9fb" stopOpacity=".95" />
          <stop offset="1" stopColor="#d7e5ee" stopOpacity=".8" />
        </linearGradient>
        <linearGradient id="shine" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".75" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect x="30" y="300" width="460" height="10" rx="5" fill="#e3e6ea" />
      <g transform="translate(70 40) skewY(-6)">
        <rect width="220" height="250" rx="6" fill="url(#g1)" stroke="#a9bfcd" strokeWidth="1.5" />
        <rect x="18" y="-6" width="26" height="262" fill="url(#shine)" opacity=".6" />
      </g>
      <g transform="translate(170 70) skewY(-6)">
        <rect width="230" height="230" rx="6" fill="url(#g2)" stroke="#9fb6c5" strokeWidth="1.5" />
        <rect x="40" y="-6" width="20" height="242" fill="url(#shine)" opacity=".7" />
        <circle cx="200" cy="34" r="7" fill="none" stroke="#9fb6c5" strokeWidth="1.5" />
      </g>
      <g transform="translate(300 120) skewY(-6)">
        <rect width="160" height="180" rx="6" fill="#eef4f8" fillOpacity=".85" stroke="#93abbb" strokeWidth="1.5" />
        <rect x="4" y="4" width="152" height="172" rx="4" fill="none" stroke="#D47A4A" strokeOpacity=".55" strokeWidth="1.2" strokeDasharray="5 5" />
      </g>
      <rect x="62" y="318" width="120" height="6" rx="3" fill="#D47A4A" opacity=".85" />
    </svg>
  );
}
