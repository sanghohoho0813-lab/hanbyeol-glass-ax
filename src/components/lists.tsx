"use client";
/** 긴 목록 공통 — 검색(서버) · '더 보기' · 전체 건수 */
import { useEffect, useState } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import { Button, Input, cx } from "@/components/ui/ui";

/** 첫 화면에 보이는 건수와 한 번에 더 불러오는 건수 */
export const PAGE = 50;
const MAX = 1000;

/** 목록 상태: 검색어(입력을 멈춘 뒤 서버에 묻는다)와 보여 줄 건수 */
export function useListArgs(step = PAGE) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(step);
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(text.trim());
      setLimit(step);
    }, 250);
    return () => clearTimeout(t);
  }, [text, step]);
  return { text, setText, q, limit, more: () => setLimit((n) => Math.min(MAX, n + step * 2)), reset: () => setLimit(step), args: { ...(q ? { q } : {}), limit } };
}
export type ListArgs = ReturnType<typeof useListArgs>;

export function ListSearch({ list, placeholder, busy, className }: { list: ListArgs; placeholder: string; busy?: boolean; className?: string }) {
  return (
    <div className={cx("relative w-full max-w-xs", className)}>
      <Search size={16} className={cx("pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3", busy && list.q && "motion-safe:animate-pulse")} aria-hidden />
      <Input value={list.text} onChange={(e) => list.setText(e.target.value)} placeholder={placeholder} className={cx("pl-9", list.text && "pr-11")} aria-label={`목록에서 찾기 (${placeholder})`} data-testid="list-search" />
      {list.text && (
        <button type="button" onClick={() => list.setText("")} aria-label="검색어 지우기" className="hov press absolute right-0 top-1/2 inline-flex size-[44px] -translate-y-1/2 items-center justify-center rounded-xl text-ink-3">
          <X size={16} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** 목록 끝: 몇 건 중 몇 건을 보고 있는지 항상 알린다 (잘린 목록을 전체로 오해하지 않게) */
export function MoreRow({ shown, total, onMore, busy, unit = "건", hint, className, flush }: { /** 위 표가 이미 선을 가질 때 */ flush?: boolean; shown: number; total: number; onMore?: () => void; busy?: boolean; unit?: string; hint?: string; className?: string }) {
  if (total <= shown && total <= PAGE) return null;
  const left = total - shown;
  return (
    <div className={cx("flex flex-wrap items-center justify-center gap-x-3 gap-y-2 px-4 py-3 text-[0.82rem] text-ink-3", !flush && "border-t border-line", className)} data-testid="list-more-row">
      <span className="num" aria-live="polite">
        {left > 0 ? `전체 ${total.toLocaleString()}${unit} 중 ${shown.toLocaleString()}${unit} 표시` : `전체 ${total.toLocaleString()}${unit}`}
        {left > 0 && hint && ` · ${hint}`}
      </span>
      {left > 0 && onMore && shown < MAX && (
        <Button size="sm" variant="secondary" busy={busy} onClick={onMore} icon={<ChevronDown size={15} />} data-testid="list-more">
          더 보기
        </Button>
      )}
      {left > 0 && onMore && shown >= MAX && <span>더 오래된 기록은 검색하거나 CSV로 내보내세요.</span>}
    </div>
  );
}
