"use client";
/** 거래처 상세 — 요청·주문·마진·미수 · 영업 활동(후속 연락) · 문의 · 포털 계정 · 고객 화면 미리보기 */
import Link from "next/link";
import { use, useState } from "react";
import { Eye, PhoneCall } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { CRM_KIND, CUSTOMER_STATUS, INVOICE_STATUS, ORDER_STATUS_LABEL, ORDER_TONE, QUOTE_STATUS, RFQ_STATUS, SEGMENT_LABEL, VERDICT } from "@/lib/client/labels";
import { ago, day, dt, man, pct, won } from "@/lib/client/format";
import { CaseNo, GradeBadge, Q, SB, Section } from "@/components/common";
import type { MarginGrade } from "@/lib/engine/salesView";
import { CmdButton } from "@/components/actions";
import { CmdForm } from "@/components/forms/CmdForm";
import { CUSTOMER_FIELDS } from "@/components/forms/customerFields";
import { CreateMemberButton, ResetPasswordButton } from "@/components/forms/AccountForms";
import { InquiryStatus, InquiryThread } from "@/components/inquiry/Inquiry";
import { Drawer } from "@/components/ui/overlay";
import { Badge, KV, LinkButton, Notice, PageHead, Stat, Tabs, cx } from "@/components/ui/ui";
import { MoreRow } from "@/components/lists";
import { usePageCrumb } from "@/components/shell/crumb";
import type { CustomerMargin } from "@/lib/engine/margin";

/** 지체상금 조건 — 입력하지 않았으면 null (0원으로 보이지 않게 구분) */
const feeTerm = (p: number | null | undefined) => (p === null || p === undefined ? null : p === 0 ? "없음" : `하루 ${p}%`);

interface CD {
  customer: Record<string, unknown> & { id: string; code: string; name: string; segment: string; grade: string; status: string; region: string; phone: string; email: string; address: string; biz_no: string; payment_terms_days: number; late_fee_pct: number | null; note: string; version: number };
  rfqs: { id: string; case_no: string; status: string; site_name: string; created_at: string; quote_status: string | null; supply_amount: number | null; verdict: string | null; margin_grade: MarginGrade | null }[];
  orders: { id: string; case_no: string; status: string; supply_amount: number; promised_date: string | null; confirmed_at: string; margin_grade: MarginGrade | null; est_cost?: number | null; est_margin_rate?: number | null; actual_cost?: number | null }[];
  canCost: boolean;
  activities: { id: string; kind: string; summary: string; due_on: string | null; done_at: string | null; case_no: string | null; created_at: string; version: number; owner_name: string | null }[];
  inquiries: { id: string; subject: string; status: string; case_no: string | null; updated_at: string }[];
  accounts: { id: string; email: string; name: string; title: string; active: boolean; last_login_at: string | null; version: number; must_change_password: boolean }[];
  invoices: { id: string; invoice_no: string; issued_on: string; due_on: string; total: number; status: string; outstanding: number }[];
  /** 전체 기록 기준 합계 — 아래 목록은 최근 50~100건 */
  totals: { rfqs: number; sent: number; won: number; orders: number; activeOrders: number; revenue: number; activities: number; openActivities: number; inquiries: number; openInquiries: number; invoices: number; receivable: number };
  /** 정산이 끝난 주문의 합계 (대표만) — 원판·잔재 원가가 빠진 정산은 뺀 값 */
  settled: CustomerMargin | null;
  reorder: { orders: number; avgDays: number; lastDate: string; nextDate: string; avgAmount: number; due: boolean; hasOpen: boolean } | null;
}

export default function CustomerPage({ params }: { params: Promise<{ customerId: string }> }) {
  const { customerId } = use(params);
  const q = useQuery<CD>("customer.detail", { customerId });
  usePageCrumb(q.data?.customer.name ?? null);
  const { me } = useSession();
  const [tab, setTab] = useState<"deals" | "crm" | "accounts">("deals");
  const [thread, setThread] = useState<string | null>(null);
  return (
    <Q q={q} rows={8}>
      {(d) => {
        const c = d.customer;
        const t = d.totals;
        const fixed = { customerId: c.id, expectedVersion: c.version };
        return (
          <div>
            <PageHead
              kicker={
                <span className="inline-flex items-center gap-2">
                  <Link href="/ax/customers" className="hover:underline">
                    거래처
                  </Link>
                  <span aria-hidden>›</span> {c.code} <SB map={CUSTOMER_STATUS} v={c.status} />
                </span>
              }
              title={c.name}
              sub={`${SEGMENT_LABEL[c.segment] ?? c.segment} · ${c.grade}등급 · 결제 ${c.payment_terms_days}일${feeTerm(c.late_fee_pct) ? ` · 지체상금 ${feeTerm(c.late_fee_pct)}` : ""}${c.region ? ` · ${c.region}` : ""}`}
              right={
                <>
                  <LinkButton href={`/portal?as=${c.id}`} icon={<Eye size={16} />}>
                    고객 화면 미리보기
                  </LinkButton>
                  <CmdForm
                    name="customer.update"
                    title="거래처 정보 수정"
                    button="정보 수정"
                    size="md"
                    fixed={fixed}
                    fields={CUSTOMER_FIELDS.map((f) => ({ ...f, initial: (c as Record<string, unknown>)[f.k.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)] as string | number | undefined ?? f.initial }))}
                    done="거래처 정보를 수정했습니다."
                  />
                  <CmdForm
                    name="crm.log"
                    title="영업 활동 기록"
                    button={<><PhoneCall size={16} /> 활동 기록</>}
                    size="md"
                    variant="primary"
                    fixed={{ customerId: c.id }}
                    fields={[
                      { k: "kind", label: "종류", type: "select", options: Object.entries(CRM_KIND) },
                      { k: "summary", label: "내용", type: "textarea" },
                      { k: "dueOn", label: "후속 연락 예정일 (선택)", type: "date", optional: true },
                      { k: "caseNo", label: "관련 사건번호 (선택)", type: "text", optional: true },
                      { k: "done", label: "이미 완료한 활동", type: "toggle", initial: true },
                    ]}
                    done="활동을 기록했습니다."
                  />
                </>
              }
            />
            {d.reorder?.due && (
              <Notice tone="warn" title="재주문 연락 시점">
                평균 {d.reorder.avgDays}일마다 발주 (최근 {d.reorder.orders}회 · 평균 {man(d.reorder.avgAmount)}) — 마지막 {day(d.reorder.lastDate)}, 예상 {day(d.reorder.nextDate)}. 통계 기반 추정이며 실제 수요와 다를 수 있습니다.
              </Notice>
            )}
            <div className="mt-4 grid grid-cols-2 gap-3 @3xl/main:grid-cols-4">
              <Stat label="발주 매출" value={man(t.revenue)} sub={`주문 ${t.activeOrders.toLocaleString()}건`} />
              <Stat label="견적 전환" value={`${t.won}/${t.sent}`} sub={t.sent ? pct(t.won / t.sent, 0) : "발송 견적 없음"} />
              {d.canCost ? <Stat label="실제 마진 (정산 주문)" value={d.settled?.revenue ? pct((d.settled.revenue - d.settled.actual) / d.settled.revenue) : "—"} sub={!d.settled?.n ? "정산이 끝난 주문 없음" : `예상 ${pct(d.settled.revenue ? (d.settled.revenue - d.settled.est) / d.settled.revenue : null)} · 정산 ${d.settled.n.toLocaleString()}건${d.settled.excluded ? ` · 원가 기록 부족 ${d.settled.excluded.toLocaleString()}건 제외` : ""}`} /> : <Stat label="마진" value="대표 전용" sub="영업 화면은 주문별 마진 등급만 표시" />}
              <Stat label="미수금" value={t.receivable ? won(t.receivable) : "없음"} tone={t.receivable ? "warn" : undefined} />
            </div>
            <Tabs className="mt-5" value={tab} onChange={setTab} items={[{ id: "deals", label: "견적·주문·청구" }, { id: "crm", label: "영업 활동·문의", count: t.openActivities + t.openInquiries }, { id: "accounts", label: "포털 계정", count: d.accounts.length }]} />
            <div className="mt-4 space-y-5">
              {tab === "deals" && (
                <>
                  <Section primary title="견적 요청" right={<LinkButton href="/ax/quotes/new" size="sm">요청 입력</LinkButton>}>
                    <ul className="divide-y divide-line">
                      {d.rfqs.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[0.84rem]">
                          <span className="min-w-0 truncate">
                            <CaseNo v={r.case_no} href={`/ax/quotes/${r.id}`} /> {r.site_name || "—"} <span className="text-ink-3">· {ago(r.created_at)}</span>
                          </span>
                          {/* 휴대폰: 상태 배지가 많은 줄은 접힌다 (한 줄 고정이라 화면이 옆으로 밀리던 결함) */}
                          <span className="flex w-full min-w-0 flex-wrap items-center gap-1.5 @2xl/main:w-auto">
                            {r.verdict && <SB map={VERDICT} v={r.verdict} />}
                            {r.quote_status && <SB map={QUOTE_STATUS} v={r.quote_status} />}
                            <SB map={RFQ_STATUS} v={r.status} />
                            <span className="num ml-auto min-w-24 text-right font-semibold">{won(r.supply_amount)}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                    <MoreRow shown={d.rfqs.length} total={t.rfqs} hint="전체는 견적·수주에서 거래처 이름으로 찾기" className="-mx-5 mt-2" />
                  </Section>
                  <Section primary title="주문">
                    <ul className="divide-y divide-line">
                      {d.orders.map((o) => (
                        <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[0.84rem]">
                          <span>
                            <CaseNo v={o.case_no} href={`/ax/orders/${o.id}`} /> <span className="text-ink-3">발주 {day(o.confirmed_at)} · 약속 {day(o.promised_date)}</span>
                          </span>
                          <span className="flex w-full min-w-0 flex-wrap items-center gap-2 @2xl/main:w-auto">
                            <Badge tone={ORDER_TONE[o.status]}>{ORDER_STATUS_LABEL[o.status as keyof typeof ORDER_STATUS_LABEL]}</Badge>
                            <span className="num ml-auto font-semibold">{won(o.supply_amount)}</span>
                            {d.canCost ? (
                              <span className={cx("num text-right text-[0.78rem] @2xl/main:w-28", o.actual_cost != null && o.supply_amount > 0 && (o.supply_amount - o.actual_cost) / o.supply_amount < 0.08 ? "text-bad" : "text-ink-3")}>
                                마진 {o.actual_cost == null ? `예상 ${pct(o.est_margin_rate ?? null)}` : pct((o.supply_amount - o.actual_cost) / o.supply_amount)}
                              </span>
                            ) : (
                              <GradeBadge g={o.margin_grade} />
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <MoreRow shown={d.orders.length} total={t.orders} hint="더 오래된 주문은 통합 검색에서" className="-mx-5 mt-2" />
                  </Section>
                  <Section title="청구·미수">
                    {d.invoices.length === 0 ? (
                      <p className="text-[0.84rem] text-ink-3">청구 기록이 없습니다.</p>
                    ) : (
                    <>
                      <ul className="divide-y divide-line">
                        {d.invoices.map((i) => (
                          <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[0.84rem]">
                            <span className="num">
                              {i.invoice_no} · 발행 {day(i.issued_on)} · 기한 {day(i.due_on)}
                            </span>
                            <span className="flex w-full items-center justify-between gap-2 @2xl/main:w-auto">
                              <span className="num">
                                {won(i.total)} {i.outstanding > 0 && <b className="text-warn">미수 {won(i.outstanding)}</b>}
                              </span>
                              <SB map={INVOICE_STATUS} v={i.status} />
                            </span>
                          </li>
                        ))}
                      </ul>
                      <MoreRow shown={d.invoices.length} total={t.invoices} hint="전체는 출하·매출 › 청구·입금에서 거래처 이름으로 찾기" className="-mx-5 mt-2" />
                    </>
                    )}
                  </Section>
                </>
              )}
              {tab === "crm" && (
                <>
                  <Section title="영업 활동" sub="후속 연락 예정이 있는 활동은 완료할 때까지 오늘의 업무·AX 코치에 나타납니다">
                    {d.activities.length === 0 ? (
                      <p className="text-[0.84rem] text-ink-3">기록이 없습니다.</p>
                    ) : (
                    <>
                      <ul className="divide-y divide-line">
                        {d.activities.map((a) => (
                          <li key={a.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5 text-[0.84rem]">
                            <span className="min-w-0">
                              <Badge>{CRM_KIND[a.kind] ?? a.kind}</Badge> {a.summary}
                              <span className="block text-[0.72rem] text-ink-3">
                                {dt(a.created_at)} · {a.owner_name ?? ""}
                                {a.case_no && ` · ${a.case_no}`}
                                {a.due_on && ` · 예정 ${day(a.due_on)}`}
                              </span>
                            </span>
                            {a.done_at ? (
                              <Badge tone="ok">완료</Badge>
                            ) : (
                              <CmdButton name="crm.complete" args={{ activityId: a.id, expectedVersion: a.version }} size="sm" done="완료로 표시했습니다.">
                                완료
                              </CmdButton>
                            )}
                          </li>
                        ))}
                      </ul>
                      <MoreRow shown={d.activities.length} total={t.activities} hint="할 일이 남은 활동부터 최근 순" className="-mx-5 mt-2" />
                    </>
                    )}
                  </Section>
                  <Section
                    title="문의"
                    right={
                      <CmdForm
                        name="inquiry.create"
                        title="문의 등록 (거래처에 보이는 대화)"
                        button="새 대화"
                        fixed={{ customerId: c.id }}
                        fields={[
                          { k: "subject", label: "제목", type: "text" },
                          { k: "body", label: "내용", type: "textarea" },
                          { k: "caseNo", label: "관련 사건번호 (선택)", type: "text", optional: true },
                        ]}
                        done="거래처 포털에 대화를 열었습니다."
                      />
                    }
                  >
                    {d.inquiries.length === 0 ? (
                      <p className="text-[0.84rem] text-ink-3">문의가 없습니다.</p>
                    ) : (
                    <>
                      <ul className="divide-y divide-line">
                        {d.inquiries.map((i) => (
                          <li key={i.id}>
                            <button type="button" onClick={() => setThread(i.id)} className="hov hov-row flex w-full items-center justify-between gap-2 py-2.5 text-left text-[0.84rem]">
                              <span className="truncate font-semibold">{i.subject}</span>
                              <InquiryStatus s={i.status} />
                            </button>
                          </li>
                        ))}
                      </ul>
                      <MoreRow shown={d.inquiries.length} total={t.inquiries} hint="오래된 문의는 위 통합 검색에서" className="-mx-5 mt-2" />
                    </>
                    )}
                  </Section>
                  <Section title="거래처 정보">
                    <KV cols={2} items={[["전화", c.phone || "—"], ["이메일", c.email || "—"], ["사업자번호", c.biz_no || "—"], ["주소", c.address || "—"], ["지체상금 조건", feeTerm(c.late_fee_pct) ?? "미입력 (모름)"], ["내부 메모", c.note || "—"]]} />
                  </Section>
                </>
              )}
              {tab === "accounts" && (
                <Section title="포털 계정" sub="이 거래처 직원이 견적 요청·발주·진행 확인을 직접 하도록 계정을 발급합니다" right={(me?.role === "ceo" || me?.role === "office") && <CreateMemberButton customerId={c.id} customerName={c.name} label="계정 발급" />}>
                  {d.accounts.length === 0 ? (
                    <p className="text-[0.84rem] text-ink-3">발급된 계정이 없습니다.</p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {d.accounts.map((a) => (
                        <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[0.84rem]">
                          <span className="min-w-0">
                            <b>{a.name}</b> {a.title} <span className="text-ink-3">· {a.email}</span>
                            <span className="block text-[0.72rem] text-ink-3">
                              최근 로그인 {a.last_login_at ? dt(a.last_login_at) : "없음"}
                              {a.must_change_password && " · 임시 비밀번호 사용 중"}
                            </span>
                          </span>
                          <span className="flex items-center gap-1">
                            {!a.active && <Badge>비활성</Badge>}
                            <ResetPasswordButton memberId={a.id} name={a.name} />
                            <CmdButton name="member.update" args={{ memberId: a.id, expectedVersion: a.version, active: !a.active }} size="sm" variant="ghost" done={a.active ? "계정을 비활성화했습니다 (로그인 해제)." : "계정을 다시 활성화했습니다."}>
                              {a.active ? "비활성화" : "활성화"}
                            </CmdButton>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Section>
              )}
            </div>
            {thread && (
              <Drawer open onClose={() => setThread(null)} title="문의">
                <InquiryThread id={thread} side="STAFF" />
              </Drawer>
            )}
          </div>
        );
      }}
    </Q>
  );
}
