"use client";
/**
 * 개선 조치 — 불량 원인에 대해 무엇을 언제부터 바꿨는지 적고, 조치 전후 같은 길이의 기간을 검사 기록으로 비교한다.
 * 숫자는 서버가 검사 기록에서 매번 다시 계산한다. 기간·검사 수량이 모자라면 판단하지 않고, 줄어도 조치 덕분이라고 단정하지 않는다.
 */
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useCommand, useQuery } from "@/lib/client/data";
import { DEFECT_CAUSE, DEFECT_TYPE } from "@/lib/client/labels";
import { day, pct } from "@/lib/client/format";
import { IMPROVE_MIN_DAYS, IMPROVE_VERDICT_TEXT, type ImproveVerdict } from "@/lib/engine/improvement";
import { Q, Section } from "@/components/common";
import { MoreRow } from "@/components/lists";
import { Modal, useToast } from "@/components/ui/overlay";
import { Badge, Button, Empty, ErrorBox, Field, Input, Select, Textarea, cx } from "@/components/ui/ui";

interface Side {
  inspected: number;
  defects: number;
  rate: number | null;
}
interface Item {
  id: string;
  cause: string;
  defect_type: string | null;
  title: string;
  detail: string;
  started_on: string;
  ended_on: string | null;
  status: "ACTIVE" | "KEPT" | "STOPPED";
  decision_note: string;
  version: number;
  owner_name: string | null;
  days: number;
  beforeFrom: string;
  afterTo: string;
  before: Side;
  after: Side;
  verdict: ImproveVerdict;
  overlap: number;
}
interface D {
  dataClass: "DEMO" | "LIVE" | "PRACTICE";
  today: string;
  items: Item[];
  total: number;
  rules: { minDays: number; maxDays: number; minInspected: number };
}
const STATUS: Record<Item["status"], [string, "ok" | "info" | "neutral"]> = { ACTIVE: ["진행 중", "info"], KEPT: ["계속 유지", "ok"], STOPPED: ["중단", "neutral"] };

export function Improvements({ canAct, start, onStarted }: { canAct: boolean; /** 이 원인으로 등록 창을 바로 연다 (불량 원인 분석에서 넘어온 경우) */ start?: string | null; onStarted?: () => void }) {
  const q = useQuery<D>("improve.list", {});
  const [adding, setAdding] = useState<string | null>(null);
  useEffect(() => {
    if (start && canAct && DEFECT_CAUSE[start]) {
      setAdding(start);
      onStarted?.();
    }
  }, [start, canAct, onStarted]);
  return (
    <Section
      primary
      title="개선 조치"
      sub="원인에 대해 바꾼 일을 적으면, 바꾸기 전과 후의 불량을 검사 기록으로 비교합니다"
      testid="improvements"
      right={
        canAct && (
          <Button size="sm" variant="secondary" icon={<Plus size={15} />} onClick={() => setAdding("")} data-testid="improve-add">
            조치 등록
          </Button>
        )
      }
    >
      <Q q={q} rows={3}>
        {(d) => (
          <>
            {d.items.length === 0 ? (
              <Empty title="등록한 개선 조치가 없습니다." sub={canAct ? "불량이 가장 많은 원인부터, 실제로 바꾼 일을 한 가지씩 적어보세요." : "생산 담당자나 대표가 등록하면 여기에 보입니다."} />
            ) : (
              <ul className="space-y-3">
                {d.items.map((it) => (
                  <ItemCard key={it.id} it={it} canAct={canAct} rules={d.rules} />
                ))}
              </ul>
            )}
            <MoreRow shown={d.items.length} total={d.total} hint="진행 중·최근 조치부터 보여 드립니다" className="mt-2" />
            {d.items.length > 0 && (
              <p className="mt-3 text-[0.76rem] text-ink-3">
                {d.dataClass === "PRACTICE" && <b className="text-warn">연습 모드 기록입니다. 연습을 끄면 실제 조치만 보입니다. </b>}
                {d.dataClass === "DEMO" && <b className="text-warn">데모(가상) 검사 기록으로 계산한 예시입니다. </b>}
                불량 비율 = 그 원인의 불합격 수량 ÷ 검사한 전체 수량. 같은 기간에 물량·품목·작업자도 달라졌을 수 있어, 줄어든 것이 이 조치 때문이라고 단정하지 않습니다.
              </p>
            )}
            {adding !== null && <AddForm cause={adding} today={d.today} onClose={() => setAdding(null)} />}
          </>
        )}
      </Q>
    </Section>
  );
}

function ItemCard({ it, canAct, rules }: { it: Item; canAct: boolean; rules: D["rules"] }) {
  const v = IMPROVE_VERDICT_TEXT[it.verdict];
  const max = Math.max(it.before.rate ?? 0, it.after.rate ?? 0, 0.0001);
  const detail = it.verdict === "WAIT" ? `${it.days}일째 — 조치 뒤 ${rules.minDays}일이 지나야 비교합니다` : v.detail;
  return (
    <li className="rounded-2xl border border-line p-4" data-testid="improvement">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-[13rem]">
          <p className="flex flex-wrap items-center gap-1.5">
            <Badge tone="warn">
              원인 {DEFECT_CAUSE[it.cause] ?? it.cause}
              {it.defect_type && ` · ${DEFECT_TYPE[it.defect_type] ?? it.defect_type}`}
            </Badge>
            <Badge tone={STATUS[it.status][1]}>{STATUS[it.status][0]}</Badge>
          </p>
          <p className="mt-1.5 text-[0.95rem] font-bold">{it.title}</p>
          {it.detail && <p className="mt-0.5 whitespace-pre-wrap text-[0.82rem] text-ink-2">{it.detail}</p>}
          <p className="mt-0.5 text-[0.76rem] text-ink-3">
            {day(it.started_on)} 시작{it.owner_name && ` · ${it.owner_name}`}
            {it.ended_on && ` · ${day(it.ended_on)} 중단`}
          </p>
          {it.decision_note && <p className="mt-0.5 text-[0.78rem] text-ink-2">결정 이유: {it.decision_note}</p>}
        </div>
        {canAct && it.status === "ACTIVE" && <Decide it={it} />}
      </div>
      <div className="mt-3 rounded-xl bg-surface-2 p-3">
        <p className="flex flex-wrap items-center gap-2 text-[0.86rem]">
          <Badge tone={v.tone}>{v.label}</Badge>
          <span className="text-ink-2">{detail}</span>
        </p>
        {it.days > 0 && (
          <dl className="mt-3 grid gap-2.5 @2xl/main:grid-cols-2 @2xl/main:gap-5">
            {(
              [
                ["조치 전", it.before],
                ["조치 후", it.after],
              ] as const
            ).map(([label, s]) => (
              <div key={label}>
                <div className="flex items-baseline justify-between gap-2 text-[0.82rem]">
                  <dt className="whitespace-nowrap font-semibold text-ink-2">
                    {label} {it.days}일
                  </dt>
                  <dd className="num text-[0.95rem] font-bold">{pct(s.rate)}</dd>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#e3e7ec]" aria-hidden>
                  <div className={cx("h-full rounded-full", label === "조치 전" ? "bg-[#a85a07]" : "bg-[#315B9D]")} style={{ width: `${((s.rate ?? 0) / max) * 100}%` }} />
                </div>
                <p className="num mt-1 text-[0.76rem] text-ink-3">
                  검사 {s.inspected.toLocaleString()}장 중 {s.defects.toLocaleString()}장
                </p>
              </div>
            ))}
          </dl>
        )}
        {it.overlap > 0 && <p className="mt-2 text-[0.76rem] text-ink-3">같은 원인의 다른 조치 {it.overlap}개와 기간이 겹쳐, 어느 조치의 영향인지 나눌 수 없습니다.</p>}
      </div>
    </li>
  );
}

function AddForm({ cause: first, today, onClose }: { cause: string; today: string; onClose: () => void }) {
  const cmd = useCommand();
  const toast = useToast();
  const [cause, setCause] = useState(first);
  const [type, setType] = useState("");
  const [title, setTitle] = useState("");
  const [detail, setDetail] = useState("");
  const [startedOn, setStartedOn] = useState(today);
  async function go() {
    const r = await cmd.run("improve.add", { cause, defectType: type || undefined, title, detail, startedOn });
    if (r) {
      toast("ok", `개선 조치를 등록했습니다. 시작 후 ${IMPROVE_MIN_DAYS}일이 지나면 전후를 비교합니다.`);
      onClose();
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      discard={() => {}}
      title="개선 조치 등록"
      testid="improve-form"
      footer={
        <Button busy={cmd.busy} disabled={!cause || title.trim().length < 2} onClick={go} data-testid="improve-save">
          등록
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="불량 원인" required htmlFor="im-cause">
            <Select id="im-cause" value={cause} onChange={(e) => setCause(e.target.value)} data-testid="improve-cause">
              <option value="">선택</option>
              {Object.entries(DEFECT_CAUSE).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="불량 유형 (선택)" hint="고르면 그 유형만 셉니다" htmlFor="im-type">
            <Select id="im-type" value={type} onChange={(e) => setType(e.target.value)}>
              <option value="">전체</option>
              {Object.entries(DEFECT_TYPE).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="무엇을 바꿨나요" required htmlFor="im-title">
          <Input id="im-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="예: 적재대 모서리 보호재 교체" data-testid="improve-title" />
        </Field>
        <Field label="자세한 내용 (선택)" htmlFor="im-detail">
          <Textarea id="im-detail" value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={1000} />
        </Field>
        <Field label="시작한 날" required hint="실제로 바꾼 날 · 최근 60일까지" htmlFor="im-start">
          <Input id="im-start" type="date" value={startedOn} max={today} onChange={(e) => setStartedOn(e.target.value)} data-testid="improve-start" />
        </Field>
        <ErrorBox error={cmd.error} />
      </div>
    </Modal>
  );
}

function Decide({ it }: { it: Item }) {
  const cmd = useCommand();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [decision, setDecision] = useState("KEPT");
  const [note, setNote] = useState("");
  async function go() {
    const r = await cmd.run("improve.decide", { improvementId: it.id, expectedVersion: it.version, decision, note });
    if (r) {
      setOpen(false);
      toast("ok", "결정을 기록했습니다.");
    }
  }
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)} data-testid="improve-decide">
        결정
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        discard={() => (setDecision("KEPT"), setNote(""), cmd.setError(null))}
        title="개선 조치 결정"
        testid="improve-decide-form"
        footer={
          <Button busy={cmd.busy} disabled={note.trim().length < 2} onClick={go} data-testid="improve-decide-save">
            기록
          </Button>
        }
      >
        <div className="space-y-3">
          <p className="text-[0.88rem] font-semibold">{it.title}</p>
          <Field label="결정" htmlFor="im-dec">
            <Select id="im-dec" value={decision} onChange={(e) => setDecision(e.target.value)} data-testid="improve-decision">
              <option value="KEPT">계속 유지 — 앞으로도 이렇게 합니다</option>
              <option value="STOPPED">중단 — 어제까지의 검사로 비교합니다</option>
              <option value="VOID">잘못 등록 — 목록에서 뺍니다</option>
            </Select>
          </Field>
          <Field label="이유" required htmlFor="im-note">
            <Input id="im-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} data-testid="improve-note" />
          </Field>
          <ErrorBox error={cmd.error} />
        </div>
      </Modal>
    </>
  );
}
