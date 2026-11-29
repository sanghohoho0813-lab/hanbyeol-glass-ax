/**
 * 다단계 생산 일정 (유한 용량 · 일 단위 버킷)
 * 공정 순서: 재단 → 가공(구멍·따내기) → 연마 → 강화로 → 접합 → 검사·포장 → 출하(다음 근무일)
 * - 공정별 하루 가용 시간(초)을 근무일마다 채워 나간다 (먼저 배정된 주문이 먼저 용량을 쓴다).
 * - 우선순위: priority(작을수록 먼저, 긴급=0) → 납기 → 입고 가능일 → id.
 * - 다음 공정 시작 = 앞 공정 종료일 + handoffDays[공정] 근무일 (재단→가공→연마는 같은 날 이어서, 강화·접합은 다음 날 등 설정값).
 * 한계: 공정 내 순서·준비교체 시간·작업자 배치는 모델링하지 않는다. 일 단위 근사다.
 */
import { addWorkdays, nextWorkday, workdaysBetween } from "./calendar";
import { cycleSec, type FurnacePlan } from "./furnace";
import type { FactoryConfig, StageId } from "./config";
import { areaM2, round, type LineSpec, type Material } from "./types";

export const STAGES: StageId[] = ["CUT", "DRILL", "EDGE", "TEMPER", "LAMINATE", "INSPECT"];
export const STAGE_LABEL: Record<StageId, string> = { CUT: "재단", DRILL: "구멍·따내기", EDGE: "연마", TEMPER: "강화로", LAMINATE: "접합", INSPECT: "검사·포장" };

export interface StageWork {
  stage: StageId;
  sec: number;
}

export interface WorkItem {
  id: string;
  caseNo: string;
  label: string;
  /** 약속(요청) 출하일 */
  due?: string;
  priority: number;
  /** 시작 가능일 (원판 입고 등) */
  release: string;
  stages: StageWork[];
}

export interface StageSlot {
  stage: StageId;
  start: string;
  end: string;
  sec: number;
}

export interface ItemSchedule {
  id: string;
  caseNo: string;
  label: string;
  due?: string;
  slots: StageSlot[];
  completion: string;
  shipDate: string;
  /** 약속일 대비 늦은 근무일 (+ 늦음, 0 이하 정시) */
  lateDays: number;
  onTime: boolean;
}

export interface ScheduleResult {
  items: ItemSchedule[];
  /** 공정별 날짜별 사용/용량 (초) */
  load: Record<string, Record<string, { used: number; cap: number }>>;
  overloaded: boolean;
  horizonEnd: string;
}

export function stageCapacitySec(stage: StageId, cfg: FactoryConfig): number {
  const c = cfg.capacity;
  switch (stage) {
    case "CUT":
      return c.CUT.hoursPerDay * 3600;
    case "DRILL":
      return c.DRILL.hoursPerDay * 3600;
    case "EDGE":
      return c.EDGE.hoursPerDay * 3600;
    case "TEMPER":
      return cfg.furnace.hoursPerDay * 3600 * cfg.furnace.availability;
    case "LAMINATE":
      return cfg.laminating.cyclesPerDay * cfg.laminating.autoclaveCycleHours * 3600;
    case "INSPECT":
      return c.INSPECT.hoursPerDay * 3600;
  }
}

/**
 * 주문 줄 → 공정별 작업량(초).
 * 강화로는 계획 적재율 기준 분수 적재 횟수 × 사이클 (다른 주문과 함께 적재된다는 일상 가정),
 * 실제 적재안(FurnacePlan)이 주어지면 그 가동 횟수를 쓴다.
 */
export function stageWork(lines: LineSpec[], cfg: FactoryConfig, materials: Map<string, Material>, furnace?: FurnacePlan): StageWork[] {
  const c = cfg.capacity;
  let cutM2 = 0;
  let ops = 0;
  let edgeM = 0;
  let temperSec = 0;
  let lamM2 = 0;
  let finalM2 = 0;
  const bedM2 = areaM2(cfg.furnace.bedLengthMm, cfg.furnace.bedWidthMm);
  for (const l of lines) {
    const a = areaM2(l.widthMm, l.heightMm);
    const per = (2 * (l.widthMm + l.heightMm)) / 1000;
    finalM2 += a * l.qty;
    if (l.kind === "LAMINATED") lamM2 += a * l.qty;
    for (const ply of l.plies) {
      cutM2 += a * l.qty;
      edgeM += per * l.qty;
      ops += (l.holes.length + l.notches + l.cutouts) * l.qty;
      if (!furnace && ply.process !== "ANNEALED") {
        const t = materials.get(ply.materialId)?.thicknessMm ?? 6;
        temperSec += ((a * l.qty) / (bedM2 * cfg.furnace.planningUtilization)) * cycleSec(ply.process, t, cfg);
      }
    }
  }
  if (furnace) temperSec = furnace.totalSec;
  const out: StageWork[] = [
    { stage: "CUT", sec: (cutM2 / c.CUT.m2PerHour) * 3600 },
    { stage: "DRILL", sec: (ops / c.DRILL.opsPerHour) * 3600 },
    { stage: "EDGE", sec: (edgeM / c.EDGE.mPerHour) * 3600 },
    { stage: "TEMPER", sec: temperSec },
    { stage: "LAMINATE", sec: (lamM2 / cfg.laminating.autoclaveAreaM2) * cfg.laminating.autoclaveCycleHours * 3600 },
    { stage: "INSPECT", sec: (finalM2 / c.INSPECT.m2PerHour) * 3600 },
  ];
  return out.filter((s) => s.sec > 0).map((s) => ({ stage: s.stage, sec: Math.ceil(s.sec) }));
}

function order(a: WorkItem, b: WorkItem): number {
  return a.priority - b.priority || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.release.localeCompare(b.release) || a.id.localeCompare(b.id);
}

/** 유한 용량 순방향 일정 */
export function schedule(items: WorkItem[], cfg: FactoryConfig, today: string, opts: { keepOrder?: boolean; horizonDays?: number } = {}): ScheduleResult {
  const horizon = opts.horizonDays ?? 260;
  const used = new Map<string, number>(); // `${stage}|${day}`
  const sorted = opts.keepOrder ? [...items] : [...items].sort(order);
  const out: ItemSchedule[] = [];
  let overloaded = false;
  const start0 = nextWorkday(today, cfg);
  const horizonEnd = addWorkdays(start0, horizon, cfg);
  for (const it of sorted) {
    const slots: StageSlot[] = [];
    let earliest = nextWorkday(it.release > start0 ? it.release : start0, cfg);
    let prevEnd: string | null = null;
    for (const w of it.stages) {
      if (prevEnd) earliest = addWorkdays(prevEnd, cfg.handoffDays[w.stage] ?? 1, cfg);
      const cap = stageCapacitySec(w.stage, cfg);
      let remaining = w.sec;
      let day = earliest;
      let first: string | null = null;
      let last = day;
      let guard = 0;
      while (remaining > 0.5) {
        if (guard++ > horizon) {
          overloaded = true;
          break;
        }
        const key = `${w.stage}|${day}`;
        const u = used.get(key) ?? 0;
        const take = Math.min(cap - u, remaining);
        if (take > 0.5) {
          used.set(key, u + take);
          remaining -= take;
          if (!first) first = day;
          last = day;
        }
        if (remaining > 0.5) day = nextWorkday(addWorkdays(day, 1, cfg), cfg);
      }
      const s = first ?? earliest;
      slots.push({ stage: w.stage, start: s, end: last, sec: w.sec });
      prevEnd = last;
    }
    const completion = slots.length ? slots[slots.length - 1].end : earliest;
    const shipDate = addWorkdays(completion, cfg.shipLagDays, cfg);
    const lateDays = it.due ? workdaysBetween(it.due, shipDate, cfg) : 0;
    out.push({ id: it.id, caseNo: it.caseNo, label: it.label, due: it.due, slots, completion, shipDate, lateDays, onTime: !it.due || lateDays <= 0 });
  }
  const load: ScheduleResult["load"] = {};
  for (const [key, u] of used) {
    const [stage, day] = key.split("|");
    load[stage] ??= {};
    load[stage][day] = { used: Math.round(u), cap: Math.round(stageCapacitySec(stage as StageId, cfg)) };
  }
  return { items: out, load, overloaded, horizonEnd };
}

export interface RushImpact {
  id: string;
  caseNo: string;
  label: string;
  due?: string;
  before: string;
  after: string;
  slipDays: number;
  becameLate: boolean;
}

/** 긴급 주문 끼워넣기 / 재배치 전후 비교: 기존 주문별 출하일 변화 */
export function compareSchedules(before: ScheduleResult, after: ScheduleResult, cfg: FactoryConfig): RushImpact[] {
  const b = new Map(before.items.map((i) => [i.id, i]));
  const out: RushImpact[] = [];
  for (const a of after.items) {
    const x = b.get(a.id);
    if (!x) continue;
    const slip = workdaysBetween(x.shipDate, a.shipDate, cfg);
    if (slip !== 0) out.push({ id: a.id, caseNo: a.caseNo, label: a.label, due: a.due, before: x.shipDate, after: a.shipDate, slipDays: slip, becameLate: x.onTime && !a.onTime });
  }
  return out.sort((p, q) => q.slipDays - p.slipDays);
}

export function utilizationByDay(res: ScheduleResult, stage: StageId): { day: string; pct: number }[] {
  const m = res.load[stage] ?? {};
  return Object.keys(m)
    .sort()
    .map((d) => ({ day: d, pct: round(m[d].used / m[d].cap, 3) }));
}
