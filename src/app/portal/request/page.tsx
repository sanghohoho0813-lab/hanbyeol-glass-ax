"use client";
/** 거래처 견적 요청 — 제출 즉시 한별강화 내부 AX가 자동 접수·계산 (거래처에는 결과 견적만 보임) */
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useSession } from "@/lib/client/session";
import { RfqForm, lineOfKind } from "@/components/forms/RfqForm";
import { usePortal } from "@/components/shell/PortalShell";
import { useToast } from "@/components/ui/overlay";
import { Notice } from "@/components/ui/ui";

export default function PortalRequestPage() {
  return (
    <Suspense>
      <PortalRequest />
    </Suspense>
  );
}

const KINDS = ["TEMPERED", "HEAT_STRENGTHENED", "LAMINATED"] as const;

function PortalRequest() {
  const { me } = useSession();
  const sp = useSearchParams();
  const kindParam = sp.get("kind");
  const kind = KINDS.find((k) => k === kindParam);
  const { readOnly, href } = usePortal();
  const router = useRouter();
  const toast = useToast();
  if (readOnly) return <Notice tone="info" title="미리보기에서는 요청을 보낼 수 없습니다">거래처 계정으로 로그인한 사용자만 견적을 요청할 수 있습니다.</Notice>;
  return (
    <div>
      <h1 className="mb-1 text-[1.5rem] font-extrabold tracking-tight">견적 요청</h1>
      <p className="mb-4 text-[0.86rem] text-ink-3">치수·수량·가공을 입력하면 담당자가 확인해 견적(금액·출하 가능일)을 보내드립니다. 작성 중인 내용은 이 기기에 임시 저장됩니다.</p>
      <RfqForm
        internal={false}
        storageKey={`hb.draft.rfq.portal.${me?.id ?? "x"}`}
        initial={kind ? { lines: [lineOfKind(kind)] } : undefined}
        onDone={(id, caseNo) => {
          toast("ok", `요청 ${caseNo} 접수되었습니다.`);
          router.push(href(`/portal/rfq/${id}`));
        }}
      />
    </div>
  );
}
