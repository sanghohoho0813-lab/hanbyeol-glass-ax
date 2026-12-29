"use client";
/** 재단 계획 상세 — 배치도 · 일반 방식 대비 · 포함 조각 · 강화로 적재 · 원판 재고 이동 · 재단 완료(실제 사용 원판·잔재 기록) */
import Link from "next/link";
import { useGlass } from "@/lib/client/glass";
import { use, useState } from "react";
import { Plus, Printer, X } from "lucide-react";
import { useCommand, useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { LOAD_STATUS, PLAN_STATUS } from "@/lib/client/labels";
import { day, dt, pct, won } from "@/lib/client/format";
import { CaseNo, Q, SB, Section } from "@/components/common";
import { CmdButton, ReasonButton } from "@/components/actions";
import { FurnaceBed, markOf, NestingView, type VizStock } from "@/components/viz/NestingView";
import { useToast } from "@/components/ui/overlay";
import { Badge, Button, Card, ErrorBox, Field, Input, LinkButton, Notice, PageHead, Select, Stat } from "@/components/ui/ui";
import { usePageCrumb } from "@/components/shell/crumb";

interface Metrics {
  pieces: number;
  newSheets: number;
  remnantsUsed: number;
  utilization: number;
  effectiveUtilization: number;
  reusableRemnants: number;
  scrapAreaM2: number;
  shortageSheets: number;
  sheetsBySku: Record<string, number>;
}
interface PlanD {
  plan: { id: string; plan_no: string; material_id: string; status: string; algorithm: string; engine_version: string; layout: VizStock[]; metrics: Metrics; baseline_metrics: Metrics | null; order_ids: string[]; planned_date: string | null; created_at: string; released_at: string | null; cut_at: string | null; version: number; cost_metrics?: { newSheetCost?: number; baselineNewSheetCost?: number | null }; short_now: number; short_alone: number };
  items: { order_line_id: string; pieces: number; line_no: number; description: string; case_no: string; order_id: string; customer_name: string }[];
  loads: { id: string; load_no: string; process: string; thickness_mm: number; coated: boolean; status: string; planned_date: string | null; layout: { ref: string; x: number; y: number; w: number; h: number }[]; utilization: number; cycle_sec: number; version: number }[];
  moves: { kind: string; sku_id: string; d_on_hand: number; d_reserved: number; created_at: string; lot_no: string | null }[];
  remnantsCreated: { id: string; width_mm: number; height_mm: number; status: string }[];
}

export default function PlanPage({ params }: { params: Promise<{ planId: string }> }) {
  const glass = useGlass();
  const { planId } = use(params);
  const q = useQuery<PlanD>("plan.detail", { planId });
  usePageCrumb((q.data ? `계획 ${q.data.plan.plan_no}` : null));
  const cfg = useQuery<{ config: { furnace: { bedWidthMm: number; bedLengthMm: number } } }>("settings.get", {});
  const { me } = useSession();
  const canAct = me?.role === "ceo" || me?.role === "production";
  return (
    <Q q={q} rows={8}>
      {(d) => {
        const p = d.plan;
        const m = p.metrics;
        const b = p.baseline_metrics;
        const bed = cfg.data?.config.furnace;
        // it.pieces는 완제품 장수 — 접합은 한 장에 여러 판을 자르므로 조각 수는 배치도에서 센다
        const cutOf = (ref: string) => p.layout.reduce((t, s) => t + s.placements.filter((x) => x.ref === ref).length, 0);
        const names = new Map(d.items.map((it) => [it.order_line_id, `${it.case_no} · ${it.line_no}. ${glass.text(it.description)}`]));
        const marks = new Map(d.items.map((it, i) => [it.order_line_id, markOf(i)]));
        return (
          <div>
            <PageHead
              kicker={
                <span className="inline-flex items-center gap-2">
                  <Link href="/ax/production" className="hover:underline">
                    생산계획
                  </Link>
                  <span aria-hidden>›</span> <SB map={PLAN_STATUS} v={p.status} />
                </span>
              }
              title={`${p.plan_no} · ${glass.name(p.material_id)}`}
              sub={`작성 ${dt(p.created_at)}${p.released_at ? ` · 지시 ${dt(p.released_at)}` : ""}${p.cut_at ? ` · 재단 ${dt(p.cut_at)}` : ""}`}
              right={
                <>
                  <LinkButton href={`/ax/production/plans/${p.id}/print`} icon={<Printer size={16} />} testid="plan-print">
                    작업지시서
                  </LinkButton>
                  {canAct && (
                  <>
                    {p.status === "PLANNED" && (
                      <CmdButton name="plan.release" args={{ planId: p.id, expectedVersion: p.version }} variant="primary" done="작업 지시했습니다." testid="plan-release">
                        작업 지시
                      </CmdButton>
                    )}
                    {["PLANNED", "RELEASED"].includes(p.status) && (
                      <ReasonButton name="plan.cancel" args={{ planId: p.id, expectedVersion: p.version }} title="계획 취소" label="취소 사유" variant="ghost" done="계획을 취소했습니다.">
                        계획 취소
                      </ReasonButton>
                    )}
                  </>
                  )}
                </>
              }
            />
            {p.short_now > 0 && (
              <Notice tone={p.short_alone > 0 ? "bad" : "warn"} title={p.short_alone > 0 ? `원판 ${p.short_now}장 부족` : `더 급한 계획이 쓰고 나면 원판 ${p.short_now}장 부족`}>
                {p.short_alone > 0 ? "원판이 들어와야 작업 지시할 수 있습니다." : "지금 이 계획부터 작업 지시할 수는 있지만, 그러면 더 급한 계획이 모자라게 됩니다."} 발주했으면 입고 예정일을, 들어왔으면 입고를 기록해주세요.
                <span className="mt-2 block">
                  <LinkButton href="/ax/optimize?tab=needs" size="sm" className="min-h-[44px]">
                    원판 소요·발주 보기
                  </LinkButton>
                </span>
              </Notice>
            )}
            <div className="mt-4 space-y-5">
              <div className="grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
                <Stat label="신규 원판" value={`${m.newSheets}장`} sub={b ? <span className={m.newSheets < b.newSheets ? "font-semibold text-ok" : undefined}>일반 방식 {b.newSheets}장</span> : undefined} />
                <Stat label="사용률" value={pct(m.utilization)} sub={b ? `일반 방식 ${pct(b.utilization)}` : undefined} />
                <Stat label="사용 잔재 · 새 잔재" value={`${m.remnantsUsed} · ${m.reusableRemnants}장`} />
                {p.cost_metrics ? (
                  <Stat label="신규 원판 원가" value={won(p.cost_metrics.newSheetCost ?? null)} sub={p.cost_metrics.baselineNewSheetCost != null ? `일반 방식 ${won(p.cost_metrics.baselineNewSheetCost)}` : undefined} />
                ) : (
                  <Stat label="폐기 면적" value={`${m.scrapAreaM2.toFixed(2)}㎡`} sub={b ? <span className={m.scrapAreaM2 < b.scrapAreaM2 ? "font-semibold text-ok" : undefined}>일반 방식 {b.scrapAreaM2.toFixed(2)}㎡</span> : undefined} />
                )}
              </div>
              <p className="text-[0.74rem] text-ink-3">일반 방식 = 같은 조각을 선반형(FFDH)·기본 규격 1종·잔재 미사용으로 배치한 비교 기준 (한별강화의 실제 현재 재단 방식은 확인 전). 개선 효과의 실측은 재단 완료 기록이 쌓인 뒤 실증·성과 화면에서 봅니다. 계산 방식: {p.algorithm} ({p.engine_version})</p>
              <Section primary title="배치도" sub={`조각 ${m.pieces}개 · 칼날·트림 반영 실제 좌표`}>
                <NestingView stocks={p.layout} names={names} max={12} width={240} testid="plan-layout" />
              </Section>
              <div className="grid gap-5 @3xl/main:grid-cols-2">
                <Section title="포함된 주문 조각">
                  <ul className="divide-y divide-line text-[0.82rem]">
                    {d.items.map((it) => (
                      <li key={it.order_line_id} className="flex items-center justify-between gap-2 py-2">
                        <span className="min-w-0 truncate">
                          <b className="num mr-1 text-ink-2">{marks.get(it.order_line_id)}</b>
                          <CaseNo v={it.case_no} href={`/ax/orders/${it.order_id}`} /> {it.customer_name} · {it.line_no}. {glass.text(it.description)}
                        </span>
                        <span className="num shrink-0 text-right font-semibold">
                          {cutOf(it.order_line_id)}조각
                          {cutOf(it.order_line_id) !== it.pieces && <span className="block text-[0.72rem] font-normal text-ink-3">완제품 {it.pieces}장</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </Section>
                <Section title="원판 재고 이동" sub="예약 → 재단 시 FIFO LOT 소비">
                  {d.moves.length === 0 ? (
                    <p className="text-[0.84rem] text-ink-3">기록 없음</p>
                  ) : (
                    <ul className="space-y-1 text-[0.8rem]">
                      {d.moves.map((mv, i) => (
                        <li key={i} className="flex justify-between gap-2">
                          <span>
                            <Badge tone={mv.kind === "CONSUME" ? "warn" : mv.kind === "RESERVE" ? "info" : "neutral"}>{mv.kind === "CONSUME" ? "소비" : mv.kind === "RESERVE" ? "예약" : mv.kind === "RELEASE" ? "예약 해제" : mv.kind}</Badge> {glass.sku(mv.sku_id)} {mv.lot_no && <span className="text-ink-3">LOT {mv.lot_no}</span>}
                          </span>
                          <span className="num">{mv.kind === "CONSUME" ? mv.d_on_hand : mv.d_reserved}장</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {d.remnantsCreated.length > 0 && <p className="mt-2 text-[0.78rem] text-ok">새 잔재 {d.remnantsCreated.length}장 재고 등록: {d.remnantsCreated.map((r) => `${r.width_mm}×${r.height_mm}`).join(", ")}</p>}
                </Section>
              </div>
              {d.loads.length > 0 && (
                <Section title={`강화로 적재 ${d.loads.length}회`} sub="재단 완료 후 강화 완료를 기록하면 주문 강화 수량이 올라갑니다">
                  <div className="flex flex-wrap gap-4">
                    {d.loads.map((l) => (
                      <div key={l.id} className="w-[260px] rounded-2xl border border-line p-3">
                        <div className="mb-2 flex items-center justify-between gap-2 text-[0.8rem]">
                          <span className="font-semibold">
                            {l.load_no} · {l.process === "HS" ? "배강도" : "강화"} {l.thickness_mm}mm
                          </span>
                          <SB map={LOAD_STATUS} v={l.status} />
                        </div>
                        {bed && <FurnaceBed placements={l.layout} marks={marks} bedW={bed.bedWidthMm} bedL={bed.bedLengthMm} width={232} title={`${Math.round(l.cycle_sec / 60)}분 · ${day(l.planned_date)}`} />}
                        {canAct && l.status === "PLANNED" && p.status === "CUT" && (
                          <div className="mt-2">
                            <CmdButton name="load.done" args={{ loadId: l.id, expectedVersion: l.version }} size="sm" variant="primary" done={`${l.load_no} 강화 완료`}>
                              강화 완료
                            </CmdButton>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </Section>
              )}
              {canAct && p.status === "RELEASED" && <CutDoneForm d={d} />}
            </div>
          </div>
        );
      }}
    </Q>
  );
}


function CutDoneForm({ d }: { d: PlanD }) {
  const glass = useGlass();
  const p = d.plan;
  const cmd = useCommand();
  const toast = useToast();
  const skus = Object.keys(p.metrics.sheetsBySku);
  const planned = p.layout.flatMap((s) => (s.reusable ?? []).map((r) => ({ widthMm: Math.floor(r.w), heightMm: Math.floor(r.h) })));
  const [rem, setRem] = useState(planned);
  const [extra, setExtra] = useState<{ skuId: string; count: number; reason: string }[]>([]);
  const [minutes, setMinutes] = useState(0);
  const [note, setNote] = useState("");
  async function go() {
    const r = await cmd.run<{ actualSheets: number; remnantsCreated: number }>("plan.cutDone", { planId: p.id, expectedVersion: p.version, extraSheets: extra.filter((x) => x.count > 0), remnantsCreated: rem.filter((x) => x.widthMm >= 50 && x.heightMm >= 50), workMinutes: minutes, note });
    if (r) toast("ok", `재단 완료 — 원판 ${r.actualSheets}장 소비, 잔재 ${r.remnantsCreated}장 등록`);
  }
  return (
    <Card className="p-5" id="cut" data-testid="cut-done-form">
      <h2 className="text-[1.02rem] font-bold">재단 완료 기록</h2>
      <p className="mt-0.5 text-[0.8rem] text-ink-3">계획대로 잘랐다면 그대로 저장하세요. 추가로 쓴 원판(파손 등)과 실제로 남긴 잔재 크기를 고치면 실제 원가·재고에 반영됩니다.</p>
      <div className="mt-4 grid gap-5 @3xl/main:grid-cols-2">
        <div>
          <p className="mb-2 text-[0.84rem] font-semibold">남긴 잔재 ({rem.length}장)</p>
          <div className="space-y-2">
            {rem.map((r, i) => (
              <div key={i} className="flex items-center gap-2">
                <Input type="number" className="h-10" value={r.widthMm} onChange={(e) => setRem(rem.map((x, k) => (k === i ? { ...x, widthMm: Number(e.target.value) || 0 } : x)))} aria-label={`잔재 ${i + 1} 가로`} />
                <span className="text-ink-3">×</span>
                <Input type="number" className="h-10" value={r.heightMm} onChange={(e) => setRem(rem.map((x, k) => (k === i ? { ...x, heightMm: Number(e.target.value) || 0 } : x)))} aria-label={`잔재 ${i + 1} 세로`} />
                <button type="button" onClick={() => setRem(rem.filter((_, k) => k !== i))} className="hov press rounded-lg p-2 text-ink-3 hover:text-bad" aria-label={`잔재 ${i + 1} 삭제 (폐기함)`}>
                  <X size={16} />
                </button>
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setRem([...rem, { widthMm: 500, heightMm: 500 }])}>
              잔재 추가
            </Button>
          </div>
        </div>
        <div>
          <p className="mb-2 text-[0.84rem] font-semibold">추가로 쓴 원판</p>
          <div className="space-y-2">
            {extra.map((x, i) => (
              <div key={i} className="grid grid-cols-[1fr_4.5rem_auto] gap-2">
                <Select className="h-10" value={x.skuId} onChange={(e) => setExtra(extra.map((y, k) => (k === i ? { ...y, skuId: e.target.value } : y)))} aria-label="원판 규격">
                  {skus.map((s) => (
                    <option key={s} value={s}>
                      {glass.sku(s)}
                    </option>
                  ))}
                </Select>
                <Input className="h-10" type="number" min={1} value={x.count} onChange={(e) => setExtra(extra.map((y, k) => (k === i ? { ...y, count: Math.max(0, Number(e.target.value) || 0) } : y)))} aria-label="장수" />
                <button type="button" onClick={() => setExtra(extra.filter((_, k) => k !== i))} className="hov press rounded-lg p-2 text-ink-3 hover:text-bad" aria-label="삭제">
                  <X size={16} />
                </button>
                <Input className="col-span-3 h-10" placeholder="사유 (예: 재단 중 파손)" value={x.reason} onChange={(e) => setExtra(extra.map((y, k) => (k === i ? { ...y, reason: e.target.value } : y)))} aria-label="사유" />
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setExtra([...extra, { skuId: skus[0], count: 1, reason: "" }])} disabled={!skus.length}>
              추가 원판
            </Button>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Field label="작업 시간(분)" htmlFor="cut-min">
              <Input id="cut-min" type="number" min={0} value={minutes} onChange={(e) => setMinutes(Math.max(0, Number(e.target.value) || 0))} />
            </Field>
            <Field label="메모" htmlFor="cut-note">
              <Input id="cut-note" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
        </div>
      </div>
      <div className="mt-4">
        <ErrorBox error={cmd.error} />
      </div>
      <div className="mt-3 flex justify-end">
        <Button size="lg" busy={cmd.busy} onClick={go} data-testid="cut-done">
          재단 완료 저장
        </Button>
      </div>
    </Card>
  );
}
