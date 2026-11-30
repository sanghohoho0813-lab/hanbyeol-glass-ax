"use client";
/** 화면 공통 조합 부품: 조회 상태 처리 · 상태 배지 · 금액 · 간단 차트 · KPI 카드 · 사건 타임라인 */
import Link from "next/link";
import type { ReactNode } from "react";
import { KPI_CONTRACTS, type KpiValue } from "@/lib/engine/kpi";
import { MARGIN_GRADE_LABEL, type MarginGrade } from "@/lib/engine/salesView";
import { EVENT_LABEL, lab } from "@/lib/client/labels";
import { dt, num, pct, won } from "@/lib/client/format";
import type { ApiError } from "@/lib/client/api";
import { Badge, Card, CardHead, Empty, ErrorBox, LoadingBlock, cx, type Tone } from "@/components/ui/ui";

/** 조회 결과: 처음 로딩 → 뼈대, 오류 → 오류 + 다시 시도 (가상 데이터로 대체하지 않음), 성공 → 내용 */
export function Q<T>({ q, children, rows = 5, empty }: { q: { data?: T; error?: ApiError; loading: boolean; refetch: () => Promise<void> }; children: (d: T) => ReactNode; rows?: number; empty?: ReactNode }) {
  if (q.loading) return <LoadingBlock rows={rows} />;
  if (q.data === undefined)
    return (
      <div className="p-4">
        <ErrorBox error={q.error ?? new Error("데이터를 불러오지 못했습니다.")} retry={() => void q.refetch()} />
      </div>
    );
  return (
    <>
      {q.error && (
        <div className="mb-3">
          <ErrorBox error={q.error} retry={() => void q.refetch()} />
        </div>
      )}
      {(Array.isArray(q.data) && q.data.length === 0 && empty) || children(q.data)}
    </>
  );
}

export function SB({ map, v, className }: { map: Record<string, [string, Tone]>; v: string | null | undefined; className?: string }) {
  const [t, tone] = lab(map, v);
  return (
    <Badge tone={tone} className={className}>
      {t}
    </Badge>
  );
}

export function Money({ v, unit = true, className }: { v: number | null | undefined; unit?: boolean; className?: string }) {
  if (v === null || v === undefined) return <span className={cx("text-ink-3", className)}>—</span>;
  return <span className={cx("num", className)}>{unit ? won(v) : num(v)}</span>;
}

export function CaseNo({ v, href }: { v: string; href?: string }) {
  const body = <span className="num rounded-md bg-[#eef0f3] px-1.5 py-0.5 text-[0.74rem] font-bold text-ink-2">{v}</span>;
  return href ? (
    <Link href={href} className="hov press inline-block rounded-md hover:ring-2 hover:ring-active-soft">
      {body}
    </Link>
  ) : (
    body
  );
}

/** 막대 목록 (가로) — 각 항목 값과 단위를 글자로도 표시 */
export function HBars({ items, unit = "", max, tone = "theme", format }: { items: { label: string; value: number; sub?: string }[]; unit?: string; max?: number; tone?: "theme" | "warn" | "bad" | "ok"; format?: (v: number) => string }) {
  const m = max ?? Math.max(1, ...items.map((i) => i.value));
  const bar = tone === "bad" ? "bg-bad" : tone === "warn" ? "bg-warn" : tone === "ok" ? "bg-ok" : "bg-[var(--t-chart-1)]";
  if (!items.length) return <p className="py-3 text-[0.82rem] text-ink-3">기록이 없습니다.</p>;
  return (
    <ul className="space-y-2.5">
      {items.map((it) => (
        <li key={it.label}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-[0.8rem]">
            <span className="truncate font-semibold text-ink-2">{it.label}</span>
            <span className="num shrink-0 font-bold">
              {format ? format(it.value) : num(it.value)}
              {unit}
              {it.sub && <span className="ml-1 font-normal text-ink-3">{it.sub}</span>}
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[#edf0f3]">
            <div className={cx("grow-x h-full rounded-full", bar)} style={{ width: `${Math.min(100, (it.value / m) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** 세로 막대 (월별 매출 등) */
export function VBars({ items, format, height = 140 }: { items: { label: string; value: number }[]; format: (v: number) => string; height?: number }) {
  const m = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="py-3 text-[0.82rem] text-ink-3">기록이 없습니다.</p>;
  return (
    <div className="flex items-end gap-2" style={{ height: height + 40 }} role="img" aria-label={items.map((i) => `${i.label} ${format(i.value)}`).join(", ")}>
      {items.map((it) => (
        <div key={it.label} className="flex min-w-0 flex-1 flex-col items-center gap-1">
          <span className="num text-[0.66rem] font-bold text-ink-2">{format(it.value)}</span>
          <div className="w-full max-w-[44px] rounded-t-lg bg-[var(--t-chart-1)]" style={{ height: Math.max(3, (it.value / m) * height) }} />
          <span className="num text-[0.66rem] text-ink-3">{it.label}</span>
        </div>
      ))}
    </div>
  );
}

const CLS_LABEL: Record<string, string> = { DEMO: "데모 표본", LIVE: "운영 실측", LIVE_VERIFIED: "실측 검증" };

/** KPI 카드 — 값 · 표본 수 · 제외 건수 · Baseline. Baseline·표본이 없으면 개선율을 표시하지 않는다 */
export function KpiCard({ k, compact }: { k: KpiValue; compact?: boolean }) {
  const c = KPI_CONTRACTS.find((x) => x.key === k.key)!;
  const fmt = (v: number | null) => (v === null ? "—" : c.unit === "%" ? `${v}%` : c.unit === "시간" ? `${v}시간` : `${num(v)}${c.unit === "원/㎡" ? "원" : c.unit}`);
  const excludedN = Object.values(k.excluded).reduce((s, x) => s + x, 0);
  const good = k.delta === null ? null : c.better === "lower" ? k.delta < 0 : k.delta > 0;
  return (
    <div className="flex h-full flex-col rounded-[var(--radius-card)] border border-line bg-surface p-4" data-testid={`kpi-${k.key}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[0.7rem] font-bold text-ink-3">{c.area}</p>
          <p className="text-[0.86rem] font-bold leading-snug text-ink">{c.name}</p>
        </div>
        <Badge tone={k.dataClass === "DEMO" ? "warn" : "ok"} title="표본의 데이터 분류">
          {CLS_LABEL[k.dataClass] ?? k.dataClass}
        </Badge>
      </div>
      <p className="num mt-2 text-[1.6rem] font-extrabold tracking-tight">{(k as KpiValue & { restricted?: boolean }).restricted ? <span className="text-[1rem] text-ink-3">대표 전용 (원가 지표)</span> : fmt(k.value)}</p>
      <p className="mt-0.5 text-[0.74rem] text-ink-3">
        표본 {k.sample}건 / 최소 {c.minSample}건{k.pending ? ` · 결과 대기 ${k.pending}` : ""}
        {excludedN > 0 && ` · 제외 ${excludedN}건`}
      </p>
      {!compact && (
        <div className="mt-auto pt-2.5 text-[0.74rem]">
          {(k as KpiValue & { restricted?: boolean }).restricted ? (
            <p className="text-ink-3">원가 기반 지표 — 값·Baseline은 대표 화면에서 확인</p>
          ) : k.baseline ? (
            <p className="text-ink-2">
              Baseline {fmt(k.baseline.value)} <span className="text-ink-3">({k.baseline.period} · {k.baseline.sampleN}건{k.baseline.dataClass !== "LIVE" ? " · 데모 기준값 — 비교에 쓰지 않음" : ""})</span>
            </p>
          ) : (
            <p className="text-ink-3">Baseline 미기록 → 개선율 표시 안 함</p>
          )}
          {/* 개선율은 서버가 운영 데이터·운영 Baseline·같은 범위·표본 충족일 때만 보낸다 (데모·가설 기준값으로는 계산하지 않음) */}
          {k.delta !== null && k.dataClass === "LIVE" ? (
            <p className={cx("mt-0.5 font-bold", good ? "text-ok" : "text-bad")}>
              Baseline 대비 {k.delta > 0 ? "+" : ""}
              {pct(k.delta)}
            </p>
          ) : k.deltaNote ? (
            <p className="mt-0.5 text-ink-3">{k.deltaNote}</p>
          ) : null}
          {k.breakdown?.some((b) => b.delta !== null && b.delta !== undefined) && (
            <ul className="mt-1 space-y-0.5 text-ink-2">
              {k.breakdown
                .filter((b) => b.delta !== null && b.delta !== undefined)
                .map((b) => (
                  <li key={b.label}>
                    {b.label}: {fmt(b.value)} · Baseline 대비 {b.delta! > 0 ? "+" : ""}
                    {pct(b.delta!)}
                  </li>
                ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

export interface EventRow {
  seq: number;
  type: string;
  created_at: string;
  actor_name?: string | null;
  actor_role?: string | null;
  payload?: Record<string, unknown>;
}

/** 같은 사건번호의 업무 이벤트 타임라인 (내부 전용) */
export function CaseTimeline({ events, title = "사건 이력" }: { events: EventRow[]; title?: string }) {
  return (
    <Card>
      <CardHead title={title} sub="같은 사건번호로 연결된 모든 업무 기록 (추가만 가능 · 수정·삭제 불가)" />
      {events.length === 0 ? (
        <Empty title="기록이 없습니다." />
      ) : (
        <ol className="relative mx-5 mb-4 mt-1 border-l-2 border-line pl-4" data-testid="case-timeline">
          {events.map((e) => (
            <li key={e.seq} className="relative pb-3 last:pb-0">
              <span className={cx("absolute -left-[23px] top-1 h-3 w-3 rounded-full border-2 border-surface", /BLOCK|DEFECT|CANCEL|REJECT|VOID|DECLIN/.test(e.type) ? "bg-bad" : /SENT|CONFIRMED|DONE|DELIVERED|PAYMENT|CLOSED/.test(e.type) ? "bg-ok" : "bg-[var(--t-chart-1)]")} aria-hidden />
              <p className="text-[0.86rem] font-semibold text-ink">{EVENT_LABEL[e.type] ?? e.type}</p>
              <p className="text-[0.72rem] text-ink-3">
                {dt(e.created_at)} · {e.actor_name ?? (e.actor_role === "system" ? "시스템 자동" : e.actor_role ?? "")}
                {describePayload(e)}
              </p>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function describePayload(e: EventRow): string {
  const p = e.payload ?? {};
  const bits: string[] = [];
  if (typeof p.verdict === "string") bits.push(`판정 ${p.verdict}`);
  if (typeof p.reason === "string" && p.reason) bits.push(`사유: ${p.reason}`);
  if (typeof p.planNo === "string") bits.push(p.planNo);
  if (typeof p.shipmentNo === "string") bits.push(p.shipmentNo);
  if (typeof p.invoiceNo === "string") bits.push(p.invoiceNo);
  if (typeof p.amount === "number") bits.push(won(p.amount));
  return bits.length ? ` · ${bits.join(" · ")}` : "";
}

export function Section({ title, sub, right, children, className, tour, testid }: { title: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; tour?: string; testid?: string }) {
  return (
    <Card className={className} data-tour={tour} data-testid={testid}>
      <CardHead title={title} sub={sub} right={right} />
      <div className="px-5 pb-5">{children}</div>
    </Card>
  );
}

/** 표를 감싸 가로 스크롤 허용 (페이지 전체가 가로로 넘치지 않게) */
export function TableWrap({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("-mx-5 overflow-x-auto border-t border-line", className)}>{children}</div>;
}

/** 회신 기한 표시 (기한 상태는 서버가 계산한 값 — OVERDUE·SOON·OK·NONE) */
export function DueBadge({ at, state }: { at: string | null | undefined; state: string | undefined }) {
  if (!at || !state || state === "NONE") return null;
  const t = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(at));
  if (state === "OVERDUE")
    return (
      <Badge tone="bad" title={`회신 기한 ${t}`}>
        기한 지남 · {t}
      </Badge>
    );
  return (
    <Badge tone={state === "SOON" ? "warn" : "neutral"} title="회신 기한 (업무시간 기준)">
      회신 {t}
    </Badge>
  );
}

const GRADE_TONE: Record<MarginGrade, "ok" | "warn" | "bad"> = { GOAL: "ok", ABOVE_FLOOR: "warn", BELOW_FLOOR: "bad" };
/** 마진 등급 (판매가 기준 — 원가 없이 추천가·하한가로 서버가 계산) */
export function GradeBadge({ g }: { g: MarginGrade | null | undefined }) {
  if (!g) return null;
  return <Badge tone={GRADE_TONE[g]}>{MARGIN_GRADE_LABEL[g]}</Badge>;
}
