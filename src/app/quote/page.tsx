"use client";
/** 공개: 견적 요청 안내 — 등록 거래처는 포털에서 직접, 신규는 등록 문의 */
import { ClipboardList, FileText, Ruler } from "lucide-react";
import { PublicShell } from "@/components/public/PublicShell";
import { LinkButton } from "@/components/ui/ui";

const NEED = [
  { icon: Ruler, t: "치수·수량", d: "완성 치수(가로×세로 mm)와 품목별 장수" },
  { icon: ClipboardList, t: "사양", d: "강화·배강도·접합 · 두께와 유리 종류 · 가장자리 가공 · 타공 위치" },
  { icon: FileText, t: "현장·납기", d: "현장명·납품지 · 희망 출하일 · 도면(PDF·DWG·사진)" },
];

export default function QuoteGuidePage() {
  return (
    <PublicShell>
      <section className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
        <h1 className="text-[2rem] font-extrabold tracking-tight">견적 요청 방법</h1>
        <p className="mt-3 text-[1rem] text-ink-2">등록된 거래처는 포털에서 직접 요청하면 금액·출하 가능일을 같은 화면에서 확인하고 바로 발주할 수 있습니다.</p>
        <ul className="mt-8 grid gap-3 sm:grid-cols-3">
          {NEED.map((n) => (
            <li key={n.t} className="rounded-2xl border border-line bg-white p-5">
              <n.icon size={22} className="text-[#a8542a]" aria-hidden />
              <p className="mt-2 font-bold">{n.t}</p>
              <p className="mt-1 text-[0.84rem] text-ink-2">{n.d}</p>
            </li>
          ))}
        </ul>
        <div className="mt-8 flex flex-wrap gap-2">
          <LinkButton href="/login?next=/portal/request" variant="primary" size="lg">
            거래처 로그인 후 요청
          </LinkButton>
          <LinkButton href="/#register" size="lg">
            처음 거래 — 등록 문의
          </LinkButton>
        </div>
        <p className="mt-6 text-[0.8rem] text-ink-3">안전·제조 기준에 맞지 않는 사양(예: 강화 후 타공, 너무 가까운 구멍 위치, 가공 한계를 넘는 크기)은 견적 단계에서 &lsquo;제작 불가&rsquo;와 사유, 가능한 대안을 함께 안내합니다.</p>
      </section>
    </PublicShell>
  );
}
