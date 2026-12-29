"use client";
/** 사무실 대리 입력: 전화·이메일·카카오톡·팩스로 받은 요청도 포털과 같은 형식·같은 자동 계산으로 (?fix= 제작 불가 회신의 대안 사양으로 채워서) */
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { useToast } from "@/components/ui/overlay";
import { Q } from "@/components/common";
import { RfqForm, draftOfFix, type FixSource } from "@/components/forms/RfqForm";
import { FIX_CHECK, FixCautions, FixChanges, type Offer } from "@/components/quote/FixOffer";
import { Card, Notice, PageHead } from "@/components/ui/ui";

export default function NewQuotePage() {
  return (
    <Suspense>
      <NewQuote />
    </Suspense>
  );
}

function NewQuote() {
  const { me } = useSession();
  const fix = useSearchParams().get("fix");
  if (me && me.role === "production") return <Notice tone="warn" title="권한이 없습니다">견적 요청 입력은 대표·사무실 직원만 할 수 있습니다.</Notice>;
  return (
    <div className="mx-auto max-w-5xl">
      <PageHead title={fix ? "바꾼 사양으로 요청 입력" : "견적 요청 입력"} sub="전화·이메일로 받은 요청을 입력하면 거래처 포털 요청과 똑같이 사건번호가 붙고 자동 계산됩니다. 입력 중 내용은 이 기기에 임시 보관됩니다." />
      {fix ? <FixForm rfqId={fix} /> : <Form storageKey="" />}
    </div>
  );
}

function Form({ storageKey, initial }: { storageKey: string; initial?: React.ComponentProps<typeof RfqForm>["initial"] }) {
  const { me } = useSession();
  const router = useRouter();
  const toast = useToast();
  return (
    <RfqForm
      internal
      storageKey={`hb.draft.rfq.internal.${me?.id ?? "x"}${storageKey}`}
      initial={initial}
      onDone={(id, caseNo) => {
        toast("ok", `${caseNo} 접수 — 견적을 자동 계산했습니다.`);
        router.push(`/ax/quotes/${id}`);
      }}
    />
  );
}

interface FixData {
  rfq: FixSource & { customer_id: string; offered_fix: Offer | null };
  today: string;
}

function FixForm({ rfqId }: { rfqId: string }) {
  const q = useQuery<FixData>("rfq.detail", { rfqId });
  return (
    <Q q={q} rows={8}>
      {(d) => (d.rfq.offered_fix ? <FixFormBody d={d} offer={d.rfq.offered_fix} /> : <Notice tone="info" title="함께 보낸 대안 사양이 없는 요청입니다">견적 화면에서 새로 입력해주세요.</Notice>)}
    </Q>
  );
}

function FixFormBody({ d, offer }: { d: FixData; offer: Offer }) {
  const initial = useMemo(() => draftOfFix({ ...d.rfq, customerId: d.rfq.customer_id }, offer.lines, d.today), [d, offer]);
  return (
    <>
      <Card className="mb-4 p-5" data-testid="fix-summary">
        <h2 className="mb-2 text-[1rem] font-bold">
          <span className="num">{d.rfq.case_no}</span> 회신에서 바꾼 내용
        </h2>
        <FixChanges changes={offer.changes} />
        <FixCautions items={offer.cautions} />
        <p className="mt-3 text-[0.8rem] text-ink-3">{FIX_CHECK}</p>
      </Card>
      <Form storageKey={`.fix.${d.rfq.id}`} initial={initial} />
    </>
  );
}
