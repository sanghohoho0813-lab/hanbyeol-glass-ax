"use client";
/**
 * 작업지시서 — 현장에 붙이는 종이 (재단도 + 조각표 + 공정·강화로 적재 + 완료 기록 칸)
 * 원가·판매가는 서버가 보내지 않는다. 제조조건이 가설이면 종이에도 그렇게 적는다.
 */
import { useMemo } from "react";
import { useQuery } from "@/lib/client/data";
import { EDGE_LABEL, PROCESS_LABEL } from "@/lib/client/labels";
import { num, ymd } from "@/lib/client/format";
import { Q } from "@/components/common";
import { FurnaceBed, SheetSvg, useRefColors, type VizStock } from "@/components/viz/NestingView";
import { DocPaper, DocQr, type Stamp } from "./DocPaper";

interface Item {
  order_line_id: string;
  /** 완제품 장수 */
  units: number;
  /** 실제로 자를 조각 수 (접합은 한 장에 여러 판) */
  cutPieces: number;
  line_no: number;
  description: string;
  order_id: string;
  case_no: string;
  site_name: string;
  customer_name: string;
  promised_date: string | null;
  widthMm: number;
  heightMm: number;
  kind: string;
  edge: string;
  holes: number;
  notches: number;
  cutouts: number;
  processes: string[];
}
interface WD {
  plan: { id: string; plan_no: string; material_id: string; status: string; layout: VizStock[]; metrics: { pieces: number; newSheets: number; remnantsUsed: number; shortageSheets: number; sheetsBySku: Record<string, number> }; planned_date: string | null; data_class: string; released_at: string | null };
  items: Item[];
  loads: { load_no: string; process: string; thickness_mm: number; coated: boolean; status: string; planned_date: string | null; layout: { ref: string; x: number; y: number; w: number; h: number }[]; cycle_sec: number }[];
  remnants: Record<string, string>;
  conditions: { version: number; status: string; kerfMm: number; trimMm: number; allowanceMm: Record<string, number>; bedWidthMm: number; bedLengthMm: number };
  supplierName: string;
  stamp: Stamp | null;
}

const dot = (v: string | null | undefined) => (v ? ymd(v).replace(/-/g, ".") : "—");
/** 조각 기호 A, B, … Z, AA — 배치도와 표를 눈으로 맞추는 용도 */
export function markOf(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** 같은 배치(크기·조각이 똑같은 원판)는 한 그림으로 묶고 장수를 적는다 — 종이가 불필요하게 길어지지 않게 */
export function groupSheets(layout: VizStock[]): { s: VizStock; nos: number[] }[] {
  const out: { key: string; s: VizStock; nos: number[] }[] = [];
  layout.forEach((s, i) => {
    const key = s.kind === "REMNANT" ? `R:${s.stockId}` : JSON.stringify([s.w, s.h, s.placements.map((p) => [p.ref, p.x, p.y, p.w, p.h])]);
    const g = out.find((x) => x.key === key);
    if (g) g.nos.push(i + 1);
    else out.push({ key, s, nos: [i + 1] });
  });
  return out;
}

/** 배치가 똑같은 강화로 적재도 한 그림으로 — 적재 번호마다 완료 칸을 따로 둔다 */
export function groupLoads<L extends { process: string; thickness_mm: number; coated: boolean; layout: { ref: string; x: number; y: number; w: number; h: number }[] }>(loads: L[]): L[][] {
  const out = new Map<string, L[]>();
  for (const l of loads) {
    const key = JSON.stringify([l.process, l.thickness_mm, l.coated, l.layout.map((p) => [p.ref, p.x, p.y, p.w, p.h])]);
    out.set(key, [...(out.get(key) ?? []), l]);
  }
  return [...out.values()];
}

export function WorksheetDocView({ planId }: { planId: string }) {
  const q = useQuery<WD>("doc.worksheet", { planId });
  return (
    <Q q={q} rows={10}>
      {(d) => <Sheet d={d} />}
    </Q>
  );
}

function Sheet({ d }: { d: WD }) {
  const p = d.plan;
  const marks = useMemo(() => new Map(d.items.map((it, i) => [it.order_line_id, markOf(i)])), [d.items]);
  const colors = useRefColors(p.layout);
  const groups = useMemo(() => groupSheets(p.layout), [p.layout]);
  const minPromise = d.items.map((i) => i.promised_date).filter(Boolean).sort()[0] ?? null;
  return (
    <DocPaper title={`작업지시서 ${p.plan_no}`} fileName={`작업지시서_${p.plan_no}_${p.material_id}`} dataClass={p.data_class} stamp={d.stamp} testid="doc-worksheet">
      <div className="mb-3 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight">작업지시서 · 재단</h1>
          <p className="mt-0.5 text-[13px] text-[#555d66]">
            {d.supplierName} · 지시 {dot(p.released_at)} · 가장 빠른 약속 출하일 <b className="text-[#16191d]">{dot(minPromise)}</b>
          </p>
        </div>
        <DocQr path={`/ax/production/plans/${p.id}`} label="재단 완료 기록" size={78} />
      </div>
      <table className="mb-3 text-[13px]">
        <tbody>
          <tr>
            <th style={{ width: 70 }}>계획번호</th>
            <td className="num text-[15px] font-bold">{p.plan_no}</td>
            <th style={{ width: 56 }}>재질</th>
            <td className="text-[15px] font-bold">{p.material_id}</td>
            <th style={{ width: 70 }}>원판</th>
            <td className="num">
              새 원판 <b>{p.metrics.newSheets}</b>장{p.metrics.remnantsUsed > 0 && <> · 잔재 <b>{p.metrics.remnantsUsed}</b>장</>}
            </td>
            <th style={{ width: 56 }}>조각</th>
            <td className="num font-bold">{p.metrics.pieces}</td>
          </tr>
        </tbody>
      </table>
      {p.metrics.shortageSheets > 0 && <p className="mb-2 border border-[#c9443a] px-3 py-1.5 text-[13px] font-bold text-[#a8322a]">원판 {p.metrics.shortageSheets}장 부족 — 입고 후 시작하세요</p>}
      <h2 className="mb-1.5 text-[15px] font-bold">1. 자를 조각</h2>
      <table className="mb-4 text-[12px]" data-testid="doc-lines">
        <thead>
          <tr>
            <th style={{ width: 34 }}>기호</th>
            <th>사건 · 거래처 · 품목</th>
            <th style={{ width: 88 }}>완성 (mm)</th>
            <th style={{ width: 88 }}>재단 (mm)</th>
            <th style={{ width: 52 }}>조각</th>
            <th style={{ width: 128 }}>다음 공정</th>
            <th style={{ width: 70 }}>약속일</th>
          </tr>
        </thead>
        <tbody>
          {d.items.map((it) => {
            const al = d.conditions.allowanceMm[it.edge] ?? 0;
            const work = [EDGE_LABEL[it.edge as keyof typeof EDGE_LABEL], it.holes > 0 && `타공 ${it.holes}`, it.notches > 0 && `따내기 ${it.notches}`, it.cutouts > 0 && `도려내기 ${it.cutouts}`, it.processes.filter((x) => x !== "ANNEALED").map((x) => PROCESS_LABEL[x as keyof typeof PROCESS_LABEL]).join("·"), it.kind === "LAMINATED" && "접합"].filter(Boolean);
            return (
              <tr key={it.order_line_id}>
                <td className="text-center">
                  <span className="inline-block min-w-[22px] rounded px-1 text-[13px] font-extrabold text-white" style={{ background: colors.get(it.order_line_id) ?? "#6b7a8f" }}>
                    {marks.get(it.order_line_id)}
                  </span>
                </td>
                <td className="wrap-any">
                  <b className="num">{it.case_no}</b> {it.customer_name}
                  {it.site_name && ` · ${it.site_name}`}
                  <span className="block text-[11px] text-[#555d66]">
                    {it.line_no}. {it.description}
                  </span>
                </td>
                <td className="num text-center">
                  {num(it.widthMm)}×{num(it.heightMm)}
                </td>
                <td className="num text-center font-bold">
                  {num(it.widthMm + al)}×{num(it.heightMm + al)}
                </td>
                <td className="num text-center">
                  <b className="text-[14px]">{it.cutPieces}</b>
                  {it.cutPieces !== it.units && (
                    <span className="block text-[10px] text-[#555d66]">
                      {it.units}장×{it.cutPieces / it.units}판
                    </span>
                  )}
                </td>
                <td className="text-[11px]">{work.join(" → ")}</td>
                <td className="num text-center">{dot(it.promised_date).slice(5)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <h2 className="mb-1.5 text-[15px] font-bold">
        2. 재단도 <span className="text-[12px] font-normal text-[#555d66]">칼날 {d.conditions.kerfMm}mm · 가장자리 다듬기 {d.conditions.trimMm}mm 반영 · 빗금 = 다시 쓸 잔재 · 회색 = 폐기</span>
      </h2>
      <div className="mb-4 grid grid-cols-2 gap-x-4 gap-y-3" data-testid="doc-sheets">
        {groups.map(({ s, nos }) => (
          <div key={nos[0]} className="keep border border-[#c4cad1] p-2">
            <p className="mb-1 flex items-center justify-between text-[12px]">
              <b>
                {s.kind === "REMNANT" ? "잔재" : "원판"} {num(s.w)}×{num(s.h)}
                {s.kind === "REMNANT" && <span className="ml-1 font-normal text-[#555d66]">{d.remnants[s.stockId] ? `위치 ${d.remnants[s.stockId]}` : `번호 ${s.stockId.slice(-6)}`}</span>}
              </b>
              <span className="num text-[14px] font-extrabold">× {nos.length}장</span>
            </p>
            <SheetSvg s={s} colors={colors} width={326} marks={marks} plain />
            <p className="mt-1 text-[11px] text-[#555d66]">
              {pieceSummary(s, marks)}
              {(s.reusable?.length ?? 0) > 0 && <> · 남길 잔재 {s.reusable!.map((r) => `${Math.floor(r.w)}×${Math.floor(r.h)}`).join(", ")}</>}
            </p>
          </div>
        ))}
      </div>
      {d.loads.length > 0 && (
        <>
          <h2 className="mb-1.5 text-[15px] font-bold">3. 강화로 적재 {d.loads.length}회</h2>
          <div className="mb-4 grid grid-cols-2 gap-x-4 gap-y-3">
            {groupLoads(d.loads).map((g) => {
              const l = g[0];
              return (
                <div key={l.load_no} className="keep border border-[#c4cad1] p-2">
                  <p className="mb-1 flex items-center justify-between text-[12px]">
                    <b>
                      {l.process === "HS" ? "배강도" : "강화"} {l.thickness_mm}mm{l.coated && " 코팅"} <span className="font-normal text-[#555d66]">1회 {l.layout.length}조각 · {dot(l.planned_date).slice(5)}</span>
                    </b>
                    <span className="num text-[14px] font-extrabold">× {g.length}회</span>
                  </p>
                  <FurnaceBed placements={l.layout} bedW={d.conditions.bedWidthMm} bedL={d.conditions.bedLengthMm} width={326} colors={colors} marks={marks} plain />
                  <p className="num mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px]">
                    {g.map((x) => (
                      <span key={x.load_no}>
                        {x.status === "DONE" ? "☑" : "□"} {x.load_no}
                      </span>
                    ))}
                  </p>
                </div>
              );
            })}
          </div>
        </>
      )}
      <div className="keep">
        <h2 className="mb-1.5 text-[15px] font-bold">{d.loads.length > 0 ? "4" : "3"}. 작업 기록 (QR로 화면에 옮겨 적어주세요)</h2>
        <table className="text-[12px]">
          <tbody>
            <tr>
              <th style={{ width: 96 }}>실제 쓴 원판</th>
              <td style={{ height: 32 }} />
              <th style={{ width: 96 }}>파손 · 추가 원판</th>
              <td />
            </tr>
            <tr>
              <th>남긴 잔재 (크기)</th>
              <td style={{ height: 32 }} colSpan={3} />
            </tr>
            <tr>
              <th>작업 시간</th>
              <td className="text-right text-[#8a929b]" style={{ height: 32 }}>
                분
              </td>
              <th>작업자 · 날짜</th>
              <td />
            </tr>
          </tbody>
        </table>
        <p className="mt-2 text-[11px] text-[#555d66]">
          제조조건 v{d.conditions.version} {d.conditions.status === "CONFIRMED" ? "(공장 확인)" : "(가설 — 공장 확인 전 값입니다. 자르기 전에 치수·칼날·여유를 현장 기준과 대조하세요)"} · 배치는 규칙 기반 최적화 계산 결과입니다.
        </p>
      </div>
    </DocPaper>
  );
}

function pieceSummary(s: VizStock, marks: Map<string, string>): string {
  const n = new Map<string, number>();
  for (const p of s.placements) n.set(p.ref, (n.get(p.ref) ?? 0) + 1);
  return [...n.entries()].map(([ref, c]) => `${marks.get(ref) ?? "?"} ${c}조각`).join(" · ");
}
