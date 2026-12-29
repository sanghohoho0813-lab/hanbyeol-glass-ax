"use client";
/**
 * 거래처 포털 · 가공 품목 (판매 품목을 먼저 보여준다)
 * - 품목 설명은 일반적인 판유리 가공 지식 · 가공 가능 범위(두께·크기)는 현재 제조조건에서 읽는다 (공개 범위만 · 원가·단가 없음)
 * - 제조조건이 공장 확인 전이면 "데모 설정값(가설)"로 표시한다
 * - 사진은 참고 이미지(이미지 생성 시안)이며 한별강화의 실제 제품·시설 사진이 아니다 — 화면에 "참고 이미지" 표시
 */
import { useEffect, useState } from "react";
import { ArrowRight, Sparkles } from "lucide-react";
import { call } from "@/lib/client/api";
import { PRODUCT_USES } from "@/lib/shared/aiRegistry";
import { AiResultModal, useAi } from "@/components/ai/AiAction";
import { PortalLink, usePortal } from "@/components/shell/PortalShell";
import { Badge, Button, Field, Input, Select, cx } from "@/components/ui/ui";

export type ProductKind = "TEMPERED" | "HEAT_STRENGTHENED" | "LAMINATED";

export const PORTAL_PRODUCTS: { kind: ProductKind; slug: string; name: string; short: string; uses: string[]; capKey: string; thickKey: string }[] = [
  { kind: "TEMPERED", slug: "tempered", name: "강화유리", short: "고온 가열 후 급랭해 강도를 높인 유리 · 깨지면 작은 알갱이로 부서집니다", uses: ["창호", "출입문·샤워부스", "가구·인테리어"], capKey: "TEMPER", thickKey: "TEMPER" },
  { kind: "HEAT_STRENGTHENED", slug: "heat-strengthened", name: "배강도유리", short: "강화보다 천천히 식혀 평활도를 지키며 강도를 높인 유리", uses: ["커튼월·외장", "접합유리 원판"], capKey: "HS", thickKey: "HS" },
  { kind: "LAMINATED", slug: "laminated", name: "접합유리", short: "유리 사이에 PVB·SGP 중간막을 넣어 붙인 유리 · 파손 시 파편이 중간막에 붙어 흩어짐을 줄입니다", uses: ["난간", "천장·지붕", "방범"], capKey: "LAMINATED", thickKey: "LAMINATE_PLY" },
];

interface Cap {
  status: string;
  version: number;
  thickness: Record<string, number[]>;
  sizeLimits: Record<string, { maxShortMm: number; maxLongMm: number }>;
  laminating: { maxLayers: number };
}

/**
 * 품목 사진 — 대표가 제공한 참고 이미지 (이미지 생성 시안 · 한별강화 실제 생산품·시설 촬영 아님)
 * 화면에 "참고 이미지"를 항상 함께 표시한다 (CLAUDE.md §5 · 참고 이미지를 실제 시설·실적처럼 표시 금지)
 */
function ProductPhoto({ slug, name, small }: { slug: string; name: string; small?: boolean }) {
  return (
    <figure className={cx("relative shrink-0 overflow-hidden bg-[#e9ebee]", small ? "aspect-[4/3] w-24 rounded-xl" : "aspect-[16/9] w-full rounded-[14px]")} data-testid={`portal-product-photo-${slug}`}>
      <img
        src={`/products/${slug}-480.webp`}
        srcSet={`/products/${slug}-480.webp 480w, /products/${slug}-960.webp 960w`}
        sizes={small ? "96px" : "(min-width: 1024px) 360px, 100vw"}
        alt={`${name} 참고 이미지 (실제 생산품 촬영 아님)`}
        width={small ? 96 : 480}
        height={small ? 72 : 270}
        loading="lazy"
        decoding="async"
        className="h-full w-full object-cover"
      />
      {!small && <figcaption className="absolute bottom-2 left-2 rounded-full bg-black/55 px-2 py-0.5 text-[0.68rem] font-semibold text-white">참고 이미지</figcaption>}
    </figure>
  );
}

export function ProductCatalog({ compact }: { compact?: boolean }) {
  const { readOnly } = usePortal();
  const [cap, setCap] = useState<Cap | null>(null);
  useEffect(() => {
    call<{ capabilities: Cap | null }>("/api/public/capabilities")
      .then((r) => setCap(r.capabilities))
      .catch(() => setCap(null));
  }, []);
  const hypothesis = cap && cap.status !== "CONFIRMED";
  return (
    <section aria-label="가공 품목" data-testid="portal-products">
      <div className="mb-2.5 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2 className="text-[1.15rem] font-extrabold tracking-tight">가공 품목</h2>
          <p className="text-[0.8rem] text-ink-3">품목을 고르면 그 품목으로 견적 요청서가 열립니다. 사진은 참고 이미지이며 실제 생산품 촬영이 아닙니다.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {hypothesis && (
            <Badge tone="warn" className="shrink-0">
              가공 범위: 데모 설정값(가설) v{cap?.version}
            </Badge>
          )}
          {!readOnly && <ProductFinder />}
        </div>
      </div>
      <ul className={cx("grid gap-3", compact ? "@2xl/main:grid-cols-3" : "@3xl/main:grid-cols-3")}>
        {PORTAL_PRODUCTS.map((p) => {
          const lim = cap?.sizeLimits[p.capKey];
          const th = cap?.thickness[p.thickKey];
          return (
            <li key={p.kind} className="flex flex-col rounded-[var(--radius-card)] border border-line bg-surface p-4" data-testid={`portal-product-${p.slug}`}>
              {!compact && <ProductPhoto slug={p.slug} name={p.name} />}
              {compact ? (
                <div className="flex items-start gap-3">
                  <ProductPhoto slug={p.slug} name={p.name} small />
                  <div className="min-w-0">
                    <p className="text-[1.05rem] font-extrabold">{p.name}</p>
                    <p className="mt-0.5 line-clamp-2 text-[0.8rem] text-ink-2">{p.short}</p>
                    <p className="num mt-1 text-[0.76rem] font-semibold text-ink-3">
                      두께 {th?.length ? `${th.join("·")}mm` : "—"} · 최대 {lim ? `${lim.maxShortMm.toLocaleString()}×${lim.maxLongMm.toLocaleString()}mm` : "—"}
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <p className="mt-3 text-[1.05rem] font-extrabold">{p.name}</p>
                  <p className="mt-1 text-[0.82rem] text-ink-2">{p.short}</p>
                </>
              )}
              {!compact && (
                <>
                  <dl className="mt-2.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[0.78rem]">
                    <dt className="text-ink-3">두께</dt>
                    <dd className="num font-semibold text-ink-2">{th?.length ? `${th.join(" · ")}mm${p.kind === "LAMINATED" ? " (판별)" : ""}` : "—"}</dd>
                    <dt className="text-ink-3">최대 크기</dt>
                    <dd className="num font-semibold text-ink-2">{lim ? `${lim.maxShortMm.toLocaleString()} × ${lim.maxLongMm.toLocaleString()}mm` : "—"}</dd>
                    {p.kind === "LAMINATED" && cap && (
                      <>
                        <dt className="text-ink-3">겹 수</dt>
                        <dd className="font-semibold text-ink-2">최대 {cap.laminating.maxLayers}장</dd>
                      </>
                    )}
                  </dl>
                  <p className="mt-2 flex flex-wrap gap-1">
                    {p.uses.map((u) => (
                      <span key={u} className="rounded-full bg-surface-2 px-2 py-0.5 text-[0.72rem] font-semibold text-ink-3">
                        {u}
                      </span>
                    ))}
                  </p>
                </>
              )}
              <div className="mt-auto pt-3">
                {readOnly ? (
                  <span className="text-[0.76rem] text-ink-3">미리보기에서는 요청할 수 없습니다</span>
                ) : (
                  <PortalLink href={`/portal/request?kind=${p.kind}`} className="hov press inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-cta px-4 text-[0.88rem] font-bold text-white" testid={`portal-request-${p.slug}`}>
                    {p.name} 견적 요청 <ArrowRight size={16} aria-hidden />
                  </PortalLink>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** AI 품목 찾기 — 용도·크기를 넣으면 맞는 품목과 가공 범위 확인 (규칙 기반 · 원가 정보 없음) */
function ProductFinder() {
  const [open, setOpen] = useState(false);
  const [use, setUse] = useState<string>("RAILING");
  const [w, setW] = useState("");
  const [h, setH] = useState("");
  const ai = useAi("PORTAL_PRODUCT_FINDER");
  const run = () => void ai.run(undefined, { use, widthMm: Number(w) || undefined, heightMm: Number(h) || undefined });
  return (
    <>
      <button
        type="button"
        onClick={() => {
          ai.reset();
          setOpen(true);
        }}
        className="hov press inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-ai px-3.5 text-[0.84rem] font-bold text-white hover:bg-ai-strong"
        data-testid="ai-PORTAL_PRODUCT_FINDER"
      >
        <Sparkles size={16} aria-hidden /> AI 품목 찾기
      </button>
      <AiResultModal open={open} onClose={() => setOpen(false)} actionId="PORTAL_PRODUCT_FINDER" ai={ai} onRetry={run}>
        <form
          className="mb-4 grid gap-3 sm:grid-cols-[1.4fr_1fr_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault();
            run();
          }}
        >
          <Field label="어디에 쓰나요?" htmlFor="pf-use">
            <Select id="pf-use" value={use} onChange={(e) => setUse(e.target.value)} data-testid="pf-use">
              {PRODUCT_USES.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="가로 (mm)" htmlFor="pf-w">
            <Input id="pf-w" type="search" inputMode="numeric" value={w} onChange={(e) => setW(e.target.value.replace(/\D/g, ""))} placeholder="선택" data-testid="pf-w" />
          </Field>
          <Field label="세로 (mm)" htmlFor="pf-h">
            <Input id="pf-h" type="search" inputMode="numeric" value={h} onChange={(e) => setH(e.target.value.replace(/\D/g, ""))} placeholder="선택" data-testid="pf-h" />
          </Field>
          <Button type="submit" busy={ai.busy} data-testid="pf-run">
            찾기
          </Button>
        </form>
      </AiResultModal>
    </>
  );
}
