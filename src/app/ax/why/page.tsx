"use client";
/** 왜 이 시스템인가 — 핵심 문제(가설) · 해결 구조 · 확인된 것/가설/미검증 구분 · 하지 않는 주장 (재무 수치 등 고객사 내부 정보는 표시하지 않음) */
import Link from "next/link";
import { ArrowRight, CircleDashed, CircleCheck, CircleHelp } from "lucide-react";
import { Badge, Card, PageHead } from "@/components/ui/ui";

const LOOP = [
  { t: "견적 요청", d: "포털·전화·이메일 요청이 같은 사건번호로 접수", href: "/ax/quotes" },
  { t: "수주 판단", d: "제조가능성(차단 규칙) · 원판 배치 · 원가 · 납기 · 통합 생산을 같은 엔진으로 계산", href: "/ax/quotes" },
  { t: "승인 스냅샷", d: "승인 시점 계산·설정 버전을 고정 — 나중에 설정이 바뀌어도 근거가 남음", href: "/ax/quotes" },
  { t: "생산계획", d: "재질별 묶음 배치 · 잔재 우선 · 강화로 적재 · 유한용량 일정", href: "/ax/production" },
  { t: "실적·검사", d: "재단 원판 LOT 소비 · 강화·접합 · 검사 불량 유형/원인 · 재작업", href: "/ax/quality" },
  { t: "출하·청구·입금", d: "출하·인수·청구·입금을 각각 다른 상태로", href: "/ax/finance" },
  { t: "원가 정산", d: "예상 원가 vs 실제 원가 — 차이가 쌓이면 원가 설정 보정 제안", href: "/ax/profit" },
  { t: "증거·코치", d: "판단·실행·결과를 Proof Event로 · 다음 행동을 AX 코치로", href: "/ax/evidence" },
];

const STATUS = [
  { s: "확인", tone: "ok" as const, icon: CircleCheck, items: ["판유리 가공(강화·배강도·접합) B2B 업종", "대표가 제공한 기업 분석 자료에서 수익성 개선이 과제로 제기됨 (수치는 이 화면에 싣지 않음)"] },
  { s: "가설", tone: "warn" as const, icon: CircleHelp, items: ["견적·생산·출하가 주문마다 반복되는 업무 구조 (주문 건수·흐름은 현장 확인 전)", "수익성 문제의 주원인이 '수주 전 원가·생산능력 근거 부족'이라는 점", "경험 단가 견적과 개별 생산 배치가 손실을 키운다는 점", "통합 생산·잔재 우선 배치로 원판 사용원가를 줄일 수 있다는 점"] },
  { s: "미검증", tone: "neutral" as const, icon: CircleDashed, items: ["실제 공장 설비 규격·원판 단가·가공 단가·불량률 (현재 데모 설정값)", "현재 재단 방식과 수율 (비교 기준은 계산상의 일반 방식)", "도입 후 KPI 변화 — 12주 실증 전에는 개선율을 말하지 않음"] },
];

export default function WhyPage() {
  return (
    <div className="mx-auto max-w-5xl">
      <PageHead kicker="HANBYEOL GLASS AX" title="왜 이 시스템인가" sub="해결하려는 문제·방법·검증 상태를 한 화면에 정리했습니다. 확인된 사실과 가설, 아직 검증하지 않은 것을 구분합니다." />
      <Card className="rise p-6" data-tour="why-constraint">
        <Badge tone="warn">핵심 문제 · 가설 (현장 확인 필요)</Badge>
        <p className="mt-3 text-[1.15rem] font-bold leading-relaxed">
          견적을 내는 시점에 대표와 견적 담당자가 <span className="bg-[linear-gradient(transparent_60%,#f6d7c4_60%)]">주문별 실제 제조원가와 현재 생산 여력을 계산할 근거가 없어</span>, 경험 단가로 가격과 납기를 약속하고 수익성이 낮은 주문과 비효율적인 생산 배치가 쌓인다.
        </p>
        <p className="mt-3 text-[0.9rem] text-ink-2">그래서 이 시스템의 중심은 &lsquo;생산 관리 화면&rsquo;이 아니라 <b>수주 이전에 제조가능성·원가·수익성·납기를 계산해 수주 조건을 정하는 것</b>입니다. 생산·품질·출하 기록은 그 판단이 맞았는지 확인하고 보정하는 데 쓰입니다.</p>
      </Card>

      <h2 className="mb-3 mt-8 text-[1.15rem] font-extrabold">같은 사건번호로 이어지는 폐쇄 루프</h2>
      <ol className="grid gap-2 sm:grid-cols-2">
        {LOOP.map((x, i) => (
          <li key={x.t}>
            <Link href={x.href} className="hov hov-lift press flex h-full items-start gap-3 rounded-2xl border border-line bg-surface p-4">
              <span className="num flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink text-[0.78rem] font-bold text-white">{i + 1}</span>
              <span className="min-w-0">
                <span className="flex items-center gap-1 font-bold">
                  {x.t} <ArrowRight size={14} className="text-ink-3" aria-hidden />
                </span>
                <span className="mt-0.5 block text-[0.82rem] text-ink-2">{x.d}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>

      <h2 className="mb-3 mt-8 text-[1.15rem] font-extrabold">무엇이 확인되었고 무엇이 가설인가</h2>
      <div className="grid gap-3 md:grid-cols-3">
        {STATUS.map((g) => (
          <Card key={g.s} className="p-4">
            <p className="flex items-center gap-1.5 font-bold">
              <g.icon size={18} aria-hidden /> <Badge tone={g.tone}>{g.s}</Badge>
            </p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[0.84rem] text-ink-2">
              {g.items.map((t) => (
                <li key={t}>{t}</li>
              ))}
            </ul>
          </Card>
        ))}
      </div>

      <h2 className="mb-3 mt-8 text-[1.15rem] font-extrabold">하지 않는 주장</h2>
      <Card className="p-5">
        <ul className="list-disc space-y-1.5 pl-5 text-[0.86rem] text-ink-2">
          <li>절단 최적화·잔재 관리·생산관리 자체는 LiSEC·Glaston 등 기존 솔루션에도 있는 기능이며, 이 시스템의 독자 혁신 기술이라고 주장하지 않습니다.</li>
          <li>차별화는 가설입니다: 여러 거래처 주문을 함께 분석한 결과를 <b>수주 이전 판단(가격·납기·통합 조건)</b>에 쓰고, 실제 생산 결과로 판단 조건을 보정하는 연결 구조.</li>
          <li>&lsquo;AI&rsquo;로 표시된 기능은 모두 규칙·최적화·통계 계산입니다. 학습된 AI 모델이나 외부 AI API는 쓰지 않습니다.</li>
          <li>데모 데이터·연습 기록·계산 시뮬레이션은 실증 성과가 아닙니다. Baseline이 없으면 개선율을 표시하지 않습니다.</li>
          <li>이 화면의 그림·데모 회사·거래처는 실제 한별강화의 시설·실적·거래처가 아닙니다.</li>
        </ul>
      </Card>

      <h2 className="mb-3 mt-8 text-[1.15rem] font-extrabold">이번 단계에서 만들지 않은 것</h2>
      <p className="text-[0.86rem] text-ink-2">설비 제어·센서 연동, 전자결제, 국세청 전자세금계산서 연동, 문자·알림톡 실발송, 학습형 AI, 네이티브 앱, 협력 제조 네트워크(3차), 다른 회사 판매용 솔루션(4차). 필요해지면 실증 결과를 보고 다음 단계에서 판단합니다.</p>
      <p className="mt-8 text-center text-[0.72rem] text-ink-3">Developed by 미래에이아이랩</p>
    </div>
  );
}
