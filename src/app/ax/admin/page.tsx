"use client";
/** 운영 관리 — 사용자·권한 · 운영 상태(배포 모드·DB·마이그레이션·오류) · 백업 · 감사 기록 · 자료 이관 · 데이터 내보내기 */
import { josa } from "@/lib/shared/josa";
import { useEffect, useState } from "react";
import { Database, Download, FileDown, Search, ShieldCheck } from "lucide-react";
import { call } from "@/lib/client/api";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { ROLE_LABEL, type Role } from "@/lib/shared/roles";
import { dt, todayStr } from "@/lib/client/format";
import { downloadCsv, fetchAllRows, type ExportKind } from "@/lib/client/csv";
import { Q, Section } from "@/components/common";
import { CmdButton } from "@/components/actions";
import { CreateMemberButton, ResetPasswordButton } from "@/components/forms/AccountForms";
import { Badge, Button, ErrorBox, Input, LoadingBlock, Notice, PageHead, Tabs, cx } from "@/components/ui/ui";
import { ImportPanel } from "@/components/import/ImportPanel";

interface AD {
  company: { id: string; name: string; data_class: string; created_at: string };
  members: { id: string; email: string; name: string; title: string; role: Role; active: boolean; customer_id: string | null; last_login_at: string | null; must_change_password: boolean; version: number; customer_name: string | null }[];
  counts: Record<string, number | null>;
  mode: string;
}
interface Ops {
  mode: string;
  dbKind: string | null;
  modeOk: boolean;
  dbDriver: string;
  migrations: { name: string; applied_at: string }[];
  missing: string[];
  errors: { seq: number; at: string; source: string; message: string }[];
  lastBackup: string | null;
  activeSessions: number;
  cronConfigured: boolean;
  setupCodeConfigured: boolean;
  region: string;
}

export default function AdminPage() {
  const { me } = useSession();
  const isCeo = me?.role === "ceo";
  const [tab, setTab] = useState<"users" | "ops" | "audit" | "export" | "import">("users");
  // 주소로 바로 열기 (?tab=import) — 서버 렌더와 첫 화면을 같게 하려고 마운트 후 반영
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("tab") === "import") setTab("import");
  }, []);
  const q = useQuery<AD>("admin.overview", {});
  return (
    <div>
      <PageHead title="운영 관리" sub="사용자·권한, 시스템 상태, 백업과 감사 기록을 관리합니다." />
      <Tabs className="mb-4" value={tab} onChange={setTab} items={[{ id: "users", label: "사용자" }, { id: "ops", label: "운영 상태·백업" }, ...(isCeo ? [{ id: "audit" as const, label: "감사 기록" }] : []), { id: "import", label: "자료 이관" }, { id: "export", label: "데이터 내보내기" }]} />
      {tab === "users" && <Q q={q} rows={5}>{(d) => <Users d={d} isCeo={isCeo} />}</Q>}
      {tab === "ops" && <OpsPanel isCeo={isCeo} counts={q.data?.counts} />}
      {tab === "audit" && isCeo && <Audit />}
      {tab === "import" && <ImportPanel />}
      {tab === "export" && <Exports />}
    </div>
  );
}

function Users({ d, isCeo }: { d: AD; isCeo: boolean }) {
  const internal = d.members.filter((m) => m.role !== "customer");
  const customers = d.members.filter((m) => m.role === "customer");
  const Row = ({ m }: { m: AD["members"][number] }) => (
    <li className={cx("flex flex-wrap items-center justify-between gap-2 py-2.5 text-[0.84rem]", !m.active && "opacity-55")}>
      <span className="min-w-0">
        <b>{m.name}</b> <span className="text-ink-3">{m.title}</span> <Badge tone={m.role === "ceo" ? "dark" : m.role === "customer" ? "neutral" : "theme"}>{m.customer_name ?? ROLE_LABEL[m.role]}</Badge>
        <span className="block text-[0.72rem] text-ink-3">
          {m.email} · 최근 로그인 {m.last_login_at ? dt(m.last_login_at) : "없음"}
          {m.must_change_password && " · 임시 비밀번호"}
        </span>
      </span>
      <span className="flex flex-wrap items-center gap-1">
        {!m.active && <Badge>비활성</Badge>}
        {(isCeo || m.role === "customer") && m.role !== "ceo" && <ResetPasswordButton memberId={m.id} name={m.name} />}
        {isCeo && m.role !== "customer" && m.role !== "ceo" && (
          <CmdButton name="member.update" args={{ memberId: m.id, expectedVersion: m.version, role: m.role === "office" ? "production" : "office" }} size="sm" variant="ghost" done="역할을 바꿨습니다." confirm={{ title: "역할 변경", body: `${m.name}의 역할을 ${josa(ROLE_LABEL[m.role === "office" ? "production" : "office"], "으로")} 바꿉니다. 볼 수 있는 화면·데이터가 바로 바뀝니다.`, ok: "변경" }}>
            → {ROLE_LABEL[m.role === "office" ? "production" : "office"]}
          </CmdButton>
        )}
        {(isCeo || m.role === "customer") && m.role !== "ceo" && (
          <CmdButton name="member.update" args={{ memberId: m.id, expectedVersion: m.version, active: !m.active }} size="sm" variant="ghost" done={m.active ? "비활성화했습니다 (모든 로그인 해제)." : "활성화했습니다."}>
            {m.active ? "비활성화" : "활성화"}
          </CmdButton>
        )}
      </span>
    </li>
  );
  return (
    <div className="space-y-5">
      <Section primary title={`내부 사용자 ${internal.length}명`} sub="대표: 전체 · 사무실: 견적·거래처·출하·청구 · 생산: 생산·품질·출하 (판매가·원가·마진 제외)" right={<CreateMemberButton roles={isCeo ? ["office", "production", "ceo"] : ["office", "production"]} />}>
        <ul className="divide-y divide-line">
          {internal.map((m) => (
            <Row key={m.id} m={m} />
          ))}
        </ul>
      </Section>
      <Section title={`거래처 계정 ${customers.length}개`} sub="거래처 계정 발급은 거래처 상세 화면에서">
        <ul className="divide-y divide-line">
          {customers.map((m) => (
            <Row key={m.id} m={m} />
          ))}
        </ul>
      </Section>
    </div>
  );
}

function OpsPanel({ isCeo, counts }: { isCeo: boolean; counts?: Record<string, number | null> }) {
  const [ops, setOps] = useState<Ops | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const load = () => {
    setErr(null);
    call<Ops>("/api/ops")
      .then(setOps)
      .catch((e) => setErr(e));
  };
  useEffect(load, []);
  if (err) return <ErrorBox error={err} retry={load} />;
  if (!ops) return <LoadingBlock rows={5} />;
  const ok = (b: boolean) => <Badge tone={b ? "ok" : "bad"}>{b ? "정상" : "확인 필요"}</Badge>;
  return (
    <div className="space-y-5">
      <Section title="시스템 상태" right={<Button size="sm" variant="secondary" onClick={load}>새로 고침</Button>}>
        <ul className="divide-y divide-line text-[0.86rem]" data-testid="ops-status">
          <li className="flex justify-between gap-2 py-2">
            <span>배포 모드 · DB 배포 종류</span>
            <span>
              {ops.mode} · {ops.dbKind ?? "미기록"} {ok(ops.modeOk)}
            </span>
          </li>
          <li className="flex justify-between gap-2 py-2">
            <span>DB</span>
            <span>{ops.dbDriver}</span>
          </li>
          <li className="flex justify-between gap-2 py-2">
            <span>스키마·보안 정책</span>
            <span>
              {ops.migrations.length}개 적용 {ok(ops.missing.length === 0)}
              {ops.missing.length > 0 && <span className="block text-[0.74rem] text-bad">누락: {ops.missing.join(", ")}</span>}
            </span>
          </li>
          <li className="flex justify-between gap-2 py-2">
            <span>접속 중 세션</span>
            <span className="num">{ops.activeSessions}</span>
          </li>
          <li className="flex justify-between gap-2 py-2">
            <span>매일 점검 작업 (견적 만료·증거 반영)</span>
            <span>{ops.cronConfigured ? <Badge tone="ok">CRON_SECRET 설정됨</Badge> : <Badge tone="warn">미설정 · 수동 반영</Badge>}</span>
          </li>
          <li className="flex justify-between gap-2 py-2">
            <span>최초 설정 보호 코드</span>
            <span>{ops.setupCodeConfigured ? <Badge tone="ok">설정됨</Badge> : <Badge tone={ops.mode === "live" ? "warn" : "neutral"}>미설정</Badge>}</span>
          </li>
          <li className="flex justify-between gap-2 py-2">
            <span>서버 위치</span>
            <span>{ops.region}</span>
          </li>
          {counts && (
            <li className="flex justify-between gap-2 py-2">
              <span>데이터 규모</span>
              <span className="num text-[0.8rem]">
                거래처 {counts.customers} · 요청 {counts.rfqs} · 주문 {counts.orders} · 첨부 {counts.files} · 이벤트 {counts.events}
                {counts.audit !== null && ` · 감사 ${counts.audit}`}
              </span>
            </li>
          )}
        </ul>
      </Section>
      {isCeo && (
        <Section title="백업 · 복원" sub="백업 파일에는 회사 전체 데이터(거래처·견적·주문·원가·첨부)가 들어 있습니다. 안전한 곳에 보관하세요.">
          <div className="flex flex-wrap items-center gap-3">
            <a href="/api/backup" className="hov press inline-flex h-11 items-center gap-2 rounded-xl bg-cta px-4 text-[0.9rem] font-semibold text-white" data-testid="backup-download">
              <Database size={17} aria-hidden /> 백업 내려받기
            </a>
            <span className="text-[0.8rem] text-ink-3">마지막 백업: {ops.lastBackup ? dt(ops.lastBackup) : "기록 없음"}</span>
          </div>
          <p className="mt-3 text-[0.78rem] text-ink-3">복원은 빈 DB에서만 합니다: 새 DB로 배포 → 최초 설정 화면 → &lsquo;백업 파일로 복원&rsquo;. 표마다 무결성(sha256)을 확인하고, 같은 배포 종류(운영/데모)의 백업만 받습니다. 운영 DB에 덮어쓰는 복원은 지원하지 않습니다 (실수로 인한 데이터 손실 방지).</p>
        </Section>
      )}
      {isCeo && ops.errors.length > 0 && (
        <Section title="최근 서버 오류" sub="사용자에게는 일반 메시지만, 상세는 여기에만">
          <ul className="divide-y divide-line text-[0.8rem]">
            {ops.errors.map((e) => (
              <li key={e.seq} className="py-2">
                <span className="num text-ink-3">{dt(e.at)}</span> · <b>{e.source}</b> · {e.message}
              </li>
            ))}
          </ul>
        </Section>
      )}
    </div>
  );
}

function Audit() {
  const [text, setText] = useState("");
  const [args, setArgs] = useState<{ q?: string; before?: number }>({});
  const q = useQuery<{ seq: number; at: string; actor_role: string; command: string; entity_type: string; entity_id: string; case_no: string | null; before: unknown; after: unknown; actor_name: string | null }[]>("audit.list", args);
  const [openSeq, setOpenSeq] = useState<number | null>(null);
  return (
    <Section
      title="감사 기록"
      sub="모든 저장 명령의 전·후 값 · 추가만 가능하고 수정·삭제 불가 (DB 권한으로 차단)"
      right={
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setArgs({ q: text || undefined });
          }}
          className="relative"
        >
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden />
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="명령·사건번호" className="h-9 w-52 pl-9" aria-label="감사 기록 검색" />
        </form>
      }
    >
      <Q q={q} rows={6}>
        {(rows) => (
          <>
            <ul className="divide-y divide-line text-[0.8rem]" data-testid="audit-list">
              {rows.map((r) => (
                <li key={r.seq} className="py-2">
                  <button type="button" onClick={() => setOpenSeq(openSeq === r.seq ? null : r.seq)} className="hov flex w-full flex-wrap items-center justify-between gap-2 text-left">
                    <span className="min-w-0">
                      <span className="num text-ink-3">#{r.seq} {dt(r.at)}</span> · <b>{r.command}</b> · {r.entity_type} {r.case_no && <span className="num">{r.case_no}</span>}
                    </span>
                    <span className="text-ink-3">
                      {r.actor_name ?? (r.actor_role in ROLE_LABEL ? `${ROLE_LABEL[r.actor_role as Role]} · 자동` : "시스템 자동")}
                    </span>
                  </button>
                  {openSeq === r.seq && (
                    <div className="mt-2 grid gap-2 @3xl/main:grid-cols-2">
                      <pre className="max-h-60 overflow-auto rounded-lg bg-surface-2 p-2 text-[0.7rem]">전: {JSON.stringify(r.before, null, 1)}</pre>
                      <pre className="max-h-60 overflow-auto rounded-lg bg-surface-2 p-2 text-[0.7rem]">후: {JSON.stringify(r.after, null, 1)}</pre>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            {rows.length === 100 && (
              <Button className="mt-3" size="sm" variant="secondary" onClick={() => setArgs({ ...args, before: rows[rows.length - 1].seq })}>
                이전 기록 더 보기
              </Button>
            )}
          </>
        )}
      </Q>
    </Section>
  );
}

function Exports() {
  const { me } = useSession();
  const biz = me?.role === "ceo" || me?.role === "office";
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const ceo = me?.role === "ceo";
  async function exp(name: string, query: string | { all: ExportKind }, cols: [string, string][], pick?: (d: unknown) => Record<string, unknown>[]) {
    setErr(null);
    setBusy(name);
    try {
      let rows: Record<string, unknown>[];
      if (typeof query === "object") rows = await fetchAllRows(query.all);
      else {
        const r = await call<{ data: unknown }>("/api/query", { json: { name: query, args: {} } });
        rows = pick ? pick(r.data) : (r.data as Record<string, unknown>[]);
      }
      downloadCsv(`${name}-${todayStr()}`, rows, cols);
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(null);
    }
  }
  return (
    <Section title="데이터 내보내기 (CSV)" sub="엑셀에서 바로 열 수 있습니다 (한글 깨짐 방지). 화면에 보이는 만큼이 아니라 전체를 담고, 역할 권한으로 서버가 내려준 값만 들어갑니다.">
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" icon={<FileDown size={16} />} busy={busy === "quotes"} onClick={() => exp("quotes", { all: "quotes" }, [["case_no", "사건번호"], ["customer_name", "거래처"], ["site_name", "현장"], ["channel", "접수 경로"], ["created_at", "접수 시각"], ["status", "요청 상태"], ["quote_status", "견적 상태"], ["verdict", "판정"], ["supply_amount", "공급가"], ["est_margin_rate", "예상 마진율"], ["ship_date", "출하 가능일"], ["order_status", "주문 상태"]])}>
          견적·수주 목록
        </Button>
        {biz && (
          <Button variant="secondary" icon={<FileDown size={16} />} busy={busy === "customers"} onClick={() => exp("customers", "customer.list", [["code", "코드"], ["name", "거래처"], ["segment", "업종"], ["grade", "등급"], ["status", "상태"], ["quotes_sent", "발송 견적"], ["quotes_won", "수주"], ["orders", "주문"], ["revenue", "발주 매출"], ["actual_cost", "정산 실제 원가"], ["receivable", "미수금"], ["last_order_at", "마지막 주문"]])}>
            거래처 목록
          </Button>
        )}
        {ceo && (
          <Button variant="secondary" icon={<FileDown size={16} />} busy={busy === "closeouts"} onClick={() => exp("closeouts", { all: "closeouts" }, [["case_no", "사건번호"], ["customer_name", "거래처"], ["status", "상태"], ["supply_amount", "공급가"], ["est_cost", "예상 원가"], ["actual_cost", "실제 원가"], ["est_margin_rate", "예상 마진율"], ["basis", "원가 기준"], ["data_class", "데이터 분류"]])}>
            원가 정산
          </Button>
        )}
        {biz && (
          <Button variant="secondary" icon={<FileDown size={16} />} busy={busy === "invoices"} onClick={() => exp("invoices", { all: "invoices" }, [["invoice_no", "청구 번호"], ["case_no", "사건번호"], ["customer_name", "거래처"], ["issued_on", "발행일"], ["due_on", "결제 기한"], ["supply_amount", "공급가"], ["vat", "부가세"], ["total", "합계"], ["outstanding", "미수"], ["status", "상태"]])}>
            청구서
          </Button>
        )}
        {biz && (
          <Button variant="secondary" icon={<FileDown size={16} />} busy={busy === "payments"} onClick={() => exp("payments", { all: "payments" }, [["paid_on", "입금일"], ["customer_name", "거래처"], ["invoice_no", "청구 번호"], ["amount", "입금액"], ["method", "결제 수단"], ["status", "상태"], ["note", "메모"]])}>
            입금 기록
          </Button>
        )}
        <Button variant="secondary" icon={<Download size={16} />} busy={busy === "proof-events"} onClick={() => exp("proof-events", { all: "proofs" }, [["event_type", "유형"], ["case_no", "사건번호"], ["evidence_class", "증거 분류"], ["status", "상태"], ["trigger", "Trigger"], ["decision", "Decision"], ["why", "Why"], ["human_approval", "Approval"], ["action", "Action"], ["result", "Result"], ["created_at", "기록 시각"]])}>
          실행 증거
        </Button>
      </div>
      <ErrorBox error={err} />
      <Notice tone="info" title="전체 백업과 다릅니다">
        <ShieldCheck size={14} className="mr-1 inline" aria-hidden />
        CSV는 보고·분석용입니다. 시스템 전체를 되살리려면 운영 상태·백업 탭의 백업 파일을 쓰세요.
      </Notice>
    </Section>
  );
}
