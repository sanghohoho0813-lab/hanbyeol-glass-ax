"use client";
/**
 * 데모 배포 전용 상단 바 — "가상 데이터" 명시 · 역할별 원클릭 로그인(실제 세션·실제 서버 권한) · 데모 초기화 · 투어 · 시연 모드
 * 운영(live) 배포에서는 렌더되지 않고, 서버의 데모 API도 404를 돌려준다.
 */
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Building2, ChevronDown, LayoutDashboard, Play, Presentation, RotateCcw, Sparkles, UserRound } from "lucide-react";
import { call } from "@/lib/client/api";
import { demoAccounts, demoLogin, pickDemo, rememberDemo, setLoggedOut, type DemoSide } from "@/lib/client/demo";
import { broadcastSession, useSession } from "@/lib/client/session";
import { DeviceSwitch } from "@/components/device/DeviceStage";
import { ROLE_LABEL, type Role } from "@/lib/shared/roles";
import { Modal, useToast } from "@/components/ui/overlay";
import { Button, cx } from "@/components/ui/ui";

type Account = import("@/lib/client/demo").DemoAccount;

export const homeOf = (role: Role | undefined) => (role === "customer" ? "/portal" : "/ax");

export function DemoBar() {
  const { me, reload } = useSession();
  const router = useRouter();
  const path = usePathname();
  const toast = useToast();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [temporaryDb, setTemporaryDb] = useState(false);
  const [open, setOpen] = useState(false);
  const [reset, setReset] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    demoAccounts()
      .then((r) => {
        setAccounts(r.accounts);
        setTemporaryDb(r.temporaryDb);
      })
      .catch(() => setAccounts([]));
  }, [me?.id]);

  // 상단 바 높이 → 다른 고정 요소(모바일 프레임·사이드바)의 기준
  useEffect(() => {
    const el = bar.current;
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

  useEffect(() => {
    if (!open) return;
    const on = (e: MouseEvent) => !menu.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", on);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", on);
      document.removeEventListener("keydown", key);
    };
  }, [open]);

  async function loginAs(a: Account) {
    setBusy(a.id);
    // 서버가 막 시작돼 데모 데이터를 만드는 중이면 오래 걸린다 — 멈춘 것처럼 보이지 않게 안내
    const slow = setTimeout(() => toast("ok", "데모 데이터를 준비하고 있습니다 · 서버가 새로 시작된 경우 처음 한 번 30초 정도 걸릴 수 있습니다."), 2500);
    try {
      // 내부 ↔ 거래처를 오갈 때는 화면을 새로 연다 — 이전 역할의 화면이 새 권한으로 다시 조회되며 '권한 없음'이 잠깐 보이는 것을 막는다
      const crossing = !me || (me.role === "customer") !== (a.role === "customer");
      if (crossing) {
        await call("/api/demo/login", { json: { memberId: a.id } });
        rememberDemo(a);
        setLoggedOut(false);
        broadcastSession();
        window.location.assign(homeOf(a.role));
        return;
      }
      await demoLogin(a, reload);
      setOpen(false);
      router.push(homeOf(a.role));
      toast("ok", `${a.customerName ?? "한별강화"} · ${a.name} (${ROLE_LABEL[a.role]})로 전환했습니다.`);
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      clearTimeout(slow);
      setBusy(null);
    }
  }

  /** 한 번에 AX 업무 화면 ↔ 거래처 포털 (로그인 화면 없이 — 마지막에 고른 역할·거래처로) */
  const side: DemoSide | null = path.startsWith("/ax") ? "internal" : path.startsWith("/portal") && me?.role !== "ceo" && me?.role !== "office" && me?.role !== "production" ? "customer" : null;
  async function go(to: DemoSide) {
    const mine = me && (to === "customer" ? me.role === "customer" : me.role !== "customer");
    if (mine) return router.push(to === "customer" ? "/portal" : "/ax");
    const a = pickDemo(accounts.length ? accounts : (await demoAccounts().catch(() => ({ accounts: [] as Account[] }))).accounts, to);
    if (!a) return toast("bad", "데모 계정을 불러오지 못했습니다. 잠시 후 다시 눌러주세요.");
    await loginAs(a);
  }

  async function doReset() {
    setBusy("reset");
    try {
      await call("/api/demo/reset", { json: {} });
      broadcastSession();
      // 진행 중이던 시연 코스도 지운다 (지워진 데이터의 번호로 다시 이어 가지 않게)
      try {
        sessionStorage.removeItem("hb-course");
      } catch {
        // 저장소를 못 쓰는 브라우저 — 무시
      }
      // 모든 화면 캐시·로그인 상태를 깨끗하게 새로 연다 — 데모는 같은 쪽(내부/거래처)의 같은 역할로 바로 다시 들어간다
      window.location.assign(path.startsWith("/portal") ? "/portal" : "/ax");
    } catch (e) {
      toast("bad", (e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const internal = accounts.filter((a) => a.role !== "customer");
  const customers = accounts.filter((a) => a.role === "customer");

  return (
    <>
      <div ref={bar} className="no-print sticky top-0 z-[45] border-b border-[#2a2f36] bg-[#14171c] text-white" data-testid="demo-bar">
        <div className="mx-auto flex h-11 max-w-[1800px] items-center gap-1.5 px-2 text-[0.74rem] sm:gap-2 sm:px-4 sm:text-[0.78rem]">
          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#D47A4A]/20 px-2.5 py-0.5 font-bold text-[#F2B48F]" title="이 화면의 회사·거래처·주문·금액은 모두 가상의 데모 데이터입니다.">
            <span className="h-1.5 w-1.5 rounded-full bg-[#F2B48F]" aria-hidden /> 데모<span className="hidden sm:inline"> · 가상 데이터</span>
          </span>
          <span className="hidden min-w-0 flex-1 truncate text-[#aab2bd] xl:inline" title={temporaryDb ? "공유 DB 없이 서버 메모리 임시 DB로 동작 — 서버가 새로 시작되면 처음 데모 상태로 돌아갑니다" : undefined}>
            {temporaryDb && <b className="mr-1 text-[#F2B48F]">임시 서버 ·</b>}실제 ㈜한별강화의 실적·시설·거래처가 아닙니다 · 제조조건·원가는 수정 가능한 가설 설정값
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <div role="group" aria-label="화면 전환 (로그인 없이)" className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-white/10 p-0.5" data-testid="demo-switch">
              <button type="button" onClick={() => void go("internal")} disabled={!!busy} aria-pressed={side === "internal"} className={cx("hov press inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2 font-bold disabled:opacity-60", side === "internal" ? "bg-white text-[#14171c]" : "text-[#d5dae1] hover:bg-white/10")} data-testid="switch-ax" title="한별강화 내부 AX 업무 화면 (마지막에 고른 역할, 처음엔 대표)">
                <LayoutDashboard size={14} aria-hidden /> AX<span className="hidden 2xl:inline"> 업무 화면</span>
              </button>
              <button type="button" onClick={() => void go("customer")} disabled={!!busy} aria-pressed={side === "customer"} className={cx("hov press inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md px-2 font-bold disabled:opacity-60", side === "customer" ? "bg-white text-[#14171c]" : "text-[#d5dae1] hover:bg-white/10")} data-testid="switch-portal" title="거래처가 쓰는 B2B 포털 (마지막에 고른 거래처, 처음엔 첫 거래처)">
                <Building2 size={14} aria-hidden /> 거래처<span className="hidden 2xl:inline"> 포털</span>
              </button>
            </div>
            {/* PC · Mobile · PC+Mobile — 어느 화면에서든 (모바일 보기에서도 여기서 다시 바꾼다) */}
            <DeviceSwitch dark className="hidden lg:inline-flex" />
            <div className="relative" ref={menu}>
              <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="menu" className="hov press inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/10 px-2.5 font-semibold hover:bg-white/18" data-testid="persona-switch">
                <UserRound size={15} aria-hidden />
                <span className="hidden max-w-[7.5rem] truncate xl:inline 2xl:max-w-[11rem]">{me ? `${me.name} · ${ROLE_LABEL[me.role]}` : "역할 선택"}</span>
                <span className="sr-only xl:hidden">{me ? `${me.name} · ${ROLE_LABEL[me.role]} (역할 바꾸기)` : "역할 선택"}</span>
                <ChevronDown size={14} aria-hidden />
              </button>
              {open && (
                <div role="menu" className="sheet-in absolute right-0 top-10 z-50 w-[min(92vw,320px)] overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-2xl">
                  <p className="border-b border-line px-4 py-2.5 text-[0.74rem] text-ink-3">
                    역할을 고르면 로그인 화면 없이 실제 세션으로 바뀝니다. 권한은 서버·DB에서 확인합니다.
                    {temporaryDb && <span className="mt-1 block font-semibold text-warn">이 데모 서버는 공유 DB 없이 서버 메모리 임시 DB로 동작합니다. 한동안 쓰지 않으면 처음 데모 상태로 돌아갈 수 있습니다.</span>}
                  </p>
                  <MenuGroup title="㈜한별강화 내부" items={internal} me={me?.id} busy={busy} onPick={loginAs} />
                  <MenuGroup title="거래처 (B2B 포털)" items={customers} me={me?.id} busy={busy} onPick={loginAs} />
                </div>
              )}
            </div>
            <button type="button" onClick={() => window.dispatchEvent(new Event("hb:tour"))} className="hov press hidden h-8 items-center gap-1.5 rounded-lg px-2 font-semibold text-[#d5dae1] hover:bg-white/10 sm:inline-flex xl:px-2.5" data-testid="tour-start" aria-label="화면 투어" title="화면 투어">
              <Sparkles size={15} aria-hidden /> <span className="hidden 2xl:inline">투어</span>
            </button>
            <button type="button" onClick={() => window.dispatchEvent(new Event("hb:present"))} className="hov press hidden h-8 items-center gap-1.5 rounded-lg px-2 font-semibold text-[#d5dae1] hover:bg-white/10 sm:inline-flex xl:px-2.5" data-testid="present-start" aria-label="화면별 설명" title="화면별 설명 (데이터를 바꾸지 않음)">
              <Presentation size={15} aria-hidden /> <span className="hidden 2xl:inline">설명</span>
            </button>
            <button type="button" onClick={() => window.dispatchEvent(new Event("hb:course"))} className="hov press hidden h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[#F2B48F] px-2.5 font-bold text-[#1b232c] hover:brightness-105 sm:inline-flex" data-testid="course-start" title="거래처 포털 ↔ 내부 AX를 오가며 한 사건을 끝까지 실행 (3~5분)">
              <Play size={14} aria-hidden /> 시연 코스
            </button>
            <button type="button" onClick={() => setReset(true)} className="hov press inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 font-semibold text-[#d5dae1] hover:bg-white/10 sm:px-2.5" data-testid="demo-reset" aria-label="데모 초기화">
              <RotateCcw size={15} aria-hidden /> <span className="hidden 2xl:inline">초기화</span>
            </button>
          </div>
        </div>
      </div>
      <Modal
        open={reset}
        onClose={() => setReset(false)}
        title="데모 데이터 초기화"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReset(false)}>
              닫기
            </Button>
            <Button variant="danger" busy={busy === "reset"} onClick={doReset} data-testid="demo-reset-confirm">
              처음 상태로 되돌리기
            </Button>
          </>
        }
      >
        <p className="text-[0.9rem] text-ink-2">데모 시연 중 만든 견적·주문·생산 기록을 모두 지우고, 같은 시나리오(가상 거래처 5곳 · 진행 중 주문 · 오늘 들어온 견적 요청 3건)로 다시 만듭니다.</p>
        <p className="mt-2 text-[0.8rem] text-ink-3">데모 DB에서만 동작합니다. 운영 DB에는 이 기능이 없습니다. 기존 로그인 세션은 모두 끊기고, 지금 보던 쪽(내부 AX / 거래처 포털)의 같은 역할로 다시 들어갑니다.</p>
      </Modal>
    </>
  );
}

function MenuGroup({ title, items, me, busy, onPick }: { title: string; items: Account[]; me?: string; busy: string | null; onPick: (a: Account) => void }) {
  if (!items.length) return null;
  return (
    <div className="py-1.5">
      <p className="px-4 pb-1 pt-1 text-[0.7rem] font-bold text-ink-3">{title}</p>
      {items.map((a) => (
        <button
          key={a.id}
          type="button"
          role="menuitem"
          disabled={!!busy}
          onClick={() => onPick(a)}
          className={cx("hov hov-row flex w-full items-center gap-3 px-4 py-2 text-left disabled:opacity-60", me === a.id && "bg-active-soft")}
          data-testid={`persona-${a.role}${a.customerName ? "-" + a.customerName : ""}`}
        >
          <span className={cx("flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[0.78rem] font-bold", a.role === "customer" ? "bg-[#eef0f3] text-ink-2" : "bg-ink text-white")}>{a.name.slice(0, 1)}</span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[0.86rem] font-semibold">
              {a.name} <span className="font-normal text-ink-3">{a.title}</span>
            </span>
            <span className="block truncate text-[0.74rem] text-ink-3">{a.customerName ? `${a.customerName} · 거래처` : ROLE_LABEL[a.role]}</span>
          </span>
          {busy === a.id ? <span className="text-[0.72rem] text-ink-3">전환 중…</span> : me === a.id ? <span className="text-[0.72rem] font-bold text-tink">현재</span> : null}
        </button>
      ))}
    </div>
  );
}
