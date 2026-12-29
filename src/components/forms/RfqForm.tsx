"use client";
/**
 * 견적 요청 입력 (거래처 포털 · 사무실 대리 입력 공용)
 * - 입력 중 내용은 이 기기에 임시 보관 (새로고침·연결 끊김에도 유지), 제출 성공 시 삭제
 * - 요청 키(clientKey)를 한 번만 만들어 재시도해도 같은 요청 1건만 생긴다 (서버 중복 방지)
 * - 품목이 많으면(4개부터) 한 줄 요약으로 접어 보여 준다 · 치수 목록 붙여넣기(SizeListPaste)로 한 번에 넣는다
 * - 도면 첨부: 요청 키로 임시 보관 → 제출 시 요청에 연결
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Copy, Paperclip, Plus, Trash2, X } from "lucide-react";
import { ApiError, call, newKey } from "@/lib/client/api";
import { useCommand, useQuery } from "@/lib/client/data";
import { EDGE_LABEL, INTERLAYER_LABEL, PROCESS_LABEL, PRODUCT_LABEL } from "@/lib/client/labels";
import { resolveSpec, type SizeRow } from "@/lib/shared/sizeList";
import { PasteButton, SizeListPaste, type PasteDefaults } from "@/components/forms/SizeListPaste";
import { useToast } from "@/components/ui/overlay";
import { Button, Card, ErrorBox, Field, Input, Notice, Select, Textarea, Toggle, cx } from "@/components/ui/ui";

type Kind = "TEMPERED" | "HEAT_STRENGTHENED" | "LAMINATED";
interface Hole {
  diameterMm: number | "";
  xMm: number | "";
  yMm: number | "";
}
export interface LineDraft {
  label: string;
  kind: Kind;
  plies: { materialId: string; process: "TEMPER" | "HS" | "ANNEALED" }[];
  interlayer: "PVB_076" | "PVB_152" | "SGP_152";
  widthMm: number | "";
  heightMm: number | "";
  qty: number | "";
  edge: "SEAMED" | "FLAT_POLISH" | "PENCIL_POLISH";
  holes: Hole[];
  notches: number;
  cutouts: number;
  rotationAllowed: boolean;
  note: string;
  /** 화면에서만 쓰는 값: 펼침 여부 (정하지 않으면 품목이 3개 이하일 때 펼침) */
  open?: boolean;
}
interface Draft {
  clientKey: string;
  customerId: string;
  channel: string;
  siteName: string;
  shipTo: string;
  requestedDate: string;
  targetPrice: number | "";
  includeDelivery: boolean;
  note: string;
  lines: LineDraft[];
  files: { id: string; name: string; size: number }[];
  /** 제작 불가 회신에 붙은 대안 사양으로 다시 요청할 때: 원래 요청 */
  sourceRfqId?: string;
}
interface Material {
  id: string;
  name: string;
  thicknessMm: number;
  base: string;
}

const emptyLine = (mat = "CL8"): LineDraft => ({ label: "", kind: "TEMPERED", plies: [{ materialId: mat, process: "TEMPER" }], interlayer: "PVB_076", widthMm: "", heightMm: "", qty: "", edge: "FLAT_POLISH", holes: [], notches: 0, cutouts: 0, rotationAllowed: true, note: "" });
const newDraft = (): Draft => ({ clientKey: newKey().replace(/[^A-Za-z0-9_-]/g, ""), customerId: "", channel: "PHONE", siteName: "", shipTo: "", requestedDate: "", targetPrice: "", includeDelivery: true, note: "", lines: [emptyLine()], files: [] });

const MAX_LINES = 60;
/** 아무것도 적지 않은 품목 — 붙여넣기 할 때 자리를 차지하지 않게 뺀다 */
const isBlank = (l: LineDraft) => l.widthMm === "" && l.heightMm === "" && l.qty === "" && !l.label && !l.holes.length && !l.notches && !l.cutouts;
/** 붙여넣은 치수 한 줄 → 품목. 수량이 없는 줄은 펼쳐 두어 채우게 한다 */
function lineOfRow(r: SizeRow, base: PasteDefaults): LineDraft {
  const x = resolveSpec(r, base);
  const process = x.kind === "HEAT_STRENGTHENED" ? ("HS" as const) : ("TEMPER" as const);
  return { ...emptyLine(), label: r.label, kind: x.kind, plies: x.materialIds.map((materialId) => ({ materialId, process })), interlayer: x.interlayer, widthMm: r.widthMm, heightMm: r.heightMm, qty: r.qty ?? "", edge: x.edge, note: r.memo, open: r.qty === null };
}

/** 포털 품목 카드에서 고른 품목으로 첫 줄을 채운다 (규격·수량은 비워 둠) */
export function lineOfKind(kind: Kind): LineDraft {
  const l = emptyLine();
  return { ...l, kind, plies: plyFor(kind, "CL8") };
}

/** 제작 불가 회신에 함께 온 대안 사양 → 채워진 요청서 (금액·납기는 다시 정하므로 희망 금액과 지난 희망일은 비운다) */
export interface FixSource {
  id: string;
  case_no: string;
  site_name: string;
  ship_to: string;
  requested_date: string | null;
  include_delivery: boolean;
  note: string;
  customerId?: string;
}
type OfferedLine = Omit<LineDraft, "interlayer" | "open"> & { interlayer?: LineDraft["interlayer"] };
export function draftOfFix(src: FixSource, lines: OfferedLine[], today: string): Partial<Draft> {
  return {
    ...(src.customerId ? { customerId: src.customerId } : {}),
    siteName: src.site_name,
    shipTo: src.ship_to,
    requestedDate: src.requested_date && src.requested_date >= today ? src.requested_date : "",
    includeDelivery: src.include_delivery,
    note: src.note,
    sourceRfqId: src.id,
    lines: lines.map((l) => ({ ...emptyLine(), ...l, interlayer: l.interlayer ?? "PVB_076" })),
  };
}

function plyFor(kind: Kind, mat: string, prev?: LineDraft["plies"]): LineDraft["plies"] {
  if (kind === "LAMINATED") return [prev?.[0] ?? { materialId: mat, process: "TEMPER" }, prev?.[1] ?? { materialId: mat, process: "TEMPER" }];
  return [{ materialId: prev?.[0]?.materialId ?? mat, process: kind === "HEAT_STRENGTHENED" ? "HS" : "TEMPER" }];
}

export function toArgs(d: Draft, internal: boolean) {
  return {
    ...(internal ? { customerId: d.customerId || undefined, channel: d.channel } : { channel: "PORTAL" }),
    siteName: d.siteName,
    shipTo: d.shipTo,
    requestedDate: d.requestedDate || undefined,
    targetPrice: d.targetPrice === "" ? undefined : Number(d.targetPrice),
    includeDelivery: d.includeDelivery,
    note: d.note,
    clientKey: d.clientKey,
    fileIds: d.files.map((f) => f.id),
    ...(d.sourceRfqId ? { sourceRfqId: d.sourceRfqId } : {}),
    lines: d.lines.map((l) => ({
      label: l.label,
      kind: l.kind,
      plies: l.plies,
      interlayer: l.kind === "LAMINATED" ? l.interlayer : undefined,
      widthMm: Number(l.widthMm),
      heightMm: Number(l.heightMm),
      qty: Number(l.qty),
      edge: l.edge,
      holes: l.holes.filter((h) => h.diameterMm !== "").map((h) => ({ diameterMm: Number(h.diameterMm), xMm: Number(h.xMm), yMm: Number(h.yMm) })),
      notches: l.notches,
      cutouts: l.cutouts,
      rotationAllowed: l.rotationAllowed,
      note: l.note,
    })),
  };
}

/** line: 고쳐야 할 품목 번호(0부터) — 접혀 있으면 펼치고 그 자리로 옮긴다 */
function localProblems(d: Draft, internal: boolean): { text: string; line?: number }[] {
  const p: { text: string; line?: number }[] = [];
  if (internal && !d.customerId) p.push({ text: "거래처를 선택해주세요." });
  d.lines.forEach((l, i) => {
    const n = `${i + 1}번 품목`;
    if (!(Number(l.widthMm) > 0) || !(Number(l.heightMm) > 0)) p.push({ text: `${n}: 가로·세로(mm)를 입력해주세요.`, line: i });
    if (!(Number(l.qty) > 0)) p.push({ text: `${n}: 수량을 입력해주세요.`, line: i });
    l.holes.forEach((h, k) => {
      if (h.diameterMm !== "" && (h.xMm === "" || h.yMm === "")) p.push({ text: `${n}: ${k + 1}번 구멍 위치(X·Y)를 입력해주세요.`, line: i });
    });
  });
  return p;
}

export function RfqForm({ internal, storageKey, onDone, initial }: { internal: boolean; storageKey: string; onDone: (rfqId: string, caseNo: string) => void; initial?: Partial<Draft> }) {
  const opts = useQuery<{ materials: Material[]; customers: { id: string; name: string }[]; limits: { status: string; version: number } | null }>("form.options", {});
  const cmd = useCommand();
  const [d, setD] = useState<Draft>(() => {
    if (typeof window !== "undefined") {
      try {
        const raw = localStorage.getItem(storageKey);
        if (raw) return { ...newDraft(), ...JSON.parse(raw) };
      } catch {
        // 무시
      }
    }
    return { ...newDraft(), ...initial };
  });
  const [problems, setProblems] = useState<string[]>([]);
  const [pasting, setPasting] = useState(false);
  const toast = useToast();
  const [restored] = useState(() => typeof window !== "undefined" && !!localStorage.getItem(storageKey));
  const saveT = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (saveT.current) clearTimeout(saveT.current);
    saveT.current = setTimeout(() => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(d));
      } catch {
        // 저장 공간 부족 등 — 입력은 계속
      }
    }, 400);
  }, [d, storageKey]);

  const mats = useMemo(() => [...(opts.data?.materials ?? [])].sort((a, b) => a.base.localeCompare(b.base) || a.thicknessMm - b.thicknessMm), [opts.data]);
  const setLine = (i: number, patch: Partial<LineDraft>) => setD((x) => ({ ...x, lines: x.lines.map((l, k) => (k === i ? { ...l, ...patch } : l)) }));

  const filled = d.lines.filter((l) => !isBlank(l));
  const totalQty = d.lines.reduce((t, l) => t + (Number(l.qty) || 0), 0);
  const isOpen = (l: LineDraft) => l.open ?? d.lines.length <= 3;
  const allOpen = d.lines.every(isOpen);
  function addRows(rows: SizeRow[], base: PasteDefaults) {
    setD((x) => ({ ...x, lines: [...x.lines.filter((l) => !isBlank(l)), ...rows.map((r) => lineOfRow(r, base))] }));
    setProblems([]);
    toast("ok", `품목 ${rows.length}개를 넣었습니다. 보내기 전에 한 번 확인해주세요.`);
  }

  async function submit() {
    const p = localProblems(d, internal);
    setProblems(p.map((x) => x.text));
    if (p.length) {
      const bad = new Set(p.map((x) => x.line).filter((x) => x !== undefined));
      if (bad.size) setD((x) => ({ ...x, lines: x.lines.map((l, i) => (bad.has(i) ? { ...l, open: true } : l)) }));
      return;
    }
    const r = await cmd.run<{ rfqId: string; caseNo: string }>("rfq.submit", toArgs(d, internal));
    if (r) {
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // 무시
      }
      onDone(r.rfqId, r.caseNo);
    }
  }
  function reset() {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // 무시
    }
    // 대안 사양·품목 카드로 시작한 요청서는 그 처음 상태로 되돌린다
    setD({ ...newDraft(), ...initial });
    setProblems([]);
    cmd.setError(null);
  }

  return (
    <div className="space-y-4">
      {restored && <Notice tone="info" title="이 기기에 보관된 작성 중 내용을 불러왔습니다">새로 쓰려면 아래 &lsquo;새로 작성&rsquo;을 누르세요.</Notice>}
      <Card className="p-5">
        <h2 className="mb-3 text-[1rem] font-bold">기본 정보</h2>
        <div className="grid gap-3 @2xl/main:grid-cols-2">
          {internal && (
            <>
              <Field label="거래처" required htmlFor="rf-cus">
                <Select id="rf-cus" value={d.customerId} onChange={(e) => setD({ ...d, customerId: e.target.value })} data-testid="rfq-customer">
                  <option value="">선택</option>
                  {(opts.data?.customers ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="접수 경로" htmlFor="rf-ch">
                <Select id="rf-ch" value={d.channel} onChange={(e) => setD({ ...d, channel: e.target.value })}>
                  {[["PHONE", "전화"], ["EMAIL", "이메일"], ["KAKAO", "카카오톡"], ["FAX", "팩스"], ["VISIT", "방문"]].map(([v, t]) => (
                    <option key={v} value={v}>
                      {t}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          <Field label="현장명" htmlFor="rf-site">
            <Input id="rf-site" value={d.siteName} onChange={(e) => setD({ ...d, siteName: e.target.value })} placeholder="예: 청주 ○○아파트 창호" />
          </Field>
          <Field label="납품지" htmlFor="rf-to">
            <Input id="rf-to" value={d.shipTo} onChange={(e) => setD({ ...d, shipTo: e.target.value })} placeholder="주소 또는 현장 위치" />
          </Field>
          <Field label="희망 출하일" hint="비워두면 가장 빠른 날짜로 계산합니다" htmlFor="rf-date">
            <Input id="rf-date" type="date" value={d.requestedDate} onChange={(e) => setD({ ...d, requestedDate: e.target.value })} />
          </Field>
          <Field label="희망 금액 (공급가, 선택)" hint="원하시는 금액이 있으면 적어주세요" htmlFor="rf-target">
            <Input id="rf-target" type="number" inputMode="numeric" min={0} value={d.targetPrice} onChange={(e) => setD({ ...d, targetPrice: e.target.value === "" ? "" : Number(e.target.value) })} />
          </Field>
        </div>
        <div className="mt-3">
          <Toggle checked={d.includeDelivery} onChange={(v) => setD({ ...d, includeDelivery: v })} label="배송 포함 견적" id="rf-del" />
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[1rem] font-bold">
          품목 <span className="num">{d.lines.length}</span>개
          {totalQty > 0 && <span className="num ml-2 text-[0.82rem] font-semibold text-ink-3">총 {totalQty.toLocaleString()}장</span>}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {d.lines.length > 3 && (
            <Button variant="ghost" size="sm" onClick={() => setD({ ...d, lines: d.lines.map((l) => ({ ...l, open: !allOpen })) })} data-testid="rfq-toggle-all">
              {allOpen ? "모두 접기" : "모두 펼치기"}
            </Button>
          )}
          <PasteButton onClick={() => setPasting(true)} />
        </div>
      </div>
      <SizeListPaste open={pasting} onClose={() => setPasting(false)} materials={mats} room={MAX_LINES - filled.length} onAdd={addRows} />
      {d.lines.map((l, i) => (
        <LineCard key={i} i={i} l={l} mats={mats} count={d.lines.length} open={isOpen(l)} onChange={(p) => setLine(i, p)} onRemove={() => setD({ ...d, lines: d.lines.filter((_, k) => k !== i) })} onCopy={() => setD({ ...d, lines: [...d.lines.slice(0, i + 1), { ...structuredClone(l), label: l.label ? `${l.label} (복사)` : "", open: true }, ...d.lines.slice(i + 1)] })} />
      ))}
      <Button variant="secondary" icon={<Plus size={17} />} onClick={() => setD({ ...d, lines: [...d.lines, { ...emptyLine(d.lines[d.lines.length - 1]?.plies[0]?.materialId), open: true }] })} disabled={d.lines.length >= MAX_LINES} data-testid="rfq-add-line">
        품목 추가
      </Button>

      <Card className="p-5">
        <h2 className="mb-3 text-[1rem] font-bold">도면·메모</h2>
        <Attachments clientKey={d.clientKey} customerId={internal ? d.customerId : undefined} files={d.files} onChange={(files) => setD((x) => ({ ...x, files }))} />
        <div className="mt-3">
          <Field label="요청 메모" htmlFor="rf-note">
            <Textarea id="rf-note" value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} placeholder="납품 조건·포장·연락 방법 등" maxLength={2000} />
          </Field>
        </div>
      </Card>

      {problems.length > 0 && (
        <Notice tone="bad" title="확인이 필요한 항목">
          <ul className="mt-1 list-disc pl-5">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Notice>
      )}
      <ErrorBox error={cmd.error} />
      <div className="safe-b sticky bottom-14 z-20 -mx-3 flex items-center justify-between gap-2 border-t border-line bg-surface/95 px-3 py-3 backdrop-blur lg:bottom-0 lg:mx-0 lg:rounded-2xl lg:border">
        <Button variant="ghost" onClick={reset}>
          새로 작성
        </Button>
        <div className="flex items-center gap-2">
          <span className="hidden text-[0.78rem] text-ink-3 sm:inline">
            품목 {d.lines.length}개 · 총 {totalQty.toLocaleString()}장
          </span>
          <Button size="lg" busy={cmd.busy} onClick={submit} data-testid="rfq-submit">
            견적 요청 보내기
          </Button>
        </div>
      </div>
    </div>
  );
}

function LineCard({ i, l, mats, count, open, onChange, onRemove, onCopy }: { i: number; l: LineDraft; mats: Material[]; count: number; open: boolean; onChange: (p: Partial<LineDraft>) => void; onRemove: () => void; onCopy: () => void }) {
  const area = Number(l.widthMm) > 0 && Number(l.heightMm) > 0 ? (Number(l.widthMm) * Number(l.heightMm)) / 1e6 : 0;
  return (
    <Card className={open ? "p-5" : "px-5 py-2.5"} data-testid={`rfq-line-${i}`}>
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={() => onChange({ open: !open })} aria-expanded={open} aria-label={`품목 ${i + 1} ${open ? "접기" : "펼치기"}`} className="hov press -mx-2 flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-xl px-2 text-left hover:bg-surface-2" data-testid={`rfq-line-toggle-${i}`}>
          <ChevronDown size={17} className={cx("shrink-0 text-ink-3 transition-transform", open && "rotate-180")} aria-hidden />
          <span className="min-w-0">
            <span className="block text-[1rem] font-bold">
              품목 {i + 1}
              {l.label && !open && <span className="ml-2 font-semibold text-ink-2">{l.label}</span>}
              {open && area > 0 && Number(l.qty) > 0 && (
                <span className="ml-2 text-[0.78rem] font-semibold text-ink-3">
                  {area.toFixed(2)}㎡ × {l.qty}장 = {(area * Number(l.qty)).toFixed(1)}㎡
                </span>
              )}
            </span>
            {!open && (
              <span className="block text-[0.82rem] text-ink-3" data-testid={`rfq-line-summary-${i}`}>
                {area > 0 ? (
                  <b className="num whitespace-nowrap text-ink">
                    {Number(l.widthMm).toLocaleString()} × {Number(l.heightMm).toLocaleString()}
                  </b>
                ) : (
                  <b className="text-warn">치수 필요</b>
                )}
                {" · "}
                {Number(l.qty) > 0 ? <b className="num text-ink">{Number(l.qty).toLocaleString()}장</b> : <b className="text-warn">수량 필요</b>}
                {` · ${PRODUCT_LABEL[l.kind]} · ${[...new Set(l.plies.map((p) => mats.find((m) => m.id === p.materialId)?.name ?? p.materialId))].join(" + ")} · ${EDGE_LABEL[l.edge]}`}
                {l.holes.length > 0 && ` · 타공 ${l.holes.length}`}
                {l.notches + l.cutouts > 0 && ` · 따내기 ${l.notches + l.cutouts}`}
                {l.note && ` · 메모: ${l.note}`}
              </span>
            )}
          </span>
        </button>
        <div className="flex shrink-0 gap-1">
          <button type="button" onClick={onCopy} className="hov press inline-flex h-11 w-11 items-center justify-center rounded-lg text-ink-3 hover:bg-[#eef0f3]" aria-label={`품목 ${i + 1} 복사`}>
            <Copy size={17} />
          </button>
          {count > 1 && (
            <button type="button" onClick={onRemove} className="hov press inline-flex h-11 w-11 items-center justify-center rounded-lg text-ink-3 hover:bg-bad-soft hover:text-bad" aria-label={`품목 ${i + 1} 삭제`}>
              <Trash2 size={17} />
            </button>
          )}
        </div>
      </div>
      {open && (
      <>
      <div className="mt-3 grid gap-3 @xl/main:grid-cols-2 @3xl/main:grid-cols-4">
        <Field label="제품" htmlFor={`k-${i}`}>
          <Select id={`k-${i}`} value={l.kind} onChange={(e) => onChange({ kind: e.target.value as Kind, plies: plyFor(e.target.value as Kind, l.plies[0]?.materialId ?? "CL8", l.plies) })}>
            {Object.entries(PRODUCT_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        {l.plies.map((p, pi) => (
          <Field key={pi} label={l.kind === "LAMINATED" ? `${pi + 1}번 판 유리` : "유리 (재질·두께)"} htmlFor={`m-${i}-${pi}`}>
            <Select id={`m-${i}-${pi}`} value={p.materialId} onChange={(e) => onChange({ plies: l.plies.map((x, k) => (k === pi ? { ...x, materialId: e.target.value } : x)) })} data-testid={`rfq-material-${i}`}>
              {mats.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Select>
          </Field>
        ))}
        {l.kind === "LAMINATED" && (
          <>
            <Field label="판 열처리" htmlFor={`pr-${i}`}>
              <Select id={`pr-${i}`} value={l.plies[0].process} onChange={(e) => onChange({ plies: l.plies.map((x) => ({ ...x, process: e.target.value as "TEMPER" | "HS" | "ANNEALED" })) })}>
                {Object.entries(PROCESS_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="중간막" htmlFor={`il-${i}`}>
              <Select id={`il-${i}`} value={l.interlayer} onChange={(e) => onChange({ interlayer: e.target.value as LineDraft["interlayer"] })}>
                {Object.entries(INTERLAYER_LABEL).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </Select>
            </Field>
          </>
        )}
        <Field label="가로 (mm)" required htmlFor={`w-${i}`}>
          <Input id={`w-${i}`} type="number" inputMode="numeric" min={1} value={l.widthMm} onChange={(e) => onChange({ widthMm: e.target.value === "" ? "" : Number(e.target.value) })} data-testid={`rfq-w-${i}`} />
        </Field>
        <Field label="세로 (mm)" required htmlFor={`h-${i}`}>
          <Input id={`h-${i}`} type="number" inputMode="numeric" min={1} value={l.heightMm} onChange={(e) => onChange({ heightMm: e.target.value === "" ? "" : Number(e.target.value) })} data-testid={`rfq-h-${i}`} />
        </Field>
        <Field label="수량 (장)" required htmlFor={`q-${i}`}>
          <Input id={`q-${i}`} type="number" inputMode="numeric" min={1} value={l.qty} onChange={(e) => onChange({ qty: e.target.value === "" ? "" : Number(e.target.value) })} data-testid={`rfq-q-${i}`} />
        </Field>
        <Field label="가장자리 가공" htmlFor={`e-${i}`}>
          <Select id={`e-${i}`} value={l.edge} onChange={(e) => onChange({ edge: e.target.value as LineDraft["edge"] })}>
            {Object.entries(EDGE_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="품목 이름 (선택)" htmlFor={`lb-${i}`}>
          <Input id={`lb-${i}`} value={l.label} onChange={(e) => onChange({ label: e.target.value })} placeholder="예: 거실 창" maxLength={80} />
        </Field>
        <Field label="따내기(노치) · 도려내기" htmlFor={`n-${i}`}>
          <div className="flex gap-2">
            <Input id={`n-${i}`} type="number" min={0} max={20} value={l.notches} onChange={(e) => onChange({ notches: Math.max(0, Number(e.target.value) || 0) })} aria-label="노치 수" />
            <Input type="number" min={0} max={20} value={l.cutouts} onChange={(e) => onChange({ cutouts: Math.max(0, Number(e.target.value) || 0) })} aria-label="도려내기 수" />
          </div>
        </Field>
      </div>
      <div className="mt-3 rounded-xl bg-surface-2 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[0.82rem] font-semibold text-ink-2">타공 (구멍) {l.holes.length}개</p>
          <Button size="sm" variant="secondary" icon={<Plus size={15} />} onClick={() => onChange({ holes: [...l.holes, { diameterMm: "", xMm: "", yMm: "" }] })} disabled={l.holes.length >= 30}>
            구멍 추가
          </Button>
        </div>
        {l.holes.length > 0 && <p className="mt-1 text-[0.72rem] text-ink-3">위치는 유리 왼쪽 위 모서리에서 구멍 중심까지 거리(mm)입니다.</p>}
        {l.holes.map((h, hi) => (
          <div key={hi} className="mt-2 grid grid-cols-[1fr_1fr_1fr_auto] items-end gap-2">
            {(["diameterMm", "xMm", "yMm"] as const).map((k) => (
              <Field key={k} label={k === "diameterMm" ? "지름" : k === "xMm" ? "가로 위치 X" : "세로 위치 Y"} htmlFor={`hole-${i}-${hi}-${k}`}>
                <Input id={`hole-${i}-${hi}-${k}`} type="number" inputMode="numeric" value={h[k]} onChange={(e) => onChange({ holes: l.holes.map((x, z) => (z === hi ? { ...x, [k]: e.target.value === "" ? "" : Number(e.target.value) } : x)) })} />
              </Field>
            ))}
            <button type="button" onClick={() => onChange({ holes: l.holes.filter((_, z) => z !== hi) })} className="hov press mb-1 rounded-lg p-2 text-ink-3 hover:bg-bad-soft hover:text-bad" aria-label={`${hi + 1}번 구멍 삭제`}>
              <X size={17} />
            </button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <Toggle checked={l.rotationAllowed} onChange={(v) => onChange({ rotationAllowed: v })} label="90° 회전 배치 허용 (무늬·결 방향 없음)" id={`rot-${i}`} />
      </div>
      <div className="mt-3">
        <Field label="이 품목 메모 (선택)" htmlFor={`ln-${i}`} hint="견적 계산에는 쓰지 않고 담당자와 작업지시서에 그대로 전달합니다.">
          <Input id={`ln-${i}`} value={l.note} onChange={(e) => onChange({ note: e.target.value })} placeholder="예: 구멍 2개, 도면 참고" maxLength={300} data-testid={`rfq-note-${i}`} />
        </Field>
      </div>
      </>
      )}
    </Card>
  );
}

function Attachments({ clientKey, customerId, files, onChange }: { clientKey: string; customerId?: string; files: Draft["files"]; onChange: (f: Draft["files"]) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const input = useRef<HTMLInputElement>(null);
  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setErr(null);
    setBusy(true);
    const out = [...files];
    try {
      for (const f of Array.from(list).slice(0, 10 - files.length)) {
        const fd = new FormData();
        fd.append("file", f);
        fd.append("ownerType", "RFQ");
        fd.append("ownerId", clientKey);
        if (customerId) fd.append("customerId", customerId);
        const r = await call<{ file: { id: string; name: string; size: number } }>("/api/files", { method: "POST", body: fd });
        out.push(r.file);
      }
    } catch (e) {
      setErr(e as ApiError);
    } finally {
      onChange(out);
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" icon={<Paperclip size={15} />} busy={busy} onClick={() => input.current?.click()} disabled={files.length >= 10}>
          도면·사진 첨부
        </Button>
        <span className="text-[0.74rem] text-ink-3">PDF·이미지·DWG·DXF·ZIP · 파일당 10MB · 최대 10개</span>
        <input ref={input} type="file" multiple className="hidden" accept=".pdf,.png,.jpg,.jpeg,.webp,.dwg,.dxf,.zip" onChange={(e) => void upload(e.target.files)} aria-label="첨부 파일 선택" />
      </div>
      {files.length > 0 && (
        <ul className="mt-2 space-y-1">
          {files.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-1.5 text-[0.82rem]">
              <span className="truncate">{f.name}</span>
              <span className="flex items-center gap-2">
                <span className="num text-ink-3">{(f.size / 1024).toFixed(0)}KB</span>
                <button type="button" onClick={() => onChange(files.filter((x) => x.id !== f.id))} className={cx("hov press rounded p-1 text-ink-3 hover:text-bad")} aria-label={`${f.name} 첨부 취소`}>
                  <X size={15} />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-2">
        <ErrorBox error={err} />
      </div>
    </div>
  );
}
