"use client";
/**
 * 현재 위치 표시 (v5.1 §2.4)
 * - PC: 상단에 `업무 그룹 › 현재 화면 › 상세 대상` 경로, 아래 큰 제목
 * - Mobile: 상세 화면이면 뒤로가기(상위 목록 이름을 함께 알림) + 상세 제목 · 활성 하단 탭이 상위 영역을 보여준다
 * - 상세 화면은 usePageCrumb("견적 Q-…")로 상세 대상 이름을 알려준다 (없으면 기본 이름)
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { cx } from "@/components/ui/ui";
import { NAV, WHY_ITEM, isActive, type NavItem } from "./nav";

interface Crumb {
  group: string | null;
  item: NavItem | null;
  /** 상세 화면이면 기본 이름과 돌아갈 목록 */
  detail: { label: string; back: { href: string; label: string } } | null;
}

/** 상세 화면 규칙 — 목록 주소 · 기본 상세 이름 */
const DETAIL: { re: RegExp; label: string; back: { href: string; label: string } }[] = [
  { re: /^\/ax\/quotes\/[^/]+\/print\/[^/]+$/, label: "견적서", back: { href: "$1", label: "견적 상세" } },
  { re: /^\/ax\/production\/plans\/[^/]+\/print$/, label: "작업지시서", back: { href: "$1", label: "생산계획 상세" } },
  { re: /^\/ax\/finance\/shipments\/[^/]+\/print$/, label: "거래명세서 · 출고증", back: { href: "/ax/finance", label: "출하·매출" } },
  { re: /^\/ax\/quotes\/new$/, label: "새 견적 요청", back: { href: "/ax/quotes", label: "견적·수주" } },
  { re: /^\/ax\/quotes\/[^/]+$/, label: "견적 상세", back: { href: "/ax/quotes", label: "견적·수주" } },
  { re: /^\/ax\/orders\/[^/]+$/, label: "주문 상세", back: { href: "/ax/quotes?status=CONVERTED", label: "견적·수주" } },
  { re: /^\/ax\/production\/plans\/[^/]+$/, label: "생산계획 상세", back: { href: "/ax/production", label: "생산계획" } },
  { re: /^\/ax\/customers\/[^/]+$/, label: "거래처 상세", back: { href: "/ax/customers", label: "거래처" } },
];

export function crumbOf(path: string): Crumb {
  let group: string | null = null;
  let item: NavItem | null = null;
  for (const g of NAV)
    for (const i of g.items)
      if (!item && isActive(i, path)) {
        group = g.label;
        item = i;
      }
  if (!item && path.startsWith("/ax/why")) {
    group = "소개";
    item = WHY_ITEM;
  }
  const d = DETAIL.find((x) => x.re.test(path));
  return { group, item, detail: d ? { label: d.label, back: backOf(d.back, path) } : null };
}

/** 출력 문서(…/print/…)의 상위는 목록이 아니라 그 문서를 연 상세 화면 */
function backOf(b: { href: string; label: string }, path: string) {
  return b.href === "$1" ? { ...b, href: path.replace(/\/print(\/[^/]+)?$/, "") } : b;
}

const Ctx = createContext<{ label: string | null; set: (v: string | null) => void }>({ label: null, set: () => {} });

export function CrumbProvider({ children }: { children: ReactNode }) {
  const [label, set] = useState<string | null>(null);
  const path = usePathname();
  // 다른 화면으로 가면 이전 상세 이름을 지운다
  useEffect(() => set(null), [path]);
  return <Ctx.Provider value={{ label, set }}>{children}</Ctx.Provider>;
}

/** 상세 화면이 자기 이름(예: 견적번호·거래처명)을 상단 경로에 알려준다 */
export function usePageCrumb(label: string | null | undefined) {
  const { set } = useContext(Ctx);
  useEffect(() => {
    if (label) set(label);
    return () => set(null);
  }, [label, set]);
}

/** 좁은 칸용 이름 — 사건·계획 번호와 '상세'를 뺀 화면 종류 (예: '주문 HB-2612-0010' → '주문') */
export function shortPlace(label: string): string {
  return label.replace(/\s+(?:[A-Z]{1,4}-[\w-]+|상세)$/, "") || label;
}

/** AX 상단 바의 현재 위치 + 제목 (+ 상세 화면 뒤로가기) */
export function HeaderTitle({ clock }: { clock?: ReactNode }) {
  const path = usePathname();
  const { label } = useContext(Ctx);
  const c = crumbOf(path);
  const title = c.detail ? (label ?? c.detail.label) : (c.item?.label ?? "HANBYEOL GLASS AX");
  return (
    <>
      {c.detail && (
        <Link href={c.detail.back.href} className="hov press -ml-1 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-2 hover:bg-[#eef0f3]" aria-label={`${c.detail.back.label} 목록으로 돌아가기`} title={`${c.detail.back.label} 목록으로`} data-testid="header-back">
          <ChevronLeft size={22} aria-hidden />
        </Link>
      )}
      <div className="min-w-0 flex-1">
        <nav aria-label="현재 위치" className="hidden lg:block" data-testid="breadcrumb">
          <ol className="flex min-w-0 items-center gap-1 text-[0.7rem] font-semibold text-ink-3">
            {c.group && (
              <li className="shrink-0">
                {c.group}
                <span aria-hidden className="ml-1">
                  ›
                </span>
              </li>
            )}
            {c.item && (
              <li className="min-w-0 truncate">
                {c.detail ? (
                  <Link href={c.detail.back.href} className="hov rounded hover:text-ink hover:underline">
                    {c.item.label}
                  </Link>
                ) : (
                  <span aria-current="page">{c.item.label}</span>
                )}
                {c.detail && (
                  <span aria-hidden className="ml-1">
                    ›
                  </span>
                )}
              </li>
            )}
            {c.detail && (
              <li className="min-w-0 truncate" aria-current="page">
                {title}
              </li>
            )}
          </ol>
        </nav>
        {/* 휴대폰은 버튼 5개 사이의 좁은 칸 → 사건번호까지 넣으면 '주문…'으로 잘린다. 종류만 쓰고 번호는 바로 아래 본문 제목에 */}
        <p className={cx("truncate text-[1rem] font-extrabold text-ink lg:text-[1.05rem]")} title={title} data-testid="page-title">
          <span className="lg:hidden">{shortPlace(title)}</span>
          <span className="hidden lg:inline">{title}</span>
        </p>
        {clock}
      </div>
    </>
  );
}

/** 모바일 상단 둘째 줄의 짧은 현재 위치 (PC는 제목 위 경로) — `운영 › 견적·수주 › 견적 HB-…` */
export function MobileCrumb({ className }: { className?: string }) {
  const path = usePathname();
  const { label } = useContext(Ctx);
  const c = crumbOf(path);
  const parts = [c.group, c.item?.label, c.detail ? (label ?? c.detail.label) : null].filter(Boolean) as string[];
  return (
    <p className={cx("min-w-0 truncate text-[0.72rem] font-semibold text-ink-3", className)} aria-label={`현재 위치: ${parts.join(" › ")}`} data-testid="breadcrumb-mobile">
      {parts.map(shortPlace).join(" › ")}
    </p>
  );
}

/** 현재 위치 이름 (전체 메뉴 서랍 맨 위) */
export function useCurrentPlace(): string {
  const path = usePathname();
  const { label } = useContext(Ctx);
  const c = crumbOf(path);
  return [c.group, c.item?.label, c.detail ? (label ?? c.detail.label) : null].filter(Boolean).join(" › ");
}

/** 거래처 포털 상세 화면 위의 경로 · 뒤로가기 (포털은 상단 메뉴가 현재 영역을 이미 보여준다) */
const PORTAL_DETAIL: { re: RegExp; label: string; back: { href: string; label: string } }[] = [
  { re: /^\/portal\/rfq\/[^/]+\/print\/[^/]+$/, label: "견적서", back: { href: "$1", label: "견적 요청 상세" } },
  { re: /^\/portal\/orders\/[^/]+\/print\/[^/]+$/, label: "거래명세서", back: { href: "$1", label: "주문 진행 상세" } },
  { re: /^\/portal\/orders\/[^/]+$/, label: "주문 진행 상세", back: { href: "/portal/history", label: "거래 내역" } },
  { re: /^\/portal\/rfq\/[^/]+$/, label: "견적 요청 상세", back: { href: "/portal/history", label: "거래 내역" } },
];

/** 포털 현재 위치 이름 (상단 둘째 줄·전체 메뉴 서랍) */
export function portalPlace(path: string, nav: { href: string; label: string }[]): string {
  const d = PORTAL_DETAIL.find((x) => x.re.test(path));
  if (d) return `${d.back.label} › ${d.label}`;
  const n = nav.find((x) => (x.href === "/portal" ? path === "/portal" : path.startsWith(x.href)));
  return n?.label ?? "";
}

export function PortalCrumb({ href }: { href: (p: string) => string }) {
  const path = usePathname();
  const d = PORTAL_DETAIL.find((x) => x.re.test(path));
  if (!d) return null;
  const back = backOf(d.back, path);
  // 현재 위치 전체(`거래 내역 › 주문 진행 상세`)는 상단 둘째 줄에 있다 — 여기서는 돌아가기만 (같은 경로를 두 번 쓰지 않음)
  return (
    <nav aria-label="상위 화면" className="no-print mb-2" data-testid="portal-breadcrumb">
      <Link href={href(back.href)} className="hov press -ml-1.5 inline-flex min-h-[44px] items-center gap-0.5 rounded-lg px-1.5 text-[0.84rem] font-semibold text-ink-3 hover:text-ink" data-testid="portal-back" aria-label={`${back.label}${back.label.endsWith("상세") ? "로" : " 목록으로"} 돌아가기 (지금: ${d.label})`}>
        <ChevronLeft size={17} aria-hidden /> {back.label}
      </Link>
    </nav>
  );
}
