"use client";
/** 원판·잔재 최적화 — 같은 조건 비교 시험(일반 방식 vs 최적화 vs +잔재) · 원판 재고(LOT) · 잔재 재고 · 입출고 기록 */
import { useGlass } from "@/lib/client/glass";
import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { FlaskConical, PackagePlus, Plus, Trash2, X } from "lucide-react";
import type { NestResult } from "@/lib/engine/nesting";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { day, dt, num, pct, won } from "@/lib/client/format";
import { Q, Section } from "@/components/common";
import { ReasonButton } from "@/components/actions";
import { NestingView } from "@/components/viz/NestingView";
import { CmdForm } from "@/components/forms/CmdForm";
import { movedText } from "@/lib/client/moved";
import { MaterialNeeds, type Needs } from "@/components/inventory/MaterialNeeds";
import { Badge, Button, Card, Empty, Field, Input, Notice, PageHead, Select, Tabs, Toggle, cx } from "@/components/ui/ui";

interface Inv {
  skus: { id: string; materialId: string; widthMm: number; heightMm: number; unitCost: number | null; onHand: number; reserved: number; available: number }[];
  materials: { id: string; name: string; thicknessMm: number }[];
  lots: { id: string; lot_no: string; sku_id: string; supplier: string; received_on: string; qty_received: number; unit_cost?: number; remaining: number; cancelled_at: string | null; cancel_reason: string }[];
  purchases: { id: string; sku_id: string; left: number; expected_on: string }[];
  remnants: { id: string; material_id: string; width_mm: number; height_mm: number; status: string; location: string; version: number; created_at: string; source_plan: string | null; reserved_plan: string | null }[];
  moves: { id: string; kind: string; sku_id: string; d_on_hand: number; d_reserved: number; ref_type: string; note: string; created_at: string; lot_no: string | null; plan_no: string | null }[];
}

/**
 * 재고 조정 수량 — 늘릴지 줄일지 먼저 고르고 장수만 적는다.
 * 휴대폰 숫자 자판에는 '−'가 없을 수 있고, 적힌 5를 '-5'로 고쳐 치면 부호가 빠져 줄일 재고가 늘어날 수 있었다.
 */
function StockDelta({ onHand, delta, onChange }: { onHand: number; delta: number; onChange: (d: number) => void }) {
  const [dir, setDir] = useState<1 | -1 | 0>(0);
  const [n, setN] = useState("");
  const put = (d: 1 | -1 | 0, q: string) => {
    setDir(d);
    setN(q);
    onChange(d * (Number(q) || 0) || 0);
  };
  const after = onHand + delta;
  return (
    <div className="space-y-2.5">
      <div role="group" aria-label="늘릴지 줄일지" className="grid grid-cols-2 gap-2">
        {([[-1, "줄이기 (−)"], [1, "늘리기 (+)"]] as const).map(([d, t]) => (
          <button key={d} type="button" onClick={() => put(d, n)} aria-pressed={dir === d} className={cx("hov press h-11 rounded-xl border px-3 text-[0.88rem]", dir === d ? "border-ink bg-ink font-bold text-surface" : "border-line-strong bg-surface font-semibold text-ink-2")} data-testid={d < 0 ? "adj-minus" : "adj-plus"}>
            {t}
          </button>
        ))}
      </div>
      <Field label="몇 장" required htmlFor="adj-d">
        <Input id="adj-d" type="number" min={0} value={n} onChange={(e) => put(dir, e.target.value.replace("-", ""))} />
      </Field>
      <p className={cx("num text-[0.84rem]", after < 0 ? "font-semibold text-bad" : "text-ink-2")} role="status" data-testid="adj-after">
        {Number(n) > 0 && !dir ? "늘릴지 줄일지 골라주세요." : after < 0 ? `지금 재고 ${onHand}장보다 많이 줄일 수 없습니다.` : `지금 ${onHand}장 → 조정 후 ${after}장`}
      </p>
    </div>
  );
}

export default function OptimizePage() {
  const want = useSearchParams().get("tab");
  const [tab, setTab] = useState<"lab" | "needs" | "sheets" | "remnants" | "moves">(want === "needs" || want === "sheets" || want === "remnants" || want === "moves" ? want : "lab");
  const inv = useQuery<Inv>("inventory.overview", {});
  const needs = useQuery<Needs>("material.needs", {});
  return (
    <div>
      <PageHead title="원판·잔재 최적화" sub="같은 조각·원판·칼날 조건으로 일반 방식과 최적화 배치를 비교하고, 확정 주문에 모자란 원판과 원판·잔재 재고를 관리합니다." />
      <Tabs
        className="mb-4"
        value={tab}
        onChange={setTab}
        items={[
          { id: "lab", label: "같은 조건 비교 시험" },
          { id: "needs", label: "원판 소요·발주", count: needs.data?.toOrderSkus || undefined },
          { id: "sheets", label: "원판 재고" },
          { id: "remnants", label: "잔재 재고", count: inv.data?.remnants.filter((r) => r.status === "AVAILABLE").length },
          { id: "moves", label: "입출고 기록" },
        ]}
      />
      {tab === "lab" && <Lab materials={inv.data?.materials ?? []} />}
      {tab === "needs" && (
        <Q q={needs} rows={6}>
          {(d) => <MaterialNeeds d={d} />}
        </Q>
      )}
      {tab !== "lab" && tab !== "needs" && (
        <Q q={inv} rows={6}>
          {(d) => (tab === "sheets" ? <Sheets d={d} /> : tab === "remnants" ? <Remnants d={d} /> : <Moves d={d} />)}
        </Q>
      )}
    </div>
  );
}

interface LabR {
  empty?: boolean;
  canCost?: boolean;
  source: string;
  material: { id: string; name: string };
  pieces: number;
  conditions: { kerfMm: number; trimMm: number; rotation: boolean; sheetSizes: string[]; remnantRule: { minShortMm: number; minLongMm: number; minAreaM2: number } };
  baseline: { result: NestResult; ms: number; issues: string[] };
  optimized: { result: NestResult; ms: number; issues: string[] };
  withRemnants: { result: NestResult; ms: number; issues: string[] } | null;
  furnace: { loads: number; avgUtilization: number; cycleSec: number };
  limits: string[];
}

function Lab({ materials }: { materials: Inv["materials"] }) {
  const [form, setForm] = useState({ materialId: "CL8", mode: "preset" as "preset" | "random" | "custom" | "pending", preset: "window" as "window" | "facade" | "interior", seed: 7, count: 60, rotation: true, useRemnants: true, custom: [{ w: 1200, h: 1800, qty: 10 }, { w: 600, h: 900, qty: 12 }] });
  const [args, setArgs] = useState(form);
  const q = useQuery<LabR>("lab.compare", args);
  const [view, setView] = useState<"baseline" | "optimized" | "withRemnants">("optimized");
  const set = (p: Partial<typeof form>) => setForm({ ...form, ...p });
  return (
    <div className="space-y-5" data-tour="lab-compare">
      <Card className="p-5">
        <div className="grid gap-3 @3xl/main:grid-cols-4">
          <Field label="재질" htmlFor="lab-mat">
            <Select id="lab-mat" value={form.materialId} onChange={(e) => set({ materialId: e.target.value })}>
              {(materials.length ? materials : [{ id: "CL8", name: "투명 8mm", thicknessMm: 8 }]).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="조각 세트" htmlFor="lab-mode">
            <Select id="lab-mode" value={form.mode} onChange={(e) => set({ mode: e.target.value as typeof form.mode })}>
              <option value="preset">대표 사례</option>
              <option value="random">무작위 (시드 고정)</option>
              <option value="custom">직접 입력</option>
              <option value="pending">현재 계획 전 주문 (실제 데이터)</option>
            </Select>
          </Field>
          {form.mode === "preset" && (
            <Field label="사례" htmlFor="lab-preset">
              <Select id="lab-preset" value={form.preset} onChange={(e) => set({ preset: e.target.value as typeof form.preset })}>
                <option value="window">창호 혼합</option>
                <option value="facade">외장·대형판</option>
                <option value="interior">인테리어 소형 다품종</option>
              </Select>
            </Field>
          )}
          {form.mode === "random" && (
            <>
              <Field label="조각 수" htmlFor="lab-n">
                <Input id="lab-n" type="number" min={5} max={300} value={form.count} onChange={(e) => set({ count: Math.min(300, Math.max(5, Number(e.target.value) || 5)) })} />
              </Field>
              <Field label="시드" htmlFor="lab-seed">
                <Input id="lab-seed" type="number" min={1} value={form.seed} onChange={(e) => set({ seed: Math.max(1, Number(e.target.value) || 1) })} />
              </Field>
            </>
          )}
        </div>
        {form.mode === "custom" && (
          <div className="mt-3 space-y-2">
            {form.custom.map((c, i) => (
              <div key={i} className="grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
                {(["w", "h", "qty"] as const).map((k) => (
                  <Field key={k} label={k === "w" ? "가로 mm" : k === "h" ? "세로 mm" : "수량"} htmlFor={`c-${i}-${k}`}>
                    <Input id={`c-${i}-${k}`} type="number" min={1} value={c[k]} onChange={(e) => set({ custom: form.custom.map((x, z) => (z === i ? { ...x, [k]: Number(e.target.value) || 0 } : x)) })} />
                  </Field>
                ))}
                <button type="button" onClick={() => set({ custom: form.custom.filter((_, z) => z !== i) })} className="hov press mb-1 rounded-lg p-2 text-ink-3 hover:text-bad" aria-label={`${i + 1}번 삭제`}>
                  <X size={16} />
                </button>
              </div>
            ))}
            <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => set({ custom: [...form.custom, { w: 800, h: 1200, qty: 5 }] })} disabled={form.custom.length >= 30}>
              조각 추가
            </Button>
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-4">
            <Toggle checked={form.rotation} onChange={(v) => set({ rotation: v })} label="90° 회전 허용" id="lab-rot" />
            <Toggle checked={form.useRemnants} onChange={(v) => set({ useRemnants: v })} label="재고 잔재 포함 비교" id="lab-rem" />
          </div>
          <Button icon={<FlaskConical size={17} />} onClick={() => setArgs(form)} busy={q.refreshing} data-testid="lab-run">
            비교 계산
          </Button>
        </div>
      </Card>
      <Q q={q} rows={6}>
        {(r) =>
          r.empty ? (
            <Card>
              <Empty title={`${r.source} — 이 재질의 조각이 없습니다.`} />
            </Card>
          ) : (
            <>
              <Section primary title={`${r.material.name} · 조각 ${r.pieces}개`} sub={`${r.source} · 칼날 ${r.conditions.kerfMm}mm · 트림 ${r.conditions.trimMm}mm · 원판 ${r.conditions.sheetSizes.join(", ")} · 회전 ${r.conditions.rotation ? "허용" : "금지"}`} testid="lab-result">
                <div className="-mx-5 overflow-x-auto border-y border-line">
                  <table className="tbl tbl-fit min-w-[620px]">
                    <thead>
                      <tr>
                        <th />
                        <th className="text-right">일반 방식</th>
                        <th className="text-right">최적화</th>
                        {r.withRemnants && <th className="text-right">최적화 + 잔재</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {(
                        [
                          ["신규 원판", (x: NestResult) => `${x.metrics.newSheets}장`],
                          ["사용 잔재", (x: NestResult) => `${x.metrics.remnantsUsed}장`],
                          ["사용률", (x: NestResult) => pct(x.metrics.utilization)],
                          ["실질 사용률", (x: NestResult) => pct(x.metrics.effectiveUtilization)],
                          ["재사용 잔재 발생", (x: NestResult) => `${x.metrics.reusableRemnants}장 (${x.metrics.reusableRemnantAreaM2.toFixed(2)}㎡)`],
                          ["폐기 면적", (x: NestResult) => `${x.metrics.scrapAreaM2.toFixed(2)}㎡`],
                          ...(r.canCost ? ([["신규 원판 원가", (x: NestResult) => won(x.metrics.newSheetCost)]] as [string, (x: NestResult) => string][]) : []),
                          ["규격 초과(배치 불가)", (x: NestResult) => `${x.unplaced.length}개`],
                        ] as [string, (x: NestResult) => string][]
                      ).map(([label, f]) => (
                        <tr key={label}>
                          <td>{label}</td>
                          <td className="num text-right">{f(r.baseline.result)}</td>
                          <td className="num text-right font-semibold">{f(r.optimized.result)}</td>
                          {r.withRemnants && <td className="num text-right font-semibold">{f(r.withRemnants.result)}</td>}
                        </tr>
                      ))}
                      <tr>
                        <td>자동 검증</td>
                        {[r.baseline, r.optimized, ...(r.withRemnants ? [r.withRemnants] : [])].map((x, i) => (
                          <td key={i} className="text-right">
                            {x.issues.length === 0 ? <Badge tone="ok">통과</Badge> : <Badge tone="bad" title={x.issues.join("\n")}>문제 {x.issues.length}</Badge>}
                          </td>
                        ))}
                      </tr>
                      <tr>
                        <td>계산 시간</td>
                        {[r.baseline, r.optimized, ...(r.withRemnants ? [r.withRemnants] : [])].map((x, i) => (
                          <td key={i} className="num text-right text-ink-3">
                            {num(x.ms)}ms
                          </td>
                        ))}
                      </tr>
                    </tbody>
                  </table>
                </div>
                <div className="mt-3 rounded-xl bg-surface-2 p-3 text-[0.8rem]">
                  {r.baseline.result.metrics.newSheets > 0 && (
                    <p>
                      이 조각 세트에서 최적화는 일반 방식 대비 원판 <b className="num">{r.baseline.result.metrics.newSheets - r.optimized.result.metrics.newSheets}장</b>
                      {r.withRemnants && (
                        <>
                          {" "}
                          (잔재 포함 시 <b className="num">{r.baseline.result.metrics.newSheets - r.withRemnants.result.metrics.newSheets}장</b>)
                        </>
                      )}{" "}
                      차이입니다. <span className="text-ink-3">— 계산 시뮬레이션 결과이며 현장 실측이 아닙니다.</span>
                    </p>
                  )}
                  <p className="mt-1 text-ink-3">같은 조건 강화로: {r.furnace.loads}회 · 평균 바닥 사용 {pct(r.furnace.avgUtilization)} · 1회 {Math.round(r.furnace.cycleSec / 60)}분</p>
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <Tabs value={view} onChange={setView} items={[{ id: "baseline", label: "일반 방식" }, { id: "optimized", label: "최적화" }, ...(r.withRemnants ? [{ id: "withRemnants" as const, label: "최적화 + 잔재" }] : [])]} />
                </div>
                <div className="mt-3">
                  <NestingView stocks={(view === "withRemnants" && r.withRemnants ? r.withRemnants : view === "baseline" ? r.baseline : r.optimized).result.stocks} max={8} width={220} />
                </div>
              </Section>
              <Notice tone="info" title="이 비교의 한계">
                <ul className="mt-1 list-disc pl-5">
                  {r.limits.map((l) => (
                    <li key={l}>{l}</li>
                  ))}
                  <li>절단 최적화·잔재 관리는 업계에 이미 있는 기능이며, 이 시스템의 독자 기술로 주장하지 않습니다. 차별점 가설은 &lsquo;수주 판단 단계에서 원가·납기·통합 생산을 같은 엔진으로 계산해 견적과 연결&rsquo;하는 데 있습니다.</li>
                </ul>
              </Notice>
            </>
          )
        }
      </Q>
    </div>
  );
}

function Sheets({ d }: { d: Inv }) {
  const { me } = useSession();
  const canEdit = me?.role === "ceo" || me?.role === "production" || me?.role === "office";
  const isCeo = me?.role === "ceo";
  const glass = useGlass();
  const mat = useMemo(() => new Map(d.materials.map((m) => [m.id, m.name])), [d.materials]);
  // 재고가 없는 규격은 접어 둔다 — 없다고 다 문제는 아니다 (모자란 것은 '원판 소요·발주'가 주문 기준으로 알려준다)
  const [all, setAll] = useState(false);
  const empty = d.skus.filter((s) => s.onHand === 0 && s.reserved === 0);
  const shown = all ? d.skus : d.skus.filter((s) => !empty.includes(s));
  return (
    <div className="space-y-5">
      <Section
        title="원판 규격별 재고"
        sub="재고 = 입고 − 소비 ± 조정 (원장에서 계산) · 가용 = 재고 − 생산계획 예약 · 주문에 모자란 장수는 '원판 소요·발주'에서 봅니다"
        right={
          canEdit && (
            <CmdForm
              name="inventory.receive"
              title="원판 입고"
              button={<><PackagePlus size={16} /> 입고 기록</>}
              done={(r) => movedText("입고를 기록했습니다.", r)}
              testid="stock-receive"
              // 발주를 고르면 규격은 그 발주의 것 — 같은 원판이 재고와 '들어올 원판'에 두 번 잡히지 않게 잇는다
              map={({ purchaseId, ...a }) => {
                const p = d.purchases.find((x) => x.id === purchaseId);
                return p ? { ...a, purchaseId: p.id, skuId: p.sku_id } : { ...a, noPurchase: purchaseId === "NONE" };
              }}
              fields={[
                ...(d.purchases.length
                  ? [{ k: "purchaseId", label: "어느 발주의 원판인가요?", type: "select" as const, options: [["", "골라주세요"], ...d.purchases.map((p): [string, string] => [p.id, `${glass.sku(p.sku_id)} · ${p.left}장 · ${day(p.expected_on)} 예정`]), ["NONE", "발주와 무관한 입고"]] as [string, string][] }]
                  : []),
                { k: "skuId", label: "원판 규격", show: (v) => !d.purchases.length || v.purchaseId === "NONE", type: "select", options: d.skus.map((s) => [s.id, `${mat.get(s.materialId) ?? s.materialId} ${s.widthMm}×${s.heightMm}`]) },
                { k: "lotNo", label: "LOT 번호", type: "text" },
                { k: "supplier", label: "공급사", type: "text", optional: true, show: (v) => !d.purchases.length || v.purchaseId === "NONE" },
                { k: "receivedOn", label: "입고일", type: "date", today: true },
                { k: "qty", label: "수량(장)", type: "number" },
                { k: "over", label: "발주보다 많이 들어왔습니다", type: "toggle", show: (v) => d.purchases.some((p) => p.id === v.purchaseId && Number(v.qty) > p.left) },
                // 매입 단가 입력은 대표만 — 영업·생산은 비우면 기준 단가로 기록 (서버가 처리)
                ...(isCeo ? [{ k: "unitCost", label: "장당 단가(원)", type: "number" as const, optional: true, hint: "비우면 원판 기준 단가" }] : []),
              ]}
              intro={isCeo ? undefined : "매입 단가는 대표 전용입니다. 이 입고는 원판 규격의 기준 단가로 기록됩니다."}
            />
          )
        }
      >
        <div className="-mx-5 overflow-x-auto border-t border-line">
          <table className="tbl tbl-cards min-w-[640px]" data-cols="3">
            <thead>
              <tr>
                <th>재질</th>
                <th>규격</th>
                <th className="text-right">재고</th>
                <th className="text-right">예약</th>
                <th className="text-right">가용</th>
                {isCeo && <th className="text-right">기준 단가</th>}
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((s) => (
                <tr key={s.id} className="hov-row">
                  <td className="font-semibold" data-c="title">{mat.get(s.materialId) ?? s.materialId}</td>
                  <td className="num" data-c="tag">
                    {s.widthMm}×{s.heightMm}
                  </td>
                  <td className="num text-right" data-label="재고">{s.onHand}</td>
                  <td className="num text-right text-ink-3" data-label="예약">{s.reserved}</td>
                  <td className={cx("num text-right font-bold", s.available <= 0 && "text-ink-3")} data-label="가용">{s.available}</td>
                  {isCeo && <td className="num text-right" data-label="기준 단가">{won(s.unitCost)}</td>}
                  <td className="text-right" data-c="act">
                    {(me?.role === "ceo" || me?.role === "production") && (
                      <ReasonButton name="inventory.adjust" args={{ skuId: s.id }} title={`재고 조정 · ${glass.sku(s.id)}`} label="조정 사유 (실사 차이·파손 등)" size="sm" variant="ghost" done={(r) => movedText("재고를 조정했습니다.", r)} extra={(v, set) => (
                        <StockDelta onHand={s.onHand} delta={Number(v.delta ?? 0)} onChange={(delta) => set({ delta })} />
                      )}>
                        조정
                      </ReasonButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {empty.length > 0 && (
          <Button size="sm" variant="ghost" className="mt-2 w-full" onClick={() => setAll(!all)} aria-expanded={all} data-testid="stock-empty-toggle">
            {all ? "재고 없는 규격 접기" : `재고 없는 규격 ${empty.length}종 보기`}
          </Button>
        )}
      </Section>
      <Section title="입고 LOT" sub={isCeo ? "재단 시 먼저 들어온 LOT부터 소비(FIFO) — 실제 원가 정산에 LOT 단가 사용" : "재단 시 먼저 들어온 LOT부터 소비(FIFO) · 단가는 대표 전용"}>
        <div className="-mx-5 overflow-x-auto border-t border-line">
          <table className="tbl tbl-cards min-w-[620px]" data-cols="3">
            <thead>
              <tr>
                <th>LOT</th>
                <th>규격</th>
                <th>공급사</th>
                <th>입고일</th>
                <th className="text-right">입고</th>
                <th className="text-right">남음</th>
                {isCeo && <th className="text-right">단가</th>}
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {d.lots.map((l) => (
                <tr key={l.id}>
                  <td className="font-semibold" data-c="title">{l.lot_no} {l.cancelled_at && <Badge tone="neutral">입고 취소</Badge>}</td>
                  <td className="num text-[0.82rem]" data-c="sub">{glass.sku(l.sku_id)}</td>
                  <td className="text-[0.82rem]" data-c="wide" data-label="공급사">{l.supplier || "—"}</td>
                  <td className="num" data-label="입고일">{day(l.received_on)}</td>
                  <td className="num text-right" data-label="입고 수량">{l.qty_received}</td>
                  <td className="num text-right font-semibold" data-label="남음">{l.remaining}</td>
                  {isCeo && <td className="num text-right" data-label="단가">{won(l.unit_cost)}</td>}
                  {canEdit && (
                    <td className="text-right" data-c="act">
                      {/* 아직 한 장도 쓰지 않은 LOT만 — 쓴 뒤의 차이는 '조정'으로 맞춘다 */}
                      {!l.cancelled_at && l.remaining === l.qty_received && (
                        <ReasonButton name="inventory.cancelReceipt" args={{ lotId: l.id }} title={`입고 취소 · ${l.lot_no}`} label="취소 사유 (수량 오타·중복 기록 등)" body={`${glass.sku(l.sku_id)} ${l.qty_received}장 입고를 없던 일로 되돌립니다. 기록은 남고, 이 입고로 끝난 발주는 다시 기다리는 상태가 됩니다. 실제로 들어온 원판은 다시 입고로 적어주세요.`} size="sm" variant="ghost" ok="입고 취소" done={(r) => movedText("입고를 취소했습니다.", r)} testid="receipt-cancel">
                          입고 취소
                        </ReasonButton>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

function Remnants({ d }: { d: Inv }) {
  const glass = useGlass();
  const { me } = useSession();
  const canEdit = me?.role === "ceo" || me?.role === "production";
  const [mat, setMat] = useState("all");
  const list = d.remnants.filter((r) => mat === "all" || r.material_id === mat);
  const mats = [...new Set(d.remnants.map((r) => r.material_id))];
  return (
    <Section
      title={`잔재 ${d.remnants.length}장`}
      sub="재단 후 남은 재사용 가능 조각 — 다음 생산계획에서 원판보다 먼저 배치합니다. 예약된 잔재는 다른 계획에 쓰이지 않습니다."
      right={
        <>
          <Select value={mat} onChange={(e) => setMat(e.target.value)} className="h-9 w-36" aria-label="재질 선택">
            <option value="all">전체 재질</option>
            {mats.map((m) => (
              <option key={m} value={m}>
                {glass.name(m)}
              </option>
            ))}
          </Select>
          {canEdit && (
            <CmdForm
              name="remnant.add"
              title="잔재 등록"
              button={<><Plus size={16} /> 잔재 등록</>}
              done={(r) => movedText("잔재를 등록했습니다.", r)}
              fields={[
                { k: "materialId", label: "재질", type: "select", options: d.materials.map((m) => [m.id, m.name]) },
                { k: "widthMm", label: "가로 mm", type: "number" },
                { k: "heightMm", label: "세로 mm", type: "number" },
                { k: "location", label: "보관 위치", type: "text", optional: true },
              ]}
            />
          )}
        </>
      }
    >
      {list.length === 0 ? (
        <Empty title="잔재가 없습니다." />
      ) : (
        <ul className="grid gap-2 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
          {list.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-[0.82rem]">
              <div className="min-w-0">
                <p className="num font-semibold">
                  {glass.name(r.material_id)} · {r.width_mm}×{r.height_mm} <span className="font-normal text-ink-3">({((r.width_mm * r.height_mm) / 1e6).toFixed(2)}㎡)</span>
                </p>
                <p className="truncate text-[0.72rem] text-ink-3">
                  {r.location || "위치 미기재"} · {r.source_plan ? `${r.source_plan}에서 발생` : "수동 등록"} · {dt(r.created_at, false)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {r.status === "RESERVED" ? <Badge tone="info">{r.reserved_plan} 예약</Badge> : <Badge tone="ok">사용 가능</Badge>}
                {canEdit && r.status === "AVAILABLE" && (
                  <ReasonButton name="remnant.scrap" args={{ remnantId: r.id, expectedVersion: r.version }} title="잔재 폐기" label="폐기 사유" size="sm" variant="ghost" icon={<Trash2 size={14} />} done={(r) => movedText("폐기했습니다.", r)}>
                    <span className="sr-only">폐기</span>
                  </ReasonButton>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

const MOVE: Record<string, string> = { RECEIPT: "입고", RESERVE: "예약", RELEASE: "예약 해제", CONSUME: "소비", ADJUST: "조정" };
function Moves({ d }: { d: Inv }) {
  const glass = useGlass();
  return (
    <Section title="최근 원판 입출고 (원장)" sub="재고 수량은 이 기록의 합으로만 바뀝니다 (직접 수정 없음)">
      <div className="-mx-5 overflow-x-auto border-t border-line">
        <table className="tbl tbl-cards min-w-[640px]">
          <thead>
            <tr>
              <th>시각</th>
              <th>구분</th>
              <th>규격</th>
              <th className="text-right">재고 변화</th>
              <th className="text-right">예약 변화</th>
              <th>근거</th>
            </tr>
          </thead>
          <tbody>
            {d.moves.map((m) => (
              <tr key={m.id}>
                <td className="num text-[0.8rem]" data-c="title">{dt(m.created_at)}</td>
                <td data-c="tag">
                  <Badge tone={m.kind === "CONSUME" ? "warn" : m.kind === "RECEIPT" ? "ok" : m.kind === "ADJUST" ? "bad" : "neutral"}>{MOVE[m.kind] ?? m.kind}</Badge>
                </td>
                <td className="num text-[0.8rem]" data-c="sub">{glass.sku(m.sku_id)}</td>
                <td className="num text-right" data-label="재고 변화">{m.d_on_hand > 0 ? `+${m.d_on_hand}` : m.d_on_hand || ""}</td>
                <td className="num text-right text-ink-3" data-label="예약 변화">{m.d_reserved > 0 ? `+${m.d_reserved}` : m.d_reserved || ""}</td>
                <td className="max-w-[240px] truncate text-[0.8rem] text-ink-3" data-c="full">{[m.plan_no, m.lot_no && `LOT ${m.lot_no}`, m.note].filter(Boolean).join(" · ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}
