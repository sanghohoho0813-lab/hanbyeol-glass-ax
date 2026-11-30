"use client";
/**
 * 투어(화면 안내) · 화면별 설명(업무 흐름 이야기 — 데이터를 바꾸지 않음) · 시연 코스는 DemoCourse.tsx(실제 명령 실행)
 * - 같은 데이터·같은 화면 위에 설명 카드와 강조 테두리를 띄운다 (가짜 화면 없음)
 * - 화면별 설명의 숫자·이름은 데모 시나리오 기준이며 실제 성과가 아님을 카드에 표시한다
 * - ←/→ 이동, ESC 종료 · 경로 이동 시 대상이 나타날 때까지 기다린다 (최대 4초)
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { revealTarget } from "@/components/view";
import { createPortal } from "react-dom";
import { usePathname, useRouter } from "next/navigation";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { call } from "@/lib/client/api";
import { invalidateAll } from "@/lib/client/data";
import { setPrefs, usePrefs } from "@/lib/client/prefs";
import { broadcastSession, useSession } from "@/lib/client/session";
import { presentationAllowed } from "@/lib/shared/deviceViews";
import { Button, cx } from "@/components/ui/ui";

interface Step {
  route: string;
  target?: string;
  title: string;
  body: string;
  /** 이 단계 전에 필요한 로그인 역할 (데모에서만 자동 전환) */
  as?: "ceo" | "production";
}

const TOUR: Step[] = [
  { route: "/ax", target: "sidebar|menu-open", title: "메뉴는 4묶음입니다", body: "운영(오늘·견적·생산·품질) · AX·최적화 · 고객·매출 · 관리. 역할에 따라 보이는 메뉴가 다르고, 서버도 같은 기준으로 막습니다." },
  { route: "/ax", target: "today-queue", title: "오늘 처리할 일부터", body: "견적 대기·제조 불가 판정·계획 전 주문·재작업·출하 대기·미청구를 숫자로 보여줍니다. 숫자를 누르면 해당 목록으로 바로 갑니다." },
  { route: "/ax", target: "today-insights", title: "근거가 붙은 제안", body: "모든 제안에는 판단 근거(규칙·통계·최적화 결과)를 함께 적었습니다. 학습된 AI 모델이 아니라 규칙과 계산 결과입니다." },
  { route: "/ax/quotes", target: "quote-list", title: "견적 요청 → 자동 계산", body: "거래처 포털·전화·이메일로 들어온 요청이 같은 목록에 모입니다. 접수 즉시 제조가능성·원가·납기·통합 생산을 계산해 둡니다." },
  { route: "/ax/optimize", target: "lab-compare", title: "같은 조건으로 비교", body: "같은 조각·같은 원판·같은 칼날 두께로 일반 방식(선반형)과 최적화 배치를 나란히 계산합니다. 배치 결과는 겹침·범위·회전 규칙을 자동 검증합니다." },
  { route: "/ax/evidence?tab=summary", target: "evidence-readiness", title: "성과는 실측으로만", body: "Baseline이 없으면 개선율을 표시하지 않습니다. 데모·연습 기록은 실증 표본에서 제외됩니다." },
  { route: "/ax", target: "device-switch|prefs-open", title: "기기 보기 · 기기 맞춤 · PC · 모바일 · PC+모바일", body: "같은 로그인·같은 데이터로 PC 화면과 실제 390px 모바일 화면을 바꿔 보거나 함께 봅니다. 한쪽에서 저장하면 다른 쪽도 갱신됩니다. 휴대폰에서는 화면 설정에 있습니다." },
];

const PRESENT: Step[] = [
  { route: "/ax/why", target: "why-constraint", title: "1. 왜 이 시스템인가", body: "판유리 가공업의 손실은 '주문 전에 원가·생산능력을 계산할 근거가 없는 것'에서 시작한다는 가설에서 출발합니다. (가설 — 한별강화 현장 확인 전)", as: "ceo" },
  { route: "/ax", target: "today-queue", title: "2. 오늘의 업무", body: "견적 대기 중 제조 불가(BLOCK) 판정 건은 따로 표시됩니다. 안전 규칙 위반은 승인 단계에서도 우회할 수 없습니다." },
  { route: "/ax/quotes", target: "quote-list", title: "3. 견적 요청이 들어오면", body: "접수 순간 같은 사건번호(HB-…)로 묶이고, 제조가능성·원판 배치·원가·납기·기존 주문과의 통합 생산 여부가 계산되어 있습니다." },
  { route: "/ax/quotes?open=first", target: "quote-decision", title: "4. 수주 판단 근거", body: "추천 판매가·최저가·예상 마진·출하 가능일과 단독 생산 vs 통합 생산 비교를 근거와 함께 보여줍니다. 승인하면 그 시점 계산이 스냅샷으로 저장됩니다." },
  { route: "/ax/production", target: "prod-merge", title: "5. 발주 확정 → 생산계획", body: "같은 재질의 계획 전 주문을 한 번에 묶어 원판·잔재 배치와 강화로 적재를 계산합니다. 긴급 주문은 다른 주문 납기 영향까지 미리 봅니다." },
  { route: "/ax/optimize", target: "lab-compare", title: "6. 원판·잔재 최적화", body: "같은 조건의 일반 방식 대비 원판 수·폐기 면적을 비교합니다. 데모 조각 기준 계산 결과이며 현장 실측이 아닙니다. 상용 최적화 SW 대비 우위도 주장하지 않습니다." },
  { route: "/ax/quality", target: "quality-rework", title: "7. 검사 · 재작업", body: "불량은 유형·원인과 함께 기록되고 재작업 지시가 자동으로 생깁니다. 정정은 원 기록을 지우지 않고 대체 기록으로 남습니다." },
  { route: "/ax/finance", target: "finance-flow", title: "8. 출하 · 청구 · 입금", body: "출하·인수·청구·입금은 서로 다른 상태로 관리합니다. 출하했지만 청구하지 않은 건, 기한이 지난 미수금이 따로 보입니다." },
  { route: "/ax/profit", target: "profit-closeout", title: "9. 예상 원가 vs 실제 원가", body: "주문이 끝나면 견적 때 예상한 원가와 실제 사용 원판·공정·재작업·운송비를 비교합니다. 5건 이상 쌓이면 원가 설정 보정을 제안합니다(대표 승인 필요)." },
  { route: "/ax/coach", target: "coach-missions", title: "10. AX 코치", body: "하루 최대 3개 미션. 실제 업무 이벤트(예: 견적 발송)가 본인 계정으로 기록될 때만 '검증 완료'가 됩니다." },
  { route: "/ax/evidence?tab=basis", target: "evidence-proofs", title: "11. Proof Event", body: "견적 판단·원판 배치·재작업·원가 정산·긴급 재계획 5가지 판단과 그 결과가 사건번호로 연결된 증거로 쌓입니다. 이 데모의 증거는 모두 DEMO로 표시되며 실증 성과로 쓸 수 없습니다." },
];

export function Tour() {
  const prefs = usePrefs();
  const { me, mode, reload } = useSession();
  const router = useRouter();
  const path = usePathname();
  const [script, setScript] = useState<"tour" | "present" | null>(null);
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [offer, setOffer] = useState(false);
  const steps = script === "present" ? PRESENT : TOUR;
  const step = script ? steps[i] : null;
  const waitRef = useRef(0);
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    const t = () => {
      setScript("tour");
      setI(0);
      setOffer(false);
    };
    const p = () => {
      // 설명(프레젠테이션)은 데모 배포 전용 — 운영에서는 이벤트가 와도 열지 않는다
      if (!presentationAllowed(modeRef.current)) return;
      setScript("present");
      setI(0);
      setOffer(false);
    };
    window.addEventListener("hb:tour", t);
    window.addEventListener("hb:present", p);
    return () => {
      window.removeEventListener("hb:tour", t);
      window.removeEventListener("hb:present", p);
    };
  }, []);

  // 처음 들어온 내부 사용자에게 투어를 권한다 (자동 실행하지 않음)
  useEffect(() => {
    // 시연 코스 진행 중에는 안내 권유를 띄우지 않는다 (코스 카드와 겹치지 않게)
    let courseActive = false;
    try {
      courseActive = !!sessionStorage.getItem("hb-course");
    } catch {
      courseActive = false;
    }
    if (me && me.role !== "customer" && !prefs.tourDone && path === "/ax" && !script && !courseActive) {
      const t = setTimeout(() => setOffer(true), 1200);
      return () => clearTimeout(t);
    }
    setOffer(false);
  }, [me, prefs.tourDone, path, script]);

  const close = useCallback(() => {
    setScript(null);
    setRect(null);
    setPrefs({ tourDone: true });
  }, []);

  // 단계 진입: 필요한 역할로 전환(데모만) → 경로 이동 → 대상 찾기
  useEffect(() => {
    if (!step) return;
    let cancelled = false;
    const my = ++waitRef.current;
    (async () => {
      if (step.as && mode === "demo" && me?.role !== step.as) {
        try {
          const r = await call<{ accounts: { id: string; role: string }[] }>("/api/demo/accounts");
          const acc = r.accounts.find((a) => a.role === step.as);
          if (acc) {
            await call("/api/demo/login", { json: { memberId: acc.id } });
            invalidateAll();
            await reload();
            broadcastSession();
          }
        } catch {
          // 전환 실패 시 현재 계정으로 계속
        }
      }
      const [routePath] = step.route.split("?");
      if (path !== routePath || step.route.includes("?")) router.push(step.route);
      setRect(null);
      const t0 = Date.now();
      while (!cancelled && my === waitRef.current && Date.now() - t0 < 4000) {
        if (step.target) step.target.split("|").forEach(revealTarget);
        const el = step.target ? findTarget(step.target) : null;
        if (el && el.offsetParent !== null) {
          el.scrollIntoView({ block: "center", behavior: "smooth" });
          await new Promise((r) => setTimeout(r, 380));
          if (!cancelled && my === waitRef.current) setRect(el.getBoundingClientRect());
          return;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [script, i]);

  // 스크롤·크기 변경 시 강조 위치 갱신
  useEffect(() => {
    if (!step?.target) return;
    const upd = () => {
      const el = findTarget(step.target!);
      if (el) setRect(el.getBoundingClientRect());
    };
    window.addEventListener("scroll", upd, true);
    window.addEventListener("resize", upd);
    return () => {
      window.removeEventListener("scroll", upd, true);
      window.removeEventListener("resize", upd);
    };
  }, [step]);

  useEffect(() => {
    if (!script) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "ArrowRight") setI((x) => Math.min(steps.length - 1, x + 1));
      if (e.key === "ArrowLeft") setI((x) => Math.max(0, x - 1));
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [script, steps.length, close]);

  if (typeof document === "undefined") return null;

  if (offer && !script)
    return createPortal(
      <div className="sheet-in fixed bottom-20 right-4 z-[70] w-[min(92vw,340px)] rounded-2xl border border-line bg-surface p-4 shadow-2xl lg:bottom-6" role="dialog" aria-label="화면 안내">
        <p className="text-[0.92rem] font-bold">처음이신가요? 1분 화면 안내</p>
        <p className="mt-1 text-[0.8rem] text-ink-3">메뉴 구성과 핵심 기능 7가지를 실제 화면 위에서 안내합니다.</p>
        <div className="mt-3 flex justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => (setOffer(false), setPrefs({ tourDone: true }))}>
            다음에
          </Button>
          <Button size="sm" onClick={() => (setScript("tour"), setI(0), setOffer(false))} data-testid="tour-accept">
            안내 시작
          </Button>
        </div>
      </div>,
      document.body,
    );

  if (!step) return null;
  const pad = 8;
  const hole = rect ? { left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 } : null;
  const below = hole ? hole.top + hole.height + 220 < window.innerHeight : true;
  const mobile = window.innerWidth < 640;
  const cardStyle: React.CSSProperties = mobile || !hole ? { left: "50%", bottom: 16, transform: "translateX(-50%)" } : { left: Math.min(Math.max(12, hole.left), window.innerWidth - 392), top: below ? hole.top + hole.height + 12 : Math.max(12, hole.top - 12 - 210) };

  return createPortal(
    <div className="fixed inset-0 z-[80]" data-testid={script === "present" ? "present-overlay" : "tour-overlay"}>
      {hole ? <div className="pointer-events-none absolute rounded-2xl ring-2 ring-[#F2B48F] transition-all duration-300" style={{ ...hole, boxShadow: "0 0 0 9999px rgba(11,15,20,0.55)" }} data-testid="tour-hole" /> : <div className="absolute inset-0 bg-[#0b0f14]/55" />}
      <div className="absolute inset-0" onClick={close} aria-hidden />
      <div role="dialog" aria-modal="true" aria-label={step.title} className={cx("sheet-in absolute w-[min(94vw,380px)] rounded-2xl bg-surface p-4 shadow-2xl")} style={cardStyle}>
        <div className="flex items-start justify-between gap-2">
          <p className="text-[0.72rem] font-bold text-ink-3">
            {script === "present" ? "화면별 설명" : "화면 투어"} · {i + 1}/{steps.length}
          </p>
          <button type="button" onClick={close} className="hov press -mr-1 -mt-1 rounded-lg p-1 text-ink-3 hover:bg-[#eef0f3]" aria-label="안내 닫기">
            <X size={18} />
          </button>
        </div>
        <h2 className="mt-1 text-[1.02rem] font-extrabold">{step.title}</h2>
        <p className="mt-1.5 text-[0.84rem] leading-relaxed text-ink-2">{step.body}</p>
        {script === "present" && <p className="mt-2 text-[0.7rem] text-ink-3">데모 시나리오의 가상 데이터입니다. 실제 고객·실적이 아닙니다.</p>}
        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="flex gap-1" aria-hidden>
            {steps.map((_, k) => (
              <span key={k} className={cx("h-1.5 rounded-full transition-all", k === i ? "w-5 bg-ink" : "w-1.5 bg-line-strong")} />
            ))}
          </div>
          <div className="flex gap-1.5">
            <Button size="sm" variant="secondary" disabled={i === 0} onClick={() => setI(i - 1)} icon={<ChevronLeft size={15} />} aria-label="이전">
              이전
            </Button>
            {i < steps.length - 1 ? (
              <Button size="sm" onClick={() => setI(i + 1)} data-testid="tour-next">
                다음 <ChevronRight size={15} />
              </Button>
            ) : (
              <Button size="sm" onClick={close} data-testid="tour-done">
                마치기
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** 강조 대상 — "a|b"면 지금 보이는 첫 대상 (PC 사이드바가 없는 휴대폰에서는 ☰ 등 같은 기능의 자리) */
function findTarget(target: string): HTMLElement | null {
  const list = target.split("|").flatMap((t) => Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${t}"], [data-testid="${t}"]`)));
  return list.find((el) => el.offsetParent !== null) ?? null;
}
