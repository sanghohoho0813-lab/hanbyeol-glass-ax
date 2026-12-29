"use client";
/**
 * 설정 — 회사·업무 규칙 · 제조조건(가설/공장 확인) · 원가 설정 · 원판 규격 · 내 계정
 * 제조조건·원가는 수정할 때마다 새 버전이 만들어지고, 이미 승인된 견적 스냅샷은 바뀌지 않는다.
 */
import { Suspense, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { call } from "@/lib/client/api";
import { useCommand, useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { costConfirmed, costSourceLabel, EDGE_LABEL, INTERLAYER_LABEL, type CostParams, type FactoryConfig } from "@/lib/engine/config";
import { won } from "@/lib/client/format";
import { COMPANY_INFO_FIELDS, type CompanyInfo } from "@/lib/shared/companyInfo";
import { Q, Section } from "@/components/common";
import { CmdForm } from "@/components/forms/CmdForm";
import { useToast } from "@/components/ui/overlay";
import { Badge, Button, ErrorBox, Field, Input, Notice, PageHead, Select, Tabs, Toggle, cx } from "@/components/ui/ui";

interface SD {
  companyInfo: CompanyInfo;
  companyInfoMissing: string[];
  company: { name: string; biz_no: string; settings: { quoteValidityDays?: number; followUpDays?: number; practiceMode?: boolean; mergeWindowDays?: number; axOwner?: string; replyHours?: number; intakeAssigneeId?: string | null }; data_class: string };
  staff: { id: string; name: string; role: string }[];
  config: FactoryConfig & { status: string; version: number };
  cost: CostParams | null;
  mode: string;
}

const LABEL: Record<string, string> = {
  kerfMm: "칼날 두께 (mm)",
  trimMm: "원판 가장자리 다듬기 (mm)",
  remnantTrimMm: "잔재 가장자리 여유 (mm)",
  remnantMinShortMm: "잔재 최소 짧은 변 (mm)",
  remnantMinLongMm: "잔재 최소 긴 변 (mm)",
  remnantMinAreaM2: "잔재 최소 면적 (㎡)",
  maxAspectRatio: "최대 가로세로 비",
  warnAspectRatio: "주의 가로세로 비",
  thinLargeAreaM2: "얇은 대형판 경고 면적 (㎡)",
  thinMaxMm: "얇은 판 기준 두께 (mm)",
  nearLimitRatio: "한계 근접 경고 비율",
  minDiameterFactor: "구멍 지름 ≥ 두께 ×",
  minEdgeFactor: "구멍~모서리 ≥ 두께 ×",
  minSpacingFactor: "구멍 사이 ≥ 두께 ×",
  warnCornerFactor: "꼭짓점 근접 경고 (두께 ×)",
  maxPerPiece: "판당 최대 구멍 수",
  bedWidthMm: "강화로 바닥 폭 (mm)",
  bedLengthMm: "강화로 바닥 길이 (mm)",
  gapMm: "적재 간격 (mm)",
  heatSecPerMm: "가열 시간 (초/두께mm)",
  loadOverheadSec: "1회 적재·배출 시간 (초)",
  hsExtraSec: "배강도 추가 서냉 (초)",
  hoursPerDay: "하루 가동 시간",
  availability: "가동률 (0~1)",
  planningUtilization: "계획 적재율 (0~1)",
  maxLayers: "최대 접합 장수",
  autoclaveCycleHours: "오토클레이브 1회 (시간)",
  autoclaveAreaM2: "오토클레이브 1회 면적 (㎡)",
  cyclesPerDay: "하루 오토클레이브 횟수",
  m2PerHour: "시간당 ㎡",
  opsPerHour: "시간당 작업 수",
  mPerHour: "시간당 m",
  shipLagDays: "검사 후 출하까지 (근무일)",
  purchaseLeadDays: "원판 추가 입고 (근무일)",
  promiseBufferDays: "약속 여유 (근무일)",
  minShortMm: "최소 짧은 변",
  minLongMm: "최소 긴 변",
  maxShortMm: "최대 짧은 변",
  maxLongMm: "최대 긴 변",
};
const GROUP: Record<string, string> = { cutting: "재단", sizeLimits: "크기 한계", "sizeLimits.TEMPER": "강화 크기", "sizeLimits.HS": "배강도 크기", "sizeLimits.ANNEALED": "일반 크기", "sizeLimits.LAMINATED": "접합 크기", holes: "타공", furnace: "강화로", laminating: "접합", "capacity.CUT": "재단 능력", "capacity.DRILL": "타공 능력", "capacity.EDGE": "연마 능력", "capacity.INSPECT": "검사 능력", handoffDays: "공정 간 대기 (근무일)", schedule: "출하 약속", cutAllowanceMm: "연마 여유 (mm)" };
const COST_LABEL: Record<string, string> = {
  cutPerPiece: "재단 (조각당 원)",
  holeEach: "타공 (개당)",
  notchEach: "따내기 (개당)",
  cutoutEach: "도려내기 (개당)",
  furnaceLoadCost: "강화로 1회 가동비",
  hsLoadFactor: "배강도 가동비 배율",
  layupPerM2: "접합 적층 (㎡당)",
  autoclaveCycleCost: "오토클레이브 1회",
  inspectPackPerM2: "검사·포장 (㎡당)",
  packagingPerOrder: "주문당 포장",
  deliveryBase: "운송 기본",
  deliveryPerKg: "운송 (kg당)",
  overheadRate: "간접비율 (%)",
  breakageRate: "파손 예비율 (%)",
  materialContingencyRate: "원판 예비율 (%)",
  remnantCreditRate: "잔재 환입률 (%)",
  targetMarginRate: "목표 마진 (%)",
  floorMarginRate: "최소 마진 (%)",
  priceRounding: "가격 반올림 단위",
  vatRate: "부가세율 (%)",
};
/** 비율은 0.08 이 아니라 8(%)로 보여 주고 받는다 — 저장은 0~1 그대로 */
const isRate = (k: string) => k.endsWith("Rate");
const toPct = (v: number) => Math.round(v * 10_000) / 100;

export default function SettingsPage() {
  return (
    <Suspense>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const sp = useSearchParams();
  const { me } = useSession();
  const isCeo = me?.role === "ceo";
  const [tab, setTab] = useState<"company" | "doc" | "factory" | "cost" | "sku" | "me">((["doc", "factory", "cost", "sku", "me"].includes(sp.get("tab") ?? "") ? sp.get("tab") : "company") as "company");
  const q = useQuery<SD>("settings.get", {});
  return (
    <div>
      <PageHead title="설정" sub="제조조건·원가를 바꾸면 새 버전으로 남고, 승인된 견적은 당시 버전에 고정됩니다. 변경은 대표만 할 수 있습니다." />
      {sp.get("welcome") && <Notice tone="ok" title="최초 설정이 끝났습니다">제조조건과 원가 설정은 아직 &lsquo;가설(데모 설정값)&rsquo;입니다. 공장 기준으로 바꾸고 확인 상태로 저장해야 견적 금액을 실제로 쓸 수 있습니다. 이어서 운영 관리에서 직원 계정을 만드세요.</Notice>}
      <Tabs
        className="my-4"
        value={tab}
        onChange={setTab}
        items={[
          { id: "company", label: "회사·업무" },
          { id: "doc", label: "문서 정보" },
          { id: "factory", label: "제조조건" },
          ...(me?.role !== "production" ? [{ id: "cost" as const, label: "원가 설정" }] : []),
          { id: "sku", label: "원판 규격" },
          { id: "me", label: "내 계정" },
        ]}
      />
      {tab === "me" ? (
        <MyAccount />
      ) : (
        <Q q={q} rows={6}>
          {(d) => (tab === "company" ? <Company d={d} isCeo={isCeo} /> : tab === "doc" ? <DocInfo d={d} isCeo={isCeo} /> : tab === "factory" ? <Factory d={d} isCeo={isCeo} /> : tab === "cost" && d.cost ? <Cost d={d} isCeo={isCeo} /> : tab === "sku" ? <Skus /> : null)}
        </Q>
      )}
    </div>
  );
}

function Company({ d, isCeo }: { d: SD; isCeo: boolean }) {
  const s = d.company.settings;
  const cmd = useCommand();
  const toast = useToast();
  const [f, setF] = useState({ companyName: d.company.name, quoteValidityDays: s.quoteValidityDays ?? 14, followUpDays: s.followUpDays ?? 3, mergeWindowDays: s.mergeWindowDays ?? 5, practiceMode: !!s.practiceMode, axOwner: s.axOwner ?? "", replyHours: s.replyHours ?? 4, intakeAssigneeId: s.intakeAssigneeId ?? "AUTO" });
  async function save() {
    const r = await cmd.run("settings.update", f);
    if (r) toast("ok", "저장했습니다.");
  }
  return (
    <Section title="회사·업무 규칙">
      <div className="grid gap-3 @3xl/main:grid-cols-2">
        <Field label="회사명" htmlFor="s-name">
          <Input id="s-name" value={f.companyName} disabled={!isCeo} onChange={(e) => setF({ ...f, companyName: e.target.value })} />
        </Field>
        <Field label="AX Owner (실증 책임자)" hint="주간 점검·실증 기록 책임자 이름" htmlFor="s-owner">
          <Input id="s-owner" value={f.axOwner} disabled={!isCeo} onChange={(e) => setF({ ...f, axOwner: e.target.value })} />
        </Field>
        <Field label="견적 유효기간 (일)" htmlFor="s-valid">
          <Input id="s-valid" type="number" min={3} max={90} value={f.quoteValidityDays} disabled={!isCeo} onChange={(e) => setF({ ...f, quoteValidityDays: Number(e.target.value) || 14 })} />
        </Field>
        <Field label="회신 확인 기준 (발송 후 일)" hint="이 기간이 지나도 회신 없는 견적을 AX 코치가 알려줍니다" htmlFor="s-follow">
          <Input id="s-follow" type="number" min={1} max={30} value={f.followUpDays} disabled={!isCeo} onChange={(e) => setF({ ...f, followUpDays: Number(e.target.value) || 3 })} />
        </Field>
        <Field label="거래처 요청 회신 기한 (업무시간)" hint="견적 요청·문의가 들어오면 이 시간(근무일 09~18시 기준) 안에 회신하도록 기한을 정합니다 — 데모 설정값" htmlFor="s-reply">
          <Input id="s-reply" type="number" min={1} max={72} value={f.replyHours} disabled={!isCeo} onChange={(e) => setF({ ...f, replyHours: Number(e.target.value) || 4 })} />
        </Field>
        <Field label="접수 담당자" hint="비우면: 거래처 담당자 → 열린 요청이 가장 적은 사무실 직원 → 대표 순으로 자동 배정" htmlFor="s-intake">
          <Select id="s-intake" value={f.intakeAssigneeId} disabled={!isCeo} onChange={(e) => setF({ ...f, intakeAssigneeId: e.target.value })}>
            <option value="AUTO">자동 배정</option>
            {d.staff.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.role === "ceo" ? "대표" : "사무실"})
              </option>
            ))}
          </Select>
        </Field>
        <Field label="통합 생산 납기 창 (근무일)" hint="약속일이 이 범위 안인 계획 전 주문끼리 함께 생산 후보로 봅니다" htmlFor="s-merge">
          <Input id="s-merge" type="number" min={0} max={30} value={f.mergeWindowDays} disabled={!isCeo} onChange={(e) => setF({ ...f, mergeWindowDays: Number(e.target.value) || 0 })} />
        </Field>
      </div>
      <div className="mt-4 rounded-xl border border-line p-3">
        <Toggle checked={f.practiceMode} onChange={(v) => isCeo && setF({ ...f, practiceMode: v })} label="연습 모드" id="s-practice" />
        <p className="mt-1 text-[0.76rem] text-ink-3">도입 초기 연습 기간에 켜면 새 기록이 &lsquo;연습(PRACTICE)&rsquo;으로 분류되어 실증 표본·KPI에서 빠집니다. 실제 운영을 시작할 때 끄세요.</p>
      </div>
      <ErrorBox error={cmd.error} />
      {isCeo ? (
        <div className="mt-4 flex justify-end">
          <Button busy={cmd.busy} onClick={save} data-testid="settings-save">
            저장
          </Button>
        </div>
      ) : (
        <p className="mt-3 text-[0.8rem] text-ink-3">변경은 대표만 할 수 있습니다.</p>
      )}
    </Section>
  );
}

/** 견적서·거래명세서에 찍히는 회사 정보 — 대표가 직접 입력 (비어 있으면 문서에서 빠진다) */
function DocInfo({ d, isCeo }: { d: SD; isCeo: boolean }) {
  const cmd = useCommand();
  const toast = useToast();
  const [f, setF] = useState<Record<string, string>>({ bizNo: d.company.biz_no, ...d.companyInfo });
  async function save() {
    const r = await cmd.run<{ missing: string[] }>("company.info", f);
    if (r) toast(r.missing.length ? "warn" : "ok", r.missing.length ? `저장했습니다. 아직 비어 있음: ${r.missing.join(" · ")}` : "저장했습니다. 견적서·거래명세서에 바로 반영됩니다.");
  }
  return (
    <Section title="문서 정보" sub="견적서·거래명세서의 '공급자' 칸에 그대로 찍힙니다">
      {d.companyInfoMissing.length > 0 && (
        <div className="mb-4">
          <Notice tone="warn" title={`비어 있는 항목: ${d.companyInfoMissing.join(" · ")}`}>
            사업자등록증을 보고 그대로 입력해주세요. 시스템이 임의로 채우지 않으며, 비어 있는 항목은 문서에서 빠집니다.
          </Notice>
        </div>
      )}
      <div className="grid gap-3 @3xl/main:grid-cols-2">
        {COMPANY_INFO_FIELDS.map((x) => (
          <Field key={x.k} label={`${x.label}${x.required ? "" : " (선택)"}`} hint={x.hint} htmlFor={`d-${x.k}`} error={cmd.error?.fieldErrors?.[x.k]}>
            <Input id={`d-${x.k}`} value={f[x.k] ?? ""} maxLength={x.max} inputMode={x.inputMode} disabled={!isCeo} onChange={(e) => setF({ ...f, [x.k]: e.target.value })} data-testid={`doc-${x.k}`} />
          </Field>
        ))}
      </div>
      <ErrorBox error={cmd.error} />
      {isCeo ? (
        <div className="mt-4 flex justify-end">
          <Button busy={cmd.busy} onClick={save} data-testid="doc-info-save">
            저장
          </Button>
        </div>
      ) : (
        <p className="mt-3 text-[0.8rem] text-ink-3">변경은 대표만 할 수 있습니다.</p>
      )}
    </Section>
  );
}

/** 설정 객체에서 숫자 항목만 평평하게 (묶음.항목 / 묶음.하위.항목) */
function flatNums(obj: Record<string, unknown>, prefix = ""): [string, number][] {
  const out: [string, number][] = [];
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === "number") out.push([prefix + k, v]);
    else if (v && typeof v === "object" && !Array.isArray(v)) out.push(...flatNums(v as Record<string, unknown>, `${prefix}${k}.`));
  }
  return out;
}

function Factory({ d, isCeo }: { d: SD; isCeo: boolean }) {
  const cfg = d.config;
  const groups = ["cutting", "sizeLimits", "holes", "furnace", "laminating", "capacity", "handoffDays", "schedule"] as const;
  const [edit, setEdit] = useState<Record<string, number>>({});
  const [status, setStatus] = useState<"HYPOTHESIS" | "CONFIRMED">(cfg.status as "HYPOTHESIS");
  const [note, setNote] = useState("");
  const cmd = useCommand();
  const toast = useToast();
  async function save() {
    // 묶음 → 항목 (한 단계 아래 묶음은 "하위.항목" 키) — 서버가 존재하는 숫자 항목인지 다시 확인
    const patch: Record<string, Record<string, number>> = {};
    for (const [k, v] of Object.entries(edit)) {
      const [g, ...rest] = k.split(".");
      (patch[g] ??= {})[rest.join(".")] = v;
    }
    const r = await cmd.run<{ version: number }>("config.factory", { patch, status, note });
    if (r) {
      setEdit({});
      setNote("");
      toast("ok", `제조조건 v${r.version}을 저장했습니다.`);
    }
  }
  return (
    <div className="space-y-5">
      <Notice tone={cfg.status === "CONFIRMED" ? "ok" : "warn"} title={`제조조건 v${cfg.version} · ${cfg.status === "CONFIRMED" ? "공장 확인" : "가설 (수정 가능한 데모 설정값)"}`}>
        견적 엔진의 제조가능성 판정·배치·강화로·일정 계산이 모두 이 값을 씁니다. {cfg.status !== "CONFIRMED" && "한별강화 공장의 실제 장비·기준으로 확인하기 전에는 견적 금액·출하일을 참고용으로만 쓰세요."}
      </Notice>
      {groups.map((g) => {
        const src = g === "schedule" ? { shipLagDays: cfg.shipLagDays, purchaseLeadDays: cfg.purchaseLeadDays, promiseBufferDays: cfg.promiseBufferDays ?? 0 } : (cfg as unknown as Record<string, Record<string, unknown>>)[g];
        const items = flatNums(src ?? {}, `${g}.`);
        const sub = new Map<string, [string, number][]>();
        for (const it of items) {
          const parts = it[0].split(".");
          const key = parts.length > 2 ? `${parts[0]}.${parts[1]}` : parts[0];
          sub.set(key, [...(sub.get(key) ?? []), it]);
        }
        return (
          <Section key={g} title={GROUP[g] ?? g} sub={g === "schedule" ? "약속 여유: 거래처 희망일이 없거나 맞출 수 없을 때, 계산된 가장 빠른 출하일에 더해 약속합니다. 0이면 여유 없이 가장 빠른 날을 약속합니다." : undefined}>
            {[...sub.entries()].map(([sk, its]) => (
              <div key={sk} className="mb-3">
                {sk !== g && <p className="mb-1.5 text-[0.78rem] font-bold text-ink-3">{GROUP[sk] ?? sk}</p>}
                <div className="grid gap-3 @2xl/main:grid-cols-2 @5xl/main:grid-cols-4">
                  {its.map(([k, v]) => {
                    const editable = isCeo && k.split(".").length <= 3;
                    return (
                      <Field key={k} label={LABEL[k.split(".").pop()!] ?? EDGE_LABEL[k.split(".").pop()!] ?? k.split(".").pop()} htmlFor={`fc-${k}`}>
                        <Input id={`fc-${k}`} type="number" step="any" value={edit[k] ?? v} disabled={!editable} onChange={(e) => setEdit({ ...edit, [k]: Number(e.target.value) })} className={cx(edit[k] !== undefined && edit[k] !== v && "border-warn bg-warn-soft/40")} />
                      </Field>
                    );
                  })}
                </div>
              </div>
            ))}
          </Section>
        );
      })}
      <Section title="두께 · 휴무일">
        <p className="text-[0.84rem]">강화 가능 두께: {cfg.thickness.TEMPER.join(", ")}mm · 배강도: {cfg.thickness.HS.join(", ")}mm · 접합 판: {cfg.thickness.LAMINATE_PLY.join(", ")}mm</p>
        <p className="mt-1 text-[0.84rem]">근무 요일: {cfg.workdays.map((w) => "일월화수목금토"[w]).join("")} · 휴무일 {cfg.holidays.length}일</p>
        <p className="mt-1 text-[0.74rem] text-ink-3">두께 목록·근무 요일·휴무일은 아직 화면에서 바꿀 수 없습니다 (설치 담당자가 설정 — 운영 전 확인 항목).</p>
      </Section>
      {isCeo && (
        <Section title="새 버전으로 저장">
          <div className="grid gap-3 @3xl/main:grid-cols-[220px_1fr]">
            <Field label="확인 상태" htmlFor="fc-status">
              <Select id="fc-status" value={status} onChange={(e) => setStatus(e.target.value as "HYPOTHESIS")}>
                <option value="HYPOTHESIS">가설 (확인 전)</option>
                <option value="CONFIRMED">공장 확인 완료</option>
              </Select>
            </Field>
            <Field label="변경 사유" required htmlFor="fc-note">
              <Input id="fc-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 강화로 실측 바닥 크기 반영" />
            </Field>
          </div>
          <ErrorBox error={cmd.error} />
          <div className="mt-3 flex items-center justify-between gap-2">
            <span className="text-[0.78rem] text-ink-3">바뀐 항목 {Object.keys(edit).length}개</span>
            <Button busy={cmd.busy} disabled={note.trim().length < 2} onClick={save}>
              제조조건 v{cfg.version + 1} 저장
            </Button>
          </div>
        </Section>
      )}
    </div>
  );
}

function Cost({ d, isCeo }: { d: SD; isCeo: boolean }) {
  const c = d.cost!;
  const nums = useMemo(() => Object.entries(c).filter(([k, v]) => typeof v === "number" && k !== "version") as [string, number][], [c]);
  const groups = useMemo(() => Object.entries(c).filter(([, v]) => v && typeof v === "object" && !Array.isArray(v)) as [string, Record<string, number>][], [c]);
  const [patch, setPatch] = useState<Record<string, number>>({});
  const [gp, setGp] = useState<Record<string, Record<string, number>>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState("");
  const cmd = useCommand();
  const toast = useToast();
  async function save() {
    const r = await cmd.run<{ version: number }>("config.cost", { patch, groups: gp, costTableConfirmed: confirmed, note });
    if (r) {
      setPatch({});
      setGp({});
      setNote("");
      toast("ok", `원가 설정 v${r.version}을 저장했습니다.`);
    }
  }
  return (
    <div className="space-y-5">
      <Notice tone={costConfirmed(c) ? "ok" : "warn"} title={`원가 설정 v${c.version} · ${costSourceLabel(c)}`}>
        원판 단가는 원판 규격 탭(입고 LOT 단가가 있으면 실제 정산에 LOT 단가 사용)에서 관리합니다.
      </Notice>
      <Section title="공정·운송·마진">
        <div className="grid gap-3 @2xl/main:grid-cols-2 @5xl/main:grid-cols-4">
          {nums.map(([k, v]) => (
            <Field key={k} label={COST_LABEL[k] ?? k} htmlFor={`cp-${k}`}>
              <Input id={`cp-${k}`} type="number" step="any" value={isRate(k) ? toPct(patch[k] ?? v) : patch[k] ?? v} {...(isRate(k) ? { min: 0, max: 100 } : {})} disabled={!isCeo} onChange={(e) => setPatch({ ...patch, [k]: isRate(k) ? Math.round(Number(e.target.value) * 100) / 10_000 : Number(e.target.value) })} className={cx(patch[k] !== undefined && patch[k] !== v && "border-warn bg-warn-soft/40")} />
            </Field>
          ))}
        </div>
      </Section>
      {groups
        .filter(([, g]) => Object.keys(g).length)
        .map(([gk, g]) => (
          <Section key={gk} title={gk === "edgePerM" ? "연마 (m당)" : gk === "interlayerPerM2" ? "중간막 (㎡당)" : gk === "sheetPricePerM2" ? "원판 ㎡당 가격 (재질별 덮어쓰기)" : gk}>
            <div className="grid gap-3 @2xl/main:grid-cols-3">
              {Object.entries(g).map(([k, v]) => (
                <Field key={k} label={EDGE_LABEL[k] ?? INTERLAYER_LABEL[k] ?? k} htmlFor={`cg-${gk}-${k}`}>
                  <Input id={`cg-${gk}-${k}`} type="number" value={gp[gk]?.[k] ?? v} disabled={!isCeo} onChange={(e) => setGp({ ...gp, [gk]: { ...(gp[gk] ?? {}), [k]: Number(e.target.value) } })} />
                </Field>
              ))}
            </div>
          </Section>
        ))}
      {isCeo && (
        <Section title="새 버전으로 저장">
          <Toggle checked={confirmed} onChange={setConfirmed} label="한별강화 실제 원가표와 대조해 확인했습니다" id="cp-confirm" />
          <p className="mt-1 text-[0.74rem] text-ink-3">원가 값을 고치고 체크하지 않으면 &lsquo;원가표 확인 전&rsquo;으로 남아 운영에서 견적 발송 때 대표 확인이 필요합니다. 목표·최소 마진, 반올림, 부가세율만 바꾸면 지금 상태가 유지됩니다.</p>
          <div className="mt-3">
            <Field label="변경 사유" required htmlFor="cp-note">
              <Input id="cp-note" value={note} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </div>
          <ErrorBox error={cmd.error} />
          <div className="mt-3 flex justify-end">
            <Button busy={cmd.busy} disabled={note.trim().length < 2} onClick={save}>
              원가 설정 v{c.version + 1} 저장
            </Button>
          </div>
        </Section>
      )}
    </div>
  );
}

function Skus() {
  const q = useQuery<{ skus: { id: string; materialId: string; widthMm: number; heightMm: number; unitCost: number | null; priceStatus?: string }[]; materials: { id: string; name: string }[] }>("inventory.overview", {});
  const { me } = useSession();
  // 원판 규격·기준 단가 수정은 대표만 (영업·생산은 규격만 보고 단가는 서버가 보내지 않음)
  const can = me?.role === "ceo";
  return (
    <Q q={q} rows={4}>
      {(d) => (
        <Section
          title={can ? "원판 규격 · 기준 단가" : "원판 규격"}
          sub={can ? "견적 계산의 원판 단가 · 실제 정산은 입고 LOT 단가 · '확인 전' 단가는 데모·추정값(가설)이며 이 단가로 들어온 원판은 원판 사용원가 실적에서 뺍니다" : "단가는 대표 전용입니다 (견적 계산은 서버가 단가를 적용)"}
          right={
            can && (
              <CmdForm
                name="sku.upsert"
                title="원판 규격 추가·수정"
                button="규격 추가·수정"
                fields={[
                  { k: "materialId", label: "재질", type: "select", options: d.materials.map((m) => [m.id, m.name]) },
                  { k: "widthMm", label: "가로 mm", type: "number", initial: 3660 },
                  { k: "heightMm", label: "세로 mm", type: "number", initial: 2440 },
                  { k: "unitCost", label: "장당 기준 단가 (원)", type: "number" },
                  { k: "priceConfirmed", label: "실제 매입 단가(거래명세서·견적서)로 확인함", type: "toggle", initial: false },
                  { k: "active", label: "사용", type: "toggle", initial: true },
                ]}
                done="저장했습니다."
              />
            )
          }
        >
          <ul className="grid gap-2 @3xl/main:grid-cols-2">
            {d.skus.map((s) => (
              <li key={s.id} className="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-[0.84rem]">
                <span>
                  <b>{d.materials.find((m) => m.id === s.materialId)?.name ?? s.materialId}</b>{" "}
                  <span className="num text-ink-2">
                    {s.widthMm}×{s.heightMm}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  <Badge tone={s.priceStatus === "CONFIRMED" ? "ok" : "warn"}>{s.priceStatus === "CONFIRMED" ? "단가 확인" : "단가 확인 전(가설)"}</Badge>
                  {can && <span className="num">{won(s.unitCost)}</span>}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </Q>
  );
}

function MyAccount() {
  const { me, reload } = useSession();
  const toast = useToast();
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  async function go() {
    setErr(null);
    setBusy(true);
    try {
      await call("/api/auth/password", { json: { current: cur, next } });
      await reload();
      setCur("");
      setNext("");
      toast("ok", "비밀번호를 바꿨습니다. 다른 기기의 로그인은 해제되었습니다.");
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section title="내 계정">
      <p className="text-[0.86rem]">
        {me?.name} · {me?.email} <Badge>{me?.title}</Badge>
      </p>
      <div className="mt-4 grid max-w-md gap-3">
        <Field label="현재 비밀번호" htmlFor="my-cur">
          <Input id="my-cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
        </Field>
        <Field label="새 비밀번호" hint="8자 이상 · 영문+숫자" htmlFor="my-next">
          <Input id="my-next" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <ErrorBox error={err} />
        <Button busy={busy} onClick={go} disabled={!cur || !next}>
          비밀번호 변경
        </Button>
      </div>
    </Section>
  );
}
