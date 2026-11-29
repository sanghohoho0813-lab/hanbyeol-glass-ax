"use client";
/** 사무실 대리 입력: 전화·이메일·카카오톡·팩스로 받은 요청도 포털과 같은 형식·같은 자동 계산으로 */
import { useRouter } from "next/navigation";
import { useSession } from "@/lib/client/session";
import { useToast } from "@/components/ui/overlay";
import { RfqForm } from "@/components/forms/RfqForm";
import { Notice, PageHead } from "@/components/ui/ui";

export default function NewQuotePage() {
  const { me } = useSession();
  const router = useRouter();
  const toast = useToast();
  if (me && me.role === "production") return <Notice tone="warn" title="권한이 없습니다">견적 요청 입력은 대표·사무실 직원만 할 수 있습니다.</Notice>;
  return (
    <div className="mx-auto max-w-5xl">
      <PageHead title="견적 요청 입력" sub="전화·이메일로 받은 요청을 입력하면 거래처 포털 요청과 똑같이 사건번호가 붙고 자동 계산됩니다. 입력 중 내용은 이 기기에 임시 보관됩니다." />
      <RfqForm
        internal
        storageKey={`hb.draft.rfq.internal.${me?.id ?? "x"}`}
        onDone={(id, caseNo) => {
          toast("ok", `${caseNo} 접수 — 견적을 자동 계산했습니다.`);
          router.push(`/ax/quotes/${id}`);
        }}
      />
    </div>
  );
}
