"use client";
/** 견적서 출력 (내부) — 대표·사무실만 (서버가 판매가 권한 확인) */
import { use } from "react";
import { usePageCrumb } from "@/components/shell/crumb";
import { QuoteDocView } from "@/components/docs/TradeDocs";

export default function QuotePrintPage({ params }: { params: Promise<{ rfqId: string; quoteId: string }> }) {
  const { quoteId } = use(params);
  usePageCrumb("견적서");
  return <QuoteDocView quoteId={quoteId} qrPath={(id) => `/portal/rfq/${id}`} />;
}
