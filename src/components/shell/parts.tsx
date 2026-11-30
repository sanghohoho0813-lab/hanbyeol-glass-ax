"use client";
/** Shell 공통 부품: 브랜드 · 실시간 시계 · 화면 설정(테마 7종·글자 크기·모션) · 비밀번호 변경 */
import { useEffect, useState, type ReactNode } from "react";
import { Check, Palette } from "lucide-react";
import { call } from "@/lib/client/api";
import { setPrefs, usePrefs } from "@/lib/client/prefs";
import { useSession } from "@/lib/client/session";
import { THEMES } from "@/lib/theme/themes";
import { Modal, useToast } from "@/components/ui/overlay";
import { Button, ErrorBox, Field, Input, Tabs, cx } from "@/components/ui/ui";
import { ViewToggle } from "@/components/view";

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

/** 한국 시간 실시간 시계 (초 단위) — 표시 여부(hidden/lg:…)는 바깥 className으로만 정한다 */
export function LiveClock({ className }: { className?: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const d = now ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short" }).format(now) : "";
  const t = now ? new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(now) : "";
  return (
    <span className={className} data-testid="live-clock" title="한국 표준시 (KST)">
      <span className="num inline-flex items-center gap-1.5 whitespace-nowrap">
        <span>{d}</span>
        <span className="font-bold text-ink">{t}</span>
      </span>
    </span>
  );
}

export function PrefsButton({ className, label }: { className?: string; label?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cx("hov press inline-flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-[0.8rem] font-semibold text-ink-2 hover:bg-[#eef0f3]", className)} aria-label="화면 설정" data-testid="prefs-open">
        <Palette size={17} aria-hidden />
        {label && "화면 설정"}
      </button>
      <PrefsModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function PrefsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const p = usePrefs();
  return (
    <Modal open={open} onClose={onClose} title="화면 설정" testid="prefs-modal">
      <div className="space-y-5">
        <section data-testid="prefs-view">
          <h3 className="mb-2 text-[0.84rem] font-bold text-ink-2">보기 방식</h3>
          <ViewToggle />
          <p className="mt-2 text-[0.74rem] text-ink-3">간편하게 보기는 지금 할 일과 핵심 숫자를 먼저 보여주고 나머지는 펼쳐서 봅니다. 기능·데이터·권한은 두 보기가 같습니다. 테마·글자 크기·PC/모바일 보기와는 따로 저장됩니다.</p>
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
      </div>
    </Modal>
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
