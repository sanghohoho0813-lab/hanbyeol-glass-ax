"use client";
/** 작업지시서 출력 — 대표·사무실·생산 (금액 없음) */
import { use } from "react";
import { usePageCrumb } from "@/components/shell/crumb";
import { WorksheetDocView } from "@/components/docs/WorksheetDoc";

export default function WorksheetPrintPage({ params }: { params: Promise<{ planId: string }> }) {
  const { planId } = use(params);
  usePageCrumb("작업지시서");
  return <WorksheetDocView planId={planId} />;
}
