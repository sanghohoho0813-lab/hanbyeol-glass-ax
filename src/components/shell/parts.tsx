"use client";
/** Shell 공통 부품: 브랜드 · 실시간 시계 · 화면 설정(테마 7종·글자 크기·모션) · 비밀번호 변경 */
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { BookOpen, Check, Eye, Palette, Play, Presentation, Sparkles } from "lucide-react";
import { call } from "@/lib/client/api";
import { setPrefs, usePrefs } from "@/lib/client/prefs";
import { useSession } from "@/lib/client/session";
import { THEMES } from "@/lib/theme/themes";
import { Modal, useToast } from "@/components/ui/overlay";
import { Button, ErrorBox, Field, Input, Tabs, cx } from "@/components/ui/ui";
import { ViewToggle } from "@/components/view";
import { useDevice } from "@/components/device/DeviceStage";
import { kstParts } from "@/lib/shared/clock";
import { presentationAllowed, VIEW_LABEL, type ToolEvent, type View } from "@/lib/shared/deviceViews";

export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden className="shrink-0">
      <rect x="2" y="2" width="60" height="60" rx="15" fill="#15181d" />
      <path d="M17 46 L31 14 H40 L26 46 Z" fill="#dfe7ee" opacity=".95" />
      <path d="M33 46 L44 21 H50 L39 46 Z" fill="#a9c2d3" opacity=".9" />
      <rect x="14" y="48" width="36" height="3.5" rx="1.75" fill="#D47A4A" />
    </svg>
  );
}

/** 기본: 흰 화면 위(본문 글자색) · shell: 테마 사이드바 위(테마 색) · light: 어두운 사진·배경 위 흰 글씨 */
export function Brand({ compact, sub = true, light, shell }: { compact?: boolean; sub?: boolean; light?: boolean; shell?: boolean }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2.5">
      <BrandMark />
      {!compact && (
        <span className="min-w-0 leading-tight">
          <span className={cx("block whitespace-nowrap text-[0.8rem] font-extrabold tracking-tight", light ? "text-white" : shell ? "text-[var(--t-shell-strong)]" : "text-ink")}>
            HANBYEOL <span className={light || shell ? "text-[var(--t-wordmark)]" : "text-tink"}>GLASS</span> AX
          </span>
          {sub && <span className={cx("block truncate text-[0.66rem] font-medium", light ? "text-white/65" : shell ? "text-[var(--t-shell-muted)]" : "text-ink-3")}>㈜한별강화 · 판유리 가공 AX</span>}
        </span>
      )}
    </span>
  );
}

/**
 * 한국 시간 실시간 시계 `2026.11.30 (월) 12:40:08` (v5.2 Q20 — 내부 AX·거래처 포털 상단에 항상)
 * 표시 여부는 바깥 className으로만 정한다. 매초 정각에 맞춰 갱신하고, 화면이 다시 보이면 즉시 맞춘다.
 */
export function LiveClock({ className }: { className?: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(new Date());
      t = setTimeout(tick, 1000 - (Date.now() % 1000) + 5);
    };
    tick();
    const vis = () => {
      if (document.visibilityState === "visible") {
        clearTimeout(t);
        tick();
      }
    };
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearTimeout(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);
  const k = now ? kstParts(now) : null;
  return (
    <time className={className} dateTime={now?.toISOString()} data-testid="live-clock" title="한국 표준시 (KST)">
      {/* 화면 읽기: 분 단위 문장 (매초 읽지 않음) · 보이는 숫자는 읽기에서 제외 */}
      <span className="sr-only">{k?.spoken}</span>
      <span className="num whitespace-nowrap" aria-hidden>
        <span data-testid="live-clock-date">{k ? `${k.date} (${k.weekday})` : "\u00a0"}</span>{" "}
        <span className="ml-0.5 font-bold text-ink" data-testid="live-clock-time">
          {k?.time}
        </span>
      </span>
    </time>
  );
}

export function PrefsButton({ className, label }: { className?: string; label?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cx("hov press inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-xl px-2.5 text-[0.8rem] font-semibold text-ink-2 hover:bg-[#eef0f3] lg:h-9 lg:min-w-9", className)} aria-label="화면 설정" data-testid="prefs-open">
        <Palette size={17} aria-hidden />
        {label && "화면 설정"}
      </button>
      <PrefsModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}

const DEVICE_HELP: Record<View, string> = {
  auto: "PC에서는 PC 화면, 휴대폰에서는 모바일 화면 (처음 열 때 기본)",
  pc: "넓은 PC 화면 구성 — 휴대폰에서는 1280px 화면을 축소해 보여줍니다",
  mobile: "휴대폰 화면 구성 — PC에서는 실제 390px 휴대폰 화면을 띄웁니다",
  dual: "PC와 모바일을 함께 — 휴대폰에서는 탭으로 번갈아 비교합니다",
};

/**
 * 화면 설정 — PC와 휴대폰에서 같은 항목 (v5.2 Q22): 보기 방식 · 기기 보기 · 테마 · 글자 크기 · 화면 움직임 · 도움말·시연
 * 상단 바에서 공간이 모자라 숨긴 기능도 여기서 모두 열 수 있다 (화면 크기 때문에 기능이 사라지지 않게)
 */
export function PrefsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const p = usePrefs();
  const { me, mode: appMode } = useSession();
  const dev = useDevice();
  const internal = !!me && me.role !== "customer";
  const fire = (name: ToolEvent) => {
    onClose();
    // 모달이 닫힌 뒤(포커스 복귀 후) 시작
    setTimeout(() => {
      if (dev.inFrame) window.parent.postMessage({ type: "hb:tool", name }, window.location.origin);
      else window.dispatchEvent(new Event(name));
    }, 60);
  };
  return (
    <Modal open={open} onClose={onClose} title="화면 설정" testid="prefs-modal">
      <div className="space-y-5">
        <section data-testid="prefs-view">
          <h3 className="mb-2 text-[0.84rem] font-bold text-ink-2">보기 방식</h3>
          <ViewToggle />
          <p className="mt-2 text-[0.74rem] text-ink-3">간편하게 보기는 지금 할 일과 핵심 숫자를 먼저 보여주고 나머지는 펼쳐서 봅니다. 기능·데이터·권한은 두 보기가 같습니다. 테마·글자 크기·기기 보기와는 따로 저장됩니다.</p>
        </section>
        <section data-testid="prefs-device">
          <h3 className="mb-2 text-[0.84rem] font-bold text-ink-2">기기 보기</h3>
          {dev.views.length > 1 ? (
            <>
              <div role="radiogroup" aria-label="기기 보기" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {dev.views.map((v) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={dev.mode === v}
                    onClick={() => {
                      dev.choose(v);
                      onClose();
                    }}
                    className={cx("hov press flex min-h-[44px] flex-col items-start rounded-2xl border px-3 py-2.5 text-left", dev.mode === v ? "border-ink bg-surface-2 ring-2 ring-ink/10" : "border-line")}
                    data-testid={`prefs-device-${v}`}
                  >
                    <span className="flex w-full items-center justify-between gap-2 text-[0.86rem] font-bold">
                      {VIEW_LABEL[v]}
                      {dev.mode === v && (
                        <span className="inline-flex items-center gap-0.5 text-[0.7rem] font-bold text-ink-2">
                          <Check size={13} aria-hidden /> 선택됨
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 text-[0.72rem] text-ink-3">{DEVICE_HELP[v]}</span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[0.74rem] text-ink-3">이 창(탭)에서만 기억합니다. 링크를 새로 열면 다시 &lsquo;실제 기기에 맞게&rsquo;로 시작합니다. 어느 보기에서든 화면 위쪽에서 다시 바꿀 수 있습니다.</p>
            </>
          ) : (
            <p className="text-[0.78rem] text-ink-3">이 계정은 지금 기기에 맞춘 화면으로 봅니다 (PC·휴대폰 같음).</p>
          )}
        </section>
        <section>
          <h3 className="mb-2 text-[0.84rem] font-bold text-ink-2">테마 (7종)</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {THEMES.map((t) => (
              <button key={t.id} type="button" onClick={() => setPrefs({ theme: t.id })} aria-pressed={p.theme === t.id} className={cx("hov hov-lift press relative flex flex-col gap-2 rounded-2xl border p-2.5 text-left", p.theme === t.id ? "border-ink ring-2 ring-ink/10" : "border-line")} data-testid={`theme-${t.id}`}>
                <span className="flex h-9 overflow-hidden rounded-lg border border-line">
                  <span className="w-1/3" style={{ background: t.core.shell }} />
                  <span className="w-1/3" style={{ background: t.core.primary }} />
                  <span className="w-1/6" style={{ background: t.core.highlight }} />
                  <span className="w-1/6" style={{ background: t.core.soft }} />
                </span>
                <span className="text-[0.76rem] font-semibold text-ink-2">
                  {t.no} {t.name}
                </span>
                {p.theme === t.id && (
                  <span className="absolute right-2 top-2 rounded-full bg-ink p-0.5 text-white">
                    <Check size={12} aria-hidden />
                  </span>
                )}
              </button>
            ))}
          </div>
          <p className="mt-2 text-[0.74rem] text-ink-3">테마는 메뉴·강조색만 바꿉니다. 표·입력칸·경고색은 모든 테마에서 같습니다.</p>
        </section>
        <section>
          <h3 className="mb-2 text-[0.84rem] font-bold text-ink-2">글자 크기</h3>
          <Tabs value={p.font} onChange={(v) => setPrefs({ font: v })} items={[{ id: "s", label: "작게" }, { id: "m", label: "기본 (권장)" }, { id: "l", label: "크게" }]} />
        </section>
        <section>
          <h3 className="mb-2 text-[0.84rem] font-bold text-ink-2">화면 움직임</h3>
          <Tabs value={p.motion} onChange={(v) => setPrefs({ motion: v })} items={[{ id: "auto", label: "기기 설정 따름" }, { id: "full", label: "켜기" }, { id: "reduce", label: "줄이기" }]} />
        </section>
        <section data-testid="prefs-tools">
          <h3 className="mb-2 text-[0.84rem] font-bold text-ink-2">도움말{presentationAllowed(appMode) ? "·시연" : ""}</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {internal && (
              <ToolButton icon={<Sparkles size={16} aria-hidden />} label="화면 투어" sub="메뉴 구성과 핵심 기능을 화면 위에서 안내" onClick={() => fire("hb:tour")} testid="prefs-tour" />
            )}
            {internal && presentationAllowed(appMode) && <ToolButton icon={<Presentation size={16} aria-hidden />} label="화면별 설명" sub="데이터를 바꾸지 않고 설명만" onClick={() => fire("hb:present")} testid="prefs-present" />}
            {presentationAllowed(appMode) && <ToolButton icon={<Play size={16} aria-hidden />} label="시연 코스 (3~5분)" sub="거래처 포털 ↔ 내부 AX를 오가며 한 사건을 끝까지" onClick={() => fire("hb:course")} testid="prefs-course" />}
            {(me?.role === "ceo" || me?.role === "office") && (
              <ToolButton
                icon={<Eye size={16} aria-hidden />}
                label="고객 화면 미리보기"
                sub="특정 거래처가 보는 포털을 읽기 전용으로"
                onClick={() => {
                  onClose();
                  setTimeout(() => window.dispatchEvent(new Event("hb:customer-preview")), 60);
                }}
                testid="prefs-preview"
              />
            )}
            <ToolButton icon={<BookOpen size={16} aria-hidden />} label="도움말" sub={internal ? "왜 이 시스템인가 · 용어·판단 기준" : "견적 요청·주문 확인 방법"} href={internal ? "/ax/why" : "/portal/inquiries"} onClick={onClose} testid="prefs-help" />
          </div>
        </section>
      </div>
    </Modal>
  );
}

function ToolButton({ icon, label, sub, onClick, href, testid }: { icon: ReactNode; label: string; sub: string; onClick: () => void; href?: string; testid: string }) {
  const cls = "hov press flex min-h-[44px] items-start gap-2.5 rounded-2xl border border-line px-3 py-2.5 text-left hover:bg-surface-2";
  const body = (
    <>
      <span className="mt-0.5 shrink-0 text-ink-2">{icon}</span>
      <span className="min-w-0">
        <span className="block text-[0.84rem] font-bold">{label}</span>
        <span className="block text-[0.72rem] text-ink-3">{sub}</span>
      </span>
    </>
  );
  if (href)
    return (
      <Link href={href} onClick={onClick} className={cls} data-testid={testid}>
        {body}
      </Link>
    );
  return (
    <button type="button" onClick={onClick} className={cls} data-testid={testid}>
      {body}
    </button>
  );
}

/** 첫 로그인(임시 비밀번호)이면 바꿀 때까지 닫을 수 없다 */
export function ForcePasswordChange() {
  const { me, reload } = useSession();
  const toast = useToast();
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  if (!me?.mustChangePassword) return null;
  async function save() {
    setErr(null);
    if (next !== again) return setErr(new Error("새 비밀번호가 서로 다릅니다."));
    setBusy(true);
    try {
      await call("/api/auth/password", { json: { current: cur, next } });
      await reload();
      toast("ok", "비밀번호를 바꿨습니다. 다른 기기의 로그인은 해제되었습니다.");
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal open onClose={() => {}} title="비밀번호를 먼저 바꿔주세요" footer={<Button busy={busy} onClick={save}>변경하고 시작</Button>}>
      <div className="space-y-3">
        <p className="text-[0.86rem] text-ink-3">관리자가 만든 임시 비밀번호로 로그인했습니다. 본인만 아는 비밀번호로 바꿔야 계속할 수 있습니다.</p>
        <Field label="현재(임시) 비밀번호" htmlFor="pw-cur">
          <Input id="pw-cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
        </Field>
        <Field label="새 비밀번호" hint="8자 이상 · 영문과 숫자 포함" htmlFor="pw-new">
          <Input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <Field label="새 비밀번호 확인" htmlFor="pw-again">
          <Input id="pw-again" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
        </Field>
        <ErrorBox error={err} />
      </div>
    </Modal>
  );
}

export function DataClassBadge({ cls, practice }: { cls?: string; practice?: boolean }) {
  if (practice) return <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-warn-soft px-2.5 py-0.5 text-[0.72rem] font-bold text-warn" title="연습 모드: 기록은 실증 성과 표본에서 제외됩니다">연습 모드</span>;
  if (cls === "DEMO") return <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-[#fbeee6] px-2.5 py-0.5 text-[0.72rem] font-bold text-[#9a4a1f]" title="데모 데이터 — 실증 성과로 쓸 수 없음">DEMO</span>;
  if (cls === "LIVE") return <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-ok-soft px-2.5 py-0.5 text-[0.72rem] font-bold text-ok">운영 데이터</span>;
  return null;
}

export function Watermark({ className, children }: { className?: string; children?: ReactNode }) {
  return (
    <p className={cx("text-[0.66rem] leading-snug text-[var(--t-shell-muted)]", className)} data-testid="watermark">
      {children ?? (
        <>
          Developed by <span className="font-bold">미래에이아이랩</span>
        </>
      )}
    </p>
  );
}

/** 연결 끊김 안내 — 입력은 화면에 남고, 다시 저장하면 같은 요청 번호로 한 번만 처리된다 */
export function OfflineBanner() {
  const [off, setOff] = useState(false);
  useEffect(() => {
    const up = () => setOff(!navigator.onLine);
    up();
    window.addEventListener("online", up);
    window.addEventListener("offline", up);
    return () => {
      window.removeEventListener("online", up);
      window.removeEventListener("offline", up);
    };
  }, []);
  if (!off) return null;
  return (
    <div role="status" aria-live="polite" className="sticky top-0 z-[60] bg-warn px-4 py-2 text-center text-[0.84rem] font-semibold text-white" data-testid="offline-banner">
      인터넷 연결이 끊겼습니다 — 입력한 내용은 화면에 남아 있습니다. 연결되면 다시 저장하세요 (같은 요청은 한 번만 처리됩니다).
    </div>
  );
}
