"use client";
/** 거래명세서 출력 (대표·사무실) · 생산 담당에게는 금액 없는 출고증 (서버가 결정) */
import { use } from "react";
import { usePageCrumb } from "@/components/shell/crumb";
import { StatementDocView } from "@/components/docs/TradeDocs";

export default function StatementPrintPage({ params }: { params: Promise<{ shipmentId: string }> }) {
  const { shipmentId } = use(params);
  usePageCrumb("거래명세서 · 출고증");
  return <StatementDocView shipmentId={shipmentId} />;
}
