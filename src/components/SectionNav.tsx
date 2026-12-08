"use client";
/**
 * 긴 상세 화면의 섹션 목차 (BACKLOG B-07 · 2026-12 UI·UX 회차)
 * - 같은 화면(data-nav-scope 안)의 Section·Disclose 제목(data-nav-label)을 순서대로 모아 상단 고정 칩 막대로 보여준다
 * - 누르면 그 섹션으로 이동 — 간편 보기에서 접혀 있으면 먼저 펼친다 (기능·내용은 같고 위치만 찾기 쉽게)
 * - 지금 보고 있는 섹션은 aria-current + 진한 바탕으로 표시 (색만으로 구분하지 않음)
 * - 휴대폰: 가로로 밀어 보는 칩 · 44px 높이 / PC: 한 줄 칩
 * - 맨 앞 '맨 위·처리' 칩: 처리 버튼(승인·발송 등)이 있는 화면 맨 위로
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";
import { cx } from "@/components/ui/ui";

interface Item {
  key: string;
  label: string;
}

const visible = (el: HTMLElement) => el.offsetParent !== null || el.getClientRects().length > 0;

function scopeOf(el: HTMLElement | null): HTMLElement | null {
  return (el?.closest("[data-nav-scope]") as HTMLElement | null) ?? document.getElementById("main");
}

function targets(scope: HTMLElement | null): HTMLElement[] {
  if (!scope) return [];
  // 안쪽에 또 다른 목차 대상이 들어 있는 바깥 묶음은 제외하지 않는다 — 접힌 Disclose는 안쪽이 아직 없으므로 자기 자신만
  return Array.from(scope.querySelectorAll<HTMLElement>("[data-nav-label]")).filter((el) => visible(el) && !el.closest("[data-nav-skip]"));
}

/** 막대가 상단에 붙었을 때의 아래쪽 위치 (아직 안 붙은 처음 화면에서도 같은 기준으로 이동·표시) */
function stuckBottom(bar: HTMLElement | null): number {
  if (!bar) return 0;
  const top = parseFloat(getComputedStyle(bar).top) || 0;
  return top + bar.offsetHeight;
}

export function SectionNav({ min = 3, testid = "section-nav", topLabel = "맨 위 · 처리", className }: { min?: number; testid?: string; topLabel?: string; className?: string }) {
  const bar = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState<string | null>(null);

  const collect = useCallback(() => {
    const els = targets(scopeOf(bar.current));
    const seen = new Map<string, number>();
    const next = els.map((el) => {
      const label = el.dataset.navLabel!;
      const n = (seen.get(label) ?? 0) + 1;
      seen.set(label, n);
      const key = n > 1 ? `${label}#${n}` : label;
      el.dataset.navKey = key;
      return { key, label };
    });
    setItems((prev) => (prev.length === next.length && prev.every((p, i) => p.key === next[i].key) ? prev : next));
  }, []);

  // 화면 내용이 바뀌면(조회 완료·펼치기·보기 전환) 다시 모은다
  useEffect(() => {
    const scope = scopeOf(bar.current);
    if (!scope) return;
    collect();
    let t: ReturnType<typeof setTimeout> | undefined;
    const mo = new MutationObserver(() => {
      clearTimeout(t);
      t = setTimeout(collect, 120);
    });
    mo.observe(scope, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-nav-label", "data-folded"] });
    return () => {
      clearTimeout(t);
      mo.disconnect();
    };
  }, [collect]);

  // 방금 누른 칩은 이동하는 동안 그대로 표시 (스크롤 계산이 덮어쓰지 않게)
  const lock = useRef<{ key: string; until: number } | null>(null);

  // 지금 보고 있는 섹션: 목차 막대 바로 아래 선을 지난 섹션 중 가장 가까운 것
  // (2열 화면에서 오른쪽 열의 섹션이 문서 순서상 뒤에 있어도 위치로 판단)
  useEffect(() => {
    if (!items.length) return;
    const on = () => {
      if (lock.current && lock.current.until > Date.now()) return setActive(lock.current.key);
      const scope = scopeOf(bar.current);
      // 막대 아래 화면 윗부분(최대 160px)에 걸친 섹션을 '지금 보는 섹션'으로
      const line = stuckBottom(bar.current) + Math.min(160, window.innerHeight * 0.25);
      const els = targets(scope).map((el) => ({ key: el.dataset.navKey ?? null, top: el.getBoundingClientRect().top }));
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
      const pool = atBottom ? els.filter((e) => e.top < window.innerHeight) : els.filter((e) => e.top <= line);
      const best = pool.reduce<{ key: string | null; top: number } | null>((a, e) => (!a || e.top > a.top ? e : a), null);
      setActive(best?.key ?? null);
    };
    // 스크롤마다가 아니라 화면을 그릴 때 한 번만 계산
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        on();
      });
    };
    on();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, [items]);

  // 목차 높이를 스크롤 여백(scroll-padding)에 더한다 — 앵커·포커스 이동이 목차 밑에 숨지 않게
  useEffect(() => {
    const el = bar.current;
    if (!el || !items.length) return;
    const set = () => document.documentElement.style.setProperty("--toc-h", `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => {
      ro.disconnect();
      document.documentElement.style.removeProperty("--toc-h");
    };
  }, [items.length]);

  // 지금 칩이 막대 밖에 있으면 막대만 가로로 맞춘다 (화면 전체는 움직이지 않음)
  useEffect(() => {
    const s = strip.current;
    const chip = s?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!s || !chip) return;
    const l = chip.offsetLeft - s.offsetLeft;
    if (l < s.scrollLeft || l + chip.offsetWidth > s.scrollLeft + s.clientWidth) s.scrollTo({ left: Math.max(0, l - 24), behavior: "smooth" });
  }, [active]);

  const go = (key: string) => {
    const scope = scopeOf(bar.current);
    const find = () => scope?.querySelector<HTMLElement>(`[data-nav-key="${CSS.escape(key)}"]`) ?? null;
    const el = find();
    if (!el) return;
    // 간편 보기에서 접혀 있으면 먼저 펼친다 (Section 접기 · Disclose)
    const toggle = el.querySelector<HTMLElement>(':scope > button[aria-expanded="false"]');
    toggle?.click();
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const t = find() ?? el;
        const offset = stuckBottom(bar.current) + 8;
        window.scrollTo({ top: window.scrollY + t.getBoundingClientRect().top - offset, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
        // 키보드·화면 읽기: 이동한 섹션 제목으로 포커스 (제목은 원래 포커스를 받지 않으므로 -1)
        const head = t.querySelector<HTMLElement>("h2, h3") ?? t;
        if (!head.hasAttribute("tabindex")) head.setAttribute("tabindex", "-1");
        head.focus({ preventScroll: true });
        lock.current = { key, until: Date.now() + 900 };
        setActive(key);
      }),
    );
  };

  const hidden = items.length < min;
  return (
    <nav
      ref={bar}
      aria-label="이 화면의 목차"
      className={cx("no-print sticky z-20 -mx-3 bg-canvas/95 px-3 py-1 backdrop-blur-md sm:-mx-5 sm:px-5 lg:-mx-7 lg:px-7", hidden && "hidden", className)}
      style={{ top: "calc(var(--demo-h, 0px) + var(--app-head-h, 0px))" }}
      data-nav-skip
      data-testid={testid}
    >
      <div ref={strip} className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} className="hov press inline-flex h-[44px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-line bg-surface px-3 text-[0.78rem] font-semibold text-ink-2 lg:h-9" data-testid={`${testid}-top`}>
          <ArrowUp size={14} aria-hidden /> {topLabel}
        </button>
        {items.map((it) => {
          const on = active === it.key;
          return (
            <button
              key={it.key}
              type="button"
              onClick={() => go(it.key)}
              aria-current={on ? "true" : undefined}
              className={cx("hov press inline-flex h-[44px] shrink-0 items-center whitespace-nowrap rounded-full px-3 text-[0.78rem] lg:h-9", on ? "bg-ink font-bold text-white" : "border border-line bg-surface font-semibold text-ink-2 hover:bg-surface-2")}
              data-testid={`${testid}-item`}
            >
              {it.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
