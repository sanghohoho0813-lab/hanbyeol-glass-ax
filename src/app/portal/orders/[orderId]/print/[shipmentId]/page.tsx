"use client";
/** 거래처: 거래명세서 인쇄·PDF 저장 — 출발한 자기 출하만 (서버·DB에서 차단) */
import { use } from "react";
import { StatementDocView } from "@/components/docs/TradeDocs";

export default function PortalStatementPrintPage({ params }: { params: Promise<{ orderId: string; shipmentId: string }> }) {
  const { shipmentId } = use(params);
  return <StatementDocView shipmentId={shipmentId} portal />;
}
