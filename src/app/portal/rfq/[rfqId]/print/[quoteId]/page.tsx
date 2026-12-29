"use client";
/** 거래처: 견적서 인쇄·PDF 저장 (사내 결재용) — 발송된 자기 견적만 (서버·DB에서 차단) */
import { use } from "react";
import { QuoteDocView } from "@/components/docs/TradeDocs";

export default function PortalQuotePrintPage({ params }: { params: Promise<{ rfqId: string; quoteId: string }> }) {
  const { quoteId } = use(params);
  return <QuoteDocView quoteId={quoteId} portal qrPath={(id) => `/portal/rfq/${id}`} />;
}
