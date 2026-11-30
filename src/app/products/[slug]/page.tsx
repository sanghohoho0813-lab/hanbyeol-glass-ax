"use client";
/** 공개: 품목별 가공 범위 — 현재 제조조건에서 가져온 두께·크기 한계 (확인 상태 함께 표시) */
import Link from "next/link";
import { notFound } from "next/navigation";
import { use, useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { call } from "@/lib/client/api";
import { PublicShell } from "@/components/public/PublicShell";
import { LinkButton, Notice, Skeleton, cx } from "@/components/ui/ui";

const P = {
  tempered: { name: "강화유리", key: "TEMPER", thick: "TEMPER", desc: "판유리를 고온으로 가열한 뒤 급랭해 강도를 높인 유리입니다. 깨지면 작은 알갱이로 부서져 날카로운 파편 위험을 줄입니다.", uses: ["창호", "출입문·샤워부스", "난간(접합과 함께)", "가구·인테리어"], note: "강화 후에는 자르거나 구멍을 낼 수 없습니다. 모든 가공(재단·연마·타공)은 강화 전에 끝냅니다." },
  "heat-strengthened": { name: "배강도유리", key: "HS", thick: "HS", desc: "강화보다 천천히 식혀 일반 유리의 약 2배 강도를 얻고, 평활도(뒤틀림)를 상대적으로 잘 유지합니다.", uses: ["커튼월·외장", "접합유리 원판"], note: "강화유리처럼 알갱이로 부서지지 않으므로 안전유리가 필요한 곳은 접합과 함께 씁니다." },
  laminated: { name: "접합유리", key: "LAMINATED", thick: "LAMINATE_PLY", desc: "두 장 이상의 유리 사이에 PVB·SGP 중간막을 넣어 붙인 유리입니다. 깨져도 중간막이 파편을 잡아 줍니다.", uses: ["난간", "천장·지붕", "방범·방음"], note: "각 판의 열처리(강화·배강도·일반)와 중간막 종류를 견적 요청 때 선택합니다." },
} as const;

interface Cap {
  status: string;
  version: number;
  thickness: Record<string, number[]>;
  sizeLimits: Record<string, { minShortMm: number; minLongMm: number; maxShortMm: number; maxLongMm: number }>;
  laminating: { maxLayers: number };
}

export default function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  const p = P[slug as keyof typeof P];
  const [cap, setCap] = useState<Cap | null | undefined>(undefined);
  useEffect(() => {
    call<{ capabilities: Cap | null }>("/api/public/capabilities")
      .then((r) => setCap(r.capabilities))
      .catch(() => setCap(null));
  }, []);
  if (!p) notFound();
  const lim = cap?.sizeLimits[p.key];
  return (
    <PublicShell>
      <section className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <nav className="mb-6 flex flex-wrap gap-2 text-[0.84rem]" aria-label="품목">
          {Object.entries(P).map(([k, v]) => (
            <Link key={k} href={`/products/${k}`} className={cx("hov rounded-full border px-3 py-1.5 font-semibold", k === slug ? "border-ink bg-ink text-white" : "border-line bg-white text-ink-2 hover:border-ink-3")}>
              {v.name}
            </Link>
          ))}
        </nav>
        <div className="grid gap-8 md:grid-cols-[1.2fr_1fr]">
          <div>
            <h1 className="text-[2rem] font-extrabold tracking-tight">{p.name}</h1>
            <p className="mt-3 text-[1rem] leading-relaxed text-ink-2">{p.desc}</p>
            <h2 className="mt-6 text-[1rem] font-bold">주요 용도</h2>
            <ul className="mt-2 flex flex-wrap gap-2">
              {p.uses.map((u) => (
                <li key={u} className="rounded-full bg-[#f1f2f4] px-3 py-1 text-[0.84rem]">
                  {u}
                </li>
              ))}
            </ul>
            <p className="mt-4 text-[0.86rem] text-ink-3">{p.note}</p>
          </div>
          <div className="rounded-[24px] border border-line bg-white p-5">
            <h2 className="text-[1rem] font-bold">가공 가능 범위</h2>
            {cap === undefined ? (
              <div className="mt-3 space-y-2">
                <Skeleton h={18} />
                <Skeleton h={18} w="70%" />
              </div>
            ) : !cap || !lim ? (
              <p className="mt-2 text-[0.86rem] text-ink-3">현재 범위를 불러오지 못했습니다. 견적 요청 시 확인해 드립니다.</p>
            ) : (
              <dl className="mt-3 space-y-2 text-[0.9rem]">
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-3">두께</dt>
                  <dd className="font-semibold">{cap.thickness[p.thick]?.join(" · ")}mm</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-3">최대 크기</dt>
                  <dd className="num font-semibold">
                    {lim.maxLongMm} × {lim.maxShortMm}mm
                  </dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt className="text-ink-3">최소 크기</dt>
                  <dd className="num font-semibold">
                    {lim.minLongMm} × {lim.minShortMm}mm
                  </dd>
                </div>
                {p.key === "LAMINATED" && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-3">최대 접합 장수</dt>
                    <dd className="font-semibold">{cap.laminating.maxLayers}장</dd>
                  </div>
                )}
              </dl>
            )}
            {cap && cap.status !== "CONFIRMED" && (
              <div className="mt-4">
                <Notice tone="warn">표시된 범위는 확인 전 기본 설정값입니다. 실제 가능 여부는 견적 요청 시 사양별로 계산해 알려드립니다.</Notice>
              </div>
            )}
            <LinkButton href="/quote" variant="primary" className="mt-4 w-full" icon={<ArrowRight size={17} />}>
              견적 요청 방법
            </LinkButton>
          </div>
        </div>
        <div className="mt-10 rounded-[24px] border border-line bg-white p-4">
          {/* 대표 제공 참고 이미지 (이미지 생성 시안) — 한별강화 실제 생산품·시설 촬영 아님 */}
          <img
            src={`/products/${slug}-960.webp`}
            srcSet={`/products/${slug}-480.webp 480w, /products/${slug}-960.webp 960w`}
            sizes="(min-width: 768px) 640px, 100vw"
            alt={`${p.name} 참고 이미지 (실제 생산품 촬영 아님)`}
            width={960}
            height={540}
            loading="lazy"
            className="mx-auto aspect-[16/9] h-auto w-full max-w-2xl rounded-[18px] object-cover"
            data-testid="product-photo"
          />
          <p className="mt-2 text-center text-[0.7rem] text-ink-3">참고 이미지 · 실제 생산품 촬영이 아닙니다</p>
        </div>
      </section>
    </PublicShell>
  );
}
