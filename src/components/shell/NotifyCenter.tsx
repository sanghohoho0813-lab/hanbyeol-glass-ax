"use client";
/**
 * 알림 센터 — 상단 종 아이콘 (PC·휴대폰 같음). 서버가 역할·거래처에 맞는 알림만 돌려준다.
 * 화면 안 알림이다: 문자·카카오톡·이메일로 보내지 않는다 (안내 문구로 알린다).
 */
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { AlertTriangle, Bell, CheckCheck, ClipboardList, Factory, FileText, MessageSquare, Package, Truck, UserRound, type LucideIcon } from "lucide-react";
import { runCommand, useQuery } from "@/lib/client/data";
import { ago, day, hm, ymd } from "@/lib/client/format";
import { Drawer, useToast } from "@/components/ui/overlay";
import { Button, Empty, ErrorBox, LoadingBlock, Tabs, cx } from "@/components/ui/ui";

interface Item {
  id: string;
  kind: string;
  title: string;
  body: string;
  href: string;
  created_at: string;
  read: boolean;
  urgent: boolean;
  mine?: boolean;
}

const iconOf = (k: string): LucideIcon =>
  k.startsWith("INQUIRY") ? MessageSquare : k.startsWith("SHIPMENT") ? Truck : k.startsWith("INVOICE") || k.startsWith("PAYMENT") ? FileText : k.startsWith("ORDER") ? Package : k.startsWith("PLAN") || k.startsWith("PRODUCTION") || k === "PRIORITY_CHANGED" ? Factory : k === "DEFECT_FOUND" ? AlertTriangle : k === "REQUEST_REASSIGNED" ? UserRound : ClipboardList;

export function NotifyBell({ query, mapHref, readOnly }: { query: "ax.notifications" | "portal.notifications"; mapHref?: (h: string) => string; readOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const q = useQuery<{ items: Item[]; unread: number; unreadDays: number }>(query, {}, { poll: 45_000 });
  // 고객 화면 미리보기(읽기 전용)에서는 '읽음'이 그 거래처의 것이 아니므로 숫자를 보이지 않는다
  const unread = readOnly ? 0 : (q.data?.unread ?? 0);
  const close = useCallback(() => setOpen(false), []);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" title="알림" className="hov press relative inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-xl text-ink-2 hover:bg-[#eef0f3] lg:h-9 lg:min-w-9" data-testid="notify-open">
        <Bell size={18} aria-hidden />
        <span className="sr-only">{unread ? "알림 — 읽지 않음" : "알림"}</span>
        {unread > 0 && (
          <span className="num absolute right-0.5 top-0.5 min-w-[1.05rem] rounded-full bg-bad px-1 text-center text-[0.6rem] font-bold leading-[1.05rem] text-white lg:-right-0.5 lg:-top-0.5" data-testid="notify-badge">
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      <Drawer open={open} onClose={close} title="알림" wide testid="notify-drawer" action={readOnly ? undefined : <ReadAll disabled={!q.data?.unread} />}>
        {open && <Panel q={q} onClose={close} mapHref={mapHref} readOnly={readOnly} internal={query === "ax.notifications"} />}
      </Drawer>
    </>
  );
}

async function markRead(args: { ids?: string[]; all?: boolean }, toast: ReturnType<typeof useToast>) {
  try {
    await runCommand("notify.read", args);
  } catch (e) {
    toast("bad", (e as Error).message);
  }
}

/** 서랍 제목 줄 오른쪽 (휴대폰에서도 탭과 줄이 갈리지 않게) */
function ReadAll({ disabled }: { disabled: boolean }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="ghost"
      className="px-3 text-[0.84rem]"
      icon={<CheckCheck size={16} aria-hidden />}
      busy={busy}
      disabled={disabled}
      onClick={async () => {
        setBusy(true);
        await markRead({ all: true }, toast);
        setBusy(false);
      }}
      data-testid="notify-read-all"
    >
      모두 읽음
    </Button>
  );
}

function Panel({ q, onClose, mapHref, readOnly, internal }: { q: ReturnType<typeof useQuery<{ items: Item[]; unread: number; unreadDays: number }>>; onClose: () => void; mapHref?: (h: string) => string; readOnly?: boolean; internal: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [tab, setTab] = useState<"all" | "unread" | "mine">("all");
  const items = useMemo(() => q.data?.items ?? [], [q.data]);
  const isNew = (n: Item) => !readOnly && !n.read;
  const shown = items.filter((n) => (tab === "unread" ? isNew(n) : tab === "mine" ? n.mine : true));
  const today = ymd(new Date());
  const yesterday = ymd(new Date(Date.now() - 86_400_000));
  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    for (const n of shown) {
      const d = ymd(n.created_at);
      m.set(d, [...(m.get(d) ?? []), n]);
    }
    return [...m.entries()];
  }, [shown]);

  const read = (args: { ids: string[] }) => (readOnly ? Promise.resolve() : markRead(args, toast));
  const openItem = (n: Item) => {
    // 읽음 저장을 기다리지 않고 이동한다 (실패하면 알림만 다시 새 알림으로 남는다)
    if (isNew(n)) void read({ ids: [n.id] });
    onClose();
    router.push(mapHref ? mapHref(n.href) : n.href);
  };
  const mine = items.filter((n) => n.mine).length;
  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 border-b border-line bg-surface px-3 py-2.5 sm:px-4">
        <Tabs value={tab} onChange={setTab} items={[{ id: "all", label: "전체" }, ...(readOnly ? [] : [{ id: "unread" as const, label: "안 읽음", count: q.data?.unread || undefined }]), ...(internal && mine ? [{ id: "mine" as const, label: "내 담당", count: mine }] : [])]} />
      </div>
      <div className="flex-1 px-2 py-2">
        {q.error && <div className="p-2"><ErrorBox error={q.error} /></div>}
        {q.loading && !q.error && <div className="p-3"><LoadingBlock rows={4} /></div>}
        {q.data && !shown.length && <Empty title={tab === "unread" ? "새 알림이 없습니다." : "알림이 없습니다."} icon={<Bell size={26} />} />}
        {groups.map(([d, list]) => (
          <section key={d} className="mb-2">
            <h3 className="px-2.5 pb-1 pt-2 text-[0.72rem] font-bold text-ink-3">{d === today ? "오늘" : d === yesterday ? `어제 · ${day(d)}` : day(d)}</h3>
            <ul>
              {list.map((n) => {
                const Icon = iconOf(n.kind);
                return (
                  <li key={n.id}>
                    <button type="button" onClick={() => openItem(n)} className="hov hov-row press flex w-full items-start gap-3 rounded-xl px-2.5 py-2.5 text-left" data-testid="notify-item" data-kind={n.kind} data-read={!isNew(n)}>
                      <span className={cx("mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl", n.urgent ? "bg-bad-soft text-bad" : isNew(n) ? "bg-active-soft text-tink" : "bg-surface-2 text-ink-3")}>
                        <Icon size={17} aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className={cx("block text-[0.88rem] leading-snug", isNew(n) ? "font-bold text-ink" : "font-medium text-ink-2")}>
                          {n.title}
                          {isNew(n) && <span className="sr-only"> (새 알림)</span>}
                        </span>
                        {n.body && <span className="mt-0.5 block break-words text-[0.76rem] leading-snug text-ink-3">{n.body}</span>}
                        <span className="num mt-0.5 block text-[0.7rem] text-ink-3">
                          {d === today ? ago(n.created_at) : hm(n.created_at)}
                          {n.mine && <b className="ml-1.5 text-tink">내 담당</b>}
                        </span>
                      </span>
                      {isNew(n) && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-bad" aria-hidden />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
      <p className="safe-b border-t border-line bg-surface-2 px-4 py-2.5 text-[0.72rem] leading-snug text-ink-3" data-testid="notify-scope">
        이 화면 안에서만 알려드립니다 (문자·카카오톡·이메일 발송 아님). 최근 50건 · 숫자는 최근 {q.data?.unreadDays ?? 14}일 동안 읽지 않은 알림입니다.
      </p>
    </div>
  );
}
