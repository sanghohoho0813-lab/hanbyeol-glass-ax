"use client";
/** 공개 홈 — 거래처가 하는 일(요청·견적 확인·발주·진행 확인)을 설명하고 로그인/등록 문의로 연결 */
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, CheckCircle2, ClipboardCheck, FileSearch, PackageCheck, Truck } from "lucide-react";
import { call } from "@/lib/client/api";
import { PublicShell, GlassIllustration } from "@/components/public/PublicShell";
import { Button, ErrorBox, Field, Input, LinkButton, Notice, Textarea } from "@/components/ui/ui";

const PRODUCTS = [
  { slug: "tempered", name: "강화유리", desc: "일반 판유리보다 강도를 높이고, 깨질 때 작은 알갱이로 부서지도록 열처리한 유리" },
  { slug: "heat-strengthened", name: "배강도유리", desc: "강화보다 완만하게 열처리해 평활도를 유지하며 강도를 높인 유리" },
  { slug: "laminated", name: "접합유리", desc: "두 장 이상의 유리 사이에 중간막(PVB·SGP)을 넣어 붙인 안전유리" },
];

const FLOW = [
  { icon: FileSearch, t: "견적 요청", d: "치수·수량·가공(연마·타공)을 입력하거나 도면을 올립니다." },
  { icon: ClipboardCheck, t: "견적 확인·발주", d: "금액·출하 가능일을 확인하고 수락하면 바로 발주 확정됩니다." },
  { icon: PackageCheck, t: "진행 확인", d: "생산 준비 → 생산 → 검사 → 출하 준비를 단계별로 봅니다." },
  { icon: Truck, t: "출하·인수", d: "출하 정보를 확인하고 인수 완료를 직접 기록할 수 있습니다." },
];

export default function Home() {
  return (
    <PublicShell>
      <section className="mx-auto grid max-w-6xl items-center gap-8 px-4 pb-14 pt-12 sm:px-6 md:grid-cols-[1.1fr_1fr] md:pt-20">
        <div className="rise">
          <p className="text-[0.82rem] font-bold tracking-wide text-[#a8542a]">㈜한별강화 거래처 플랫폼</p>
          <h1 className="mt-3 text-[2.1rem] font-extrabold leading-[1.2] tracking-tight sm:text-[2.6rem]">
            판유리 견적부터 출하까지,
            <br />
            전화 없이 한 화면에서
          </h1>
          <p className="mt-4 max-w-xl text-[1rem] leading-relaxed text-ink-2">등록된 거래처는 견적을 요청하고, 금액과 출하 가능일을 확인한 뒤 바로 발주할 수 있습니다. 주문 진행 단계와 출하 정보도 기록되는 대로 확인합니다.</p>
          <div className="mt-7 flex flex-wrap gap-2.5">
            <LinkButton href="/login" variant="primary" size="lg" icon={<ArrowRight size={18} />}>
              거래처 로그인
            </LinkButton>
            <LinkButton href="/#register" size="lg">
              신규 거래처 등록 문의
            </LinkButton>
          </div>
        </div>
        <div className="rise rise-2 rounded-[28px] border border-line bg-white p-4 shadow-[var(--shadow-lift)]">
          <GlassIllustration className="h-auto w-full" />
          <p className="px-2 pb-1 text-[0.7rem] text-ink-3">설명용 그림 · 실제 제품·시설 사진이 아닙니다</p>
        </div>
      </section>

      <section className="border-y border-line bg-white">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
          <h2 className="text-[1.35rem] font-extrabold">거래처가 할 수 있는 일</h2>
          <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {FLOW.map((f, i) => (
              <li key={f.t} className="rounded-2xl border border-line bg-surface-2 p-4">
                <div className="flex items-center gap-2">
                  <span className="num flex h-7 w-7 items-center justify-center rounded-full bg-ink text-[0.78rem] font-bold text-white">{i + 1}</span>
                  <f.icon size={19} className="text-[#a8542a]" aria-hidden />
                </div>
                <p className="mt-3 text-[0.98rem] font-bold">{f.t}</p>
                <p className="mt-1 text-[0.84rem] text-ink-2">{f.d}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6">
        <h2 className="text-[1.35rem] font-extrabold">가공 품목</h2>
        <div className="mt-6 grid gap-3 md:grid-cols-3">
          {PRODUCTS.map((p) => (
            <Link key={p.slug} href={`/products/${p.slug}`} className="hov hov-lift press group rounded-2xl border border-line bg-white p-5">
              <p className="text-[1.05rem] font-bold">{p.name}</p>
              <p className="mt-1.5 text-[0.86rem] text-ink-2">{p.desc}</p>
              <span className="mt-4 inline-flex items-center gap-1 text-[0.82rem] font-semibold text-[#a8542a]">
                가공 가능 범위 보기 <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>
      </section>

      <RegisterForm />
    </PublicShell>
  );
}

function RegisterForm() {
  const [f, setF] = useState({ companyName: "", contactName: "", phone: "", email: "", message: "", website: "" });
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy(true);
    try {
      await call("/api/public/lead", { json: { ...f, agree } });
      setDone(true);
    } catch (x) {
      setErr(x as Error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section id="register" className="border-t border-line bg-white">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-[1fr_1.2fr]">
        <div>
          <h2 className="text-[1.35rem] font-extrabold">신규 거래처 등록 문의</h2>
          <p className="mt-2 text-[0.92rem] text-ink-2">담당자가 확인 후 연락드리고, 거래처 계정(로그인)을 발급합니다. 계정이 발급되기 전에는 견적·주문 정보가 보이지 않습니다.</p>
          <ul className="mt-4 space-y-1.5 text-[0.84rem] text-ink-2">
            {["회사명·담당자·연락처만 있으면 됩니다", "수집 항목은 연락 목적 외에 쓰지 않습니다", "자동 입력(스팸) 방지 장치가 있습니다"].map((t) => (
              <li key={t} className="flex items-center gap-2">
                <CheckCircle2 size={16} className="text-ok" aria-hidden /> {t}
              </li>
            ))}
          </ul>
        </div>
        {done ? (
          <Notice tone="ok" title="문의가 접수되었습니다">
            담당자가 확인 후 연락드립니다. 감사합니다.
          </Notice>
        ) : (
          <form onSubmit={submit} className="space-y-3 rounded-2xl border border-line bg-surface-2 p-5" noValidate>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="회사명" required htmlFor="r-co">
                <Input id="r-co" value={f.companyName} onChange={set("companyName")} autoComplete="organization" />
              </Field>
              <Field label="담당자" required htmlFor="r-name">
                <Input id="r-name" value={f.contactName} onChange={set("contactName")} autoComplete="name" />
              </Field>
              <Field label="전화" htmlFor="r-phone" hint="전화 또는 이메일 중 하나는 필수">
                <Input id="r-phone" value={f.phone} onChange={set("phone")} inputMode="tel" autoComplete="tel" />
              </Field>
              <Field label="이메일" htmlFor="r-email">
                <Input id="r-email" type="email" value={f.email} onChange={set("email")} autoComplete="email" />
              </Field>
            </div>
            <Field label="문의 내용" htmlFor="r-msg">
              <Textarea id="r-msg" value={f.message} onChange={set("message")} placeholder="주요 품목·월 예상 물량 등" />
            </Field>
            <input type="text" tabIndex={-1} autoComplete="off" value={f.website} onChange={set("website")} className="absolute -left-[9999px] h-0 w-0 opacity-0" aria-hidden name="website" />
            <label className="flex items-start gap-2 text-[0.82rem] text-ink-2">
              <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 h-4 w-4" />
              개인정보(회사명·담당자·연락처) 수집·이용에 동의합니다. 목적: 거래처 등록 상담 · 보관: 상담 종료 후 1년
            </label>
            <ErrorBox error={err} />
            <Button type="submit" busy={busy} className="w-full">
              등록 문의 보내기
            </Button>
          </form>
        )}
      </div>
    </section>
  );
}
