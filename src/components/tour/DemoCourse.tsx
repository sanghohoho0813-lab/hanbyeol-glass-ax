"use client";
/**
 * 시연 코스 (데모 전용 · 3~5분) — 거래처 포털과 한별강화 내부 AX를 오가며 한 사건을 끝까지
 * 견적 요청 → 접수·배정 → 제조가능성 판단·견적 → 수락·발주 → 생산계획(원판 최적화) → 재단·강화·접합 → 검사 → 출하 → 인수 → 원가·수익성
 *
 * - 각 단계의 '실행'은 그 일을 하는 계정 권한으로 실제 업무 명령을 실행한다 (서버 /api/demo/course)
 * - 화면은 그 역할로 자동 로그인해 보여준다 (데모 계정 · 실제 세션·서버 권한)
 * - 진행 상황은 이 브라우저 탭에 저장되어 새로고침·역할 전환 후에도 이어진다
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { revealTarget } from "@/components/view";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, Play, Timer, X } from "lucide-react";
import { ApiError, call } from "@/lib/client/api";
import { invalidateAll } from "@/lib/client/data";
import { broadcastSession, useSession } from "@/lib/client/session";
import { Badge, Button, cx } from "@/components/ui/ui";

type Who = "customer" | "office" | "production" | "ceo";
interface Ctx {
  rfqId?: string;
  caseNo?: string;
  quoteId?: string;
  orderId?: string;
  planIds?: string[];
  shipmentId?: string;
}
interface Step {
  who: Who;
  title: string;
  body: string;
  route: (c: Ctx) => string;
  target?: string;
  action?: { label: string; step: string; after?: (c: Ctx) => string; target?: string };
  seconds: number;
}

const WHO: Record<Who, [string, "info" | "theme" | "warn" | "dark"]> = { customer: ["거래처 포털", "info"], office: ["한별강화 · 영업", "theme"], production: ["한별강화 · 생산", "warn"], ceo: ["한별강화 · 대표", "dark"] };

const STEPS: Step[] = [
  { who: "customer", seconds: 25, title: "1. 거래처가 규격을 올려 견적을 요청", body: "현장 담당자가 포털에서 강화 도어 4장(구멍 2개)과 로이·투명 강화 접합 난간 6장을 요청합니다. 전화·팩스 대신 규격이 그대로 들어옵니다. 이 카드의 ‘견적 요청 보내기’를 누르면 준비된 규격으로 화면과 같은 요청이 실제로 접수됩니다.", route: () => "/portal", target: "portal-new-request", action: { label: "견적 요청 보내기", step: "request", after: (c) => `/portal/rfq/${c.rfqId}`, target: "portal-reply-by" } },
  { who: "office", seconds: 25, title: "2. 접수 즉시 담당자·회신 기한", body: "같은 사건번호로 접수함에 들어오고, 담당자와 업무시간 기준 회신 기한이 자동으로 정해집니다. 접수 순간 제조가능성·원판 배치·납기 계산도 끝나 있습니다.", route: () => "/ax", target: "inbox" },
  { who: "office", seconds: 35, title: "3. 제조가능성 판단과 견적 근거", body: "제조 가능 여부(안 되는 규격은 승인 자체가 막힘) → 원판 자르는 배치 → 강화로 적재 → 설비별 하루 작업량을 넘지 않는 일정 순서로 계산합니다. 영업 담당 화면에는 원가가 아예 오지 않고, 추천가·최저가와 마진 등급만 보입니다.", route: (c) => `/ax/quotes/${c.rfqId}`, target: "quote-decision", action: { label: "승인·발송", step: "approve" } },
  { who: "customer", seconds: 20, title: "4. 거래처가 견적을 확인하고 발주", body: "견적서·출하 가능일을 확인하고 수락·발주합니다. 같은 사건번호로 내부 주문이 생깁니다.", route: (c) => `/portal/rfq/${c.rfqId}`, target: "portal-quote", action: { label: "수락·발주", step: "order", after: (c) => `/portal/orders/${c.orderId}` } },
  { who: "production", seconds: 30, title: "5. 생산계획: 원판·잔재 최적 배치", body: "재질별로 원판·남은 자투리(잔재) 배치와 강화로 적재를 계산합니다. 같은 조각을 단순하게 줄 세워 자르는 방식과 원판 수·사용률을 비교합니다 (계산값 비교 — 현장 실측 아님). 배치는 겹침·범위를 자동으로 검사합니다.", route: () => "/ax/production", action: { label: "생산계획 수립", step: "plan", after: (c) => `/ax/production/plans/${c.planIds?.[0]}`, target: "plan-layout" } },
  { who: "production", seconds: 25, title: "6. 재단 → 강화 → 접합 실적", body: "재단하면 먼저 들어온 원판부터 재고에서 빠지고 남은 자투리가 잔재로 등록됩니다. 강화·접합 실적을 기록하면 일부만 만들었거나 다시 만들어야 하는 수량을 시스템이 재질별로 자동으로 맞춥니다.", route: (c) => `/ax/orders/${c.orderId}`, target: "order-lines", action: { label: "현장 실적 기록", step: "produce" } },
  { who: "production", seconds: 15, title: "7. 품질 검사", body: "검사 수량은 마지막 공정을 마친 수량까지만 허용됩니다. 불합격이 있으면 재작업 지시가 자동으로 생깁니다.", route: (c) => `/ax/orders/${c.orderId}`, target: "order-lines", action: { label: "검사 기록 (전량 합격)", step: "inspect" } },
  { who: "office", seconds: 15, title: "8. 출하 (운송비 기록)", body: "5톤 윙바디로 출하하고 운송비(가상 68,000원)를 기록합니다. 출하·인수·청구·입금은 서로 다른 단계이고, 기록한 운송비가 원가 정산에 들어갑니다.", route: () => "/ax/finance", target: "finance-flow", action: { label: "출하", step: "ship" } },
  { who: "customer", seconds: 20, title: "9. 거래처: 진행 단계 확인 → 인수 확인", body: "거래처는 전화 없이 9단계 진행 상황과 출하를 확인하고, 현장에서 인수를 확인합니다.", route: (c) => `/portal/orders/${c.orderId}`, action: { label: "인수 확인", step: "deliver" } },
  { who: "ceo", seconds: 30, title: "10. 대표: 예상 원가 vs 실제 원가", body: "전량 인수와 동시에 주문이 종료되고, 견적 때 예상한 원가와 실제 원판 LOT·공정·운송비 원가를 비교합니다. 원가·마진은 대표 화면에만 있습니다. 같은 사건번호로 요청부터 정산까지 이어진 이력을 확인하세요.", route: (c) => `/ax/orders/${c.orderId}`, target: "profit-closeout" },
];

const KEY = "hb-course";
interface Saved {
  i: number;
  ctx: Ctx;
  done: Record<number, boolean>;
  startedAt: number;
}
function load(): Saved | null {
  try {
    const s = sessionStorage.getItem(KEY);
    return s ? (JSON.parse(s) as Saved) : null;
  } catch {
    return null;
  }
}
function save(s: Saved | null) {
  try {
    if (s) sessionStorage.setItem(KEY, JSON.stringify(s));
    else sessionStorage.removeItem(KEY);
  } catch {
    // 저장소를 못 쓰면 진행 상황만 이어지지 않음
  }
}

export function DemoCourse() {
  const { me, mode, reload } = useSession();
  const router = useRouter();
  const path = usePathname();
  const [st, setSt] = useState<Saved | null>(null);
  const [busy, setBusy] = useState(false);
  /** 단계에 들어가는 중(역할 전환 + 이동) — 끝나기 전에 실행하면 늦게 끝난 전환이 결과 화면을 되돌린다 */
  const [entering, setEntering] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [now, setNow] = useState(Date.now());
  const entered = useRef(-1);
  /** 코스가 시킨 화면 이동 순번 — 늦게 도착한 보정 이동이 최신 이동을 덮지 않게 */
  const navSeq = useRef(0);

  useEffect(() => {
    setSt(load());
    const start = () => {
      const s: Saved = { i: 0, ctx: {}, done: {}, startedAt: Date.now() };
      entered.current = -1;
      save(s);
      setSt(s);
    };
    window.addEventListener("hb:course", start);
    return () => window.removeEventListener("hb:course", start);
  }, []);
  useEffect(() => {
    if (!st) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [st]);

  const update = useCallback((p: Partial<Saved>) => {
    setSt((cur) => {
      if (!cur) return cur;
      const next = { ...cur, ...p };
      save(next);
      return next;
    });
  }, []);

  /** 역할 전환 + 화면 이동: 새 화면으로 먼저 이동한 뒤 세션을 갱신한다 (내부 화면의 '거래처면 포털로' 전환과 경쟁하지 않게) */
  const switchAndGo = useCallback(
    async (who: Who, route: string | null) => {
      const my = ++navSeq.current; // 전환을 기다리기 전에 순번을 받는다
      const latest = () => my === navSeq.current;
      if (me?.role !== who) {
        const r = await call<{ accounts: { id: string; role: string }[] }>("/api/demo/accounts");
        const acc = r.accounts.find((a) => a.role === who);
        if (!acc) throw new Error("데모 계정을 찾을 수 없습니다.");
        await call("/api/demo/login", { json: { memberId: acc.id } });
        if (route && latest()) router.push(route);
        invalidateAll();
        await reload();
        broadcastSession();
      }
      if (!route || !latest()) return;
      router.push(route);
      // 셸의 역할별 이동이 늦게 끼어들면 한 번 더 맞춘다 (그사이 코스가 다른 화면으로 이동했으면 하지 않음 · 버튼은 기다리지 않고 풀어 준다)
      setTimeout(() => {
        if (latest() && window.location.pathname !== route.split("?")[0]) router.push(route);
      }, 400);
    },
    [me?.role, reload, router],
  );

  const step = st ? STEPS[st.i] : null;
  const targetOf = (s: Step, done: boolean) => (done && s.action?.target ? s.action.target : s.target);

  // 단계 진입: 역할 전환 → 화면 이동
  useEffect(() => {
    if (!st || !step || mode !== "demo" || entered.current === st.i) return;
    entered.current = st.i;
    (async () => {
      try {
        setErr(null);
        setEntering(true);
        const done = !!st.done[st.i];
        const route = done && step.action?.after ? step.action.after(st.ctx) : step.route(st.ctx);
        await switchAndGo(step.who, route.includes("undefined") ? null : route);
      } catch (e) {
        setErr((e as Error).message);
      } finally {
        setEntering(false);
      }
    })();
  }, [st, step, mode, switchAndGo]);

  // 강조 대상 찾기
  useEffect(() => {
    if (!st || !step) return;
    const target = targetOf(step, !!st.done[st.i]);
    if (!target) return setRect(null);
    let alive = true;
    const t0 = Date.now();
    const find = () => {
      if (!alive) return;
      revealTarget(target);
      const el = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${target}"], [data-testid="${target}"]`)).find((x) => x.offsetParent !== null);
      if (el) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        setTimeout(() => alive && setRect(el.getBoundingClientRect()), 400);
      } else if (Date.now() - t0 < 6000) setTimeout(find, 200);
      else setRect(null);
    };
    setRect(null);
    find();
    const upd = () => {
      // 보이는 대상만 (숨겨진 업무 화면·다른 폭용 요소는 위치가 0,0이라 강조가 엉뚱한 곳으로 튐)
      const el = Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${target}"], [data-testid="${target}"]`)).find((x) => x.offsetParent !== null);
      if (el) setRect(el.getBoundingClientRect());
    };
    window.addEventListener("scroll", upd, true);
    window.addEventListener("resize", upd);
    return () => {
      alive = false;
      window.removeEventListener("scroll", upd, true);
      window.removeEventListener("resize", upd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [st?.i, st?.done, path]);

  async function act() {
    if (!st || !step?.action) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await call<{ ctx: Ctx }>("/api/demo/course", { json: { step: step.action.step, ctx: st.ctx } });
      invalidateAll();
      const done = { ...st.done, [st.i]: true };
      update({ ctx: r.ctx, done });
      if (step.action.after) {
        navSeq.current++;
        router.push(step.action.after(r.ctx));
      }
    } catch (e) {
      setErr((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  }

  const close = () => {
    save(null);
    setSt(null);
    setRect(null);
  };
  const go = (i: number) => {
    entered.current = -1;
    update({ i });
  };

  if (!st || !step || typeof document === "undefined") return null;
  const done = !!st.done[st.i];
  const canNext = !step.action || done;
  const elapsed = Math.max(0, Math.round((now - st.startedAt) / 1000));
  const plan = STEPS.reduce((s, x) => s + x.seconds, 0);
  const pad = 6;
  return createPortal(
    <>
      {rect && <div className="pointer-events-none fixed z-[75] rounded-2xl ring-[3px] ring-[#F2B48F] transition-all duration-300" style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} aria-hidden />}
      <div role="dialog" aria-label={`시연 코스 ${step.title}`} className="sheet-in fixed bottom-3 left-1/2 z-[85] w-[min(96vw,420px)] -translate-x-1/2 rounded-2xl border border-line bg-surface p-4 shadow-2xl sm:bottom-5 sm:left-auto sm:right-5 sm:translate-x-0" data-testid="course-card">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[0.72rem] font-bold text-ink-3">
            시연 코스 · {st.i + 1}/{STEPS.length}
            <Badge tone={WHO[step.who][1]}>{WHO[step.who][0]}</Badge>
          </span>
          <span className="flex items-center gap-1">
            <span className="num inline-flex items-center gap-1 text-[0.72rem] text-ink-3" title={`권장 ${Math.round(plan / 60)}분 내외`}>
              <Timer size={13} aria-hidden /> {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
            </span>
            <button type="button" onClick={close} className="hov press rounded-lg p-1 text-ink-3 hover:bg-[#eef0f3]" aria-label="시연 코스 끝내기" data-testid="course-close">
              <X size={18} />
            </button>
          </span>
        </div>
        <h2 className="mt-1 text-[1.02rem] font-extrabold">{step.title}</h2>
        <p className="mt-1.5 text-[0.84rem] leading-relaxed text-ink-2">{step.body}</p>
        {st.ctx.caseNo && <p className="num mt-1.5 text-[0.74rem] font-semibold text-ink-3">사건번호 {st.ctx.caseNo} — 처음부터 끝까지 같은 번호</p>}
        {err && (
          <div className="mt-2 rounded-lg bg-bad-soft px-2.5 py-1.5 text-[0.78rem] font-semibold text-bad" role="alert" data-testid="course-error">
            {err}
            <button
              type="button"
              className="ml-2 underline"
              onClick={() => {
                close();
                setErr(null);
                window.dispatchEvent(new Event("hb:course"));
              }}
              data-testid="course-restart"
            >
              처음부터 다시
            </button>
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          {step.action ? (
            <Button size="sm" variant={done ? "secondary" : "primary"} busy={busy || entering} disabled={done} icon={<Play size={14} />} onClick={act} data-testid="course-action">
              {done ? "실행됨" : step.action.label}
            </Button>
          ) : (
            <span className="text-[0.74rem] text-ink-3">화면을 보며 설명하세요</span>
          )}
          <span className="flex gap-1.5">
            <Button size="sm" variant="secondary" disabled={st.i === 0 || busy || entering} onClick={() => go(st.i - 1)} icon={<ChevronLeft size={15} />} aria-label="이전 단계">
              이전
            </Button>
            {st.i < STEPS.length - 1 ? (
              <Button size="sm" disabled={!canNext || busy || entering} onClick={() => go(st.i + 1)} data-testid="course-next" title={canNext ? undefined : "먼저 실행하세요"}>
                다음 <ChevronRight size={15} />
              </Button>
            ) : (
              <Button size="sm" onClick={close} data-testid="course-done">
                마치기
              </Button>
            )}
          </span>
        </div>
        <p className="mt-2 text-[0.68rem] text-ink-3">가상 데모 데이터로 실제 업무 명령을 실행합니다. 실제 고객·실적이 아닙니다.</p>
      </div>
    </>,
    document.body,
  );
}
