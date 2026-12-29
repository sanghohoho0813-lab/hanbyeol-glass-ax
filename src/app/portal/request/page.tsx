"use client";
/** 거래처 견적 요청 — 제출 즉시 한별강화 내부 AX가 자동 접수·계산 (거래처에는 결과 견적만 보임) */
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { RfqForm, draftOfFix, lineOfKind, type FixSource } from "@/components/forms/RfqForm";
import { FIX_CHECK, FixCautions, FixChanges, FixHypothesis, type Offer } from "@/components/quote/FixOffer";
import { Q } from "@/components/common";
import { usePortal } from "@/components/shell/PortalShell";
import { useToast } from "@/components/ui/overlay";
import { Card, LinkButton, Notice } from "@/components/ui/ui";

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
  const fix = sp.get("fix");
  const { readOnly, href } = usePortal();
  const router = useRouter();
  const toast = useToast();
  if (readOnly) return <Notice tone="info" title="미리보기에서는 요청을 보낼 수 없습니다">거래처 계정으로 로그인한 사용자만 견적을 요청할 수 있습니다.</Notice>;
  if (fix) return <FixRequest rfqId={fix} />;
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

interface FixData {
  rfq: FixSource;
  offer: Offer | null;
  files: unknown[];
  followUp: { id: string; case_no: string } | null;
  today: string;
}

/** 제작 불가 회신에 함께 온 대안 사양으로 채워진 요청서 — 확인하고 고쳐서 보낸다 */
function FixRequest({ rfqId }: { rfqId: string }) {
  const q = useQuery<FixData>("portal.rfq", { rfqId });
  const { href } = usePortal();
  return (
    <Q q={q} rows={8}>
      {(d) =>
        d.offer ? (
          <FixRequestForm d={d} offer={d.offer} />
        ) : (
          <Notice tone="info" title="함께 받은 대안 사양이 없습니다">
            <LinkButton href={href("/portal/request")} className="mt-2">
              새 견적 요청 쓰기
            </LinkButton>
          </Notice>
        )
      }
    </Q>
  );
}

function FixRequestForm({ d, offer }: { d: FixData; offer: Offer }) {
  const { me } = useSession();
  const { href } = usePortal();
  const router = useRouter();
  const toast = useToast();
  const initial = useMemo(() => draftOfFix(d.rfq, offer.lines, d.today), [d, offer]);
  return (
    <div>
      <h1 className="mb-1 text-[1.5rem] font-extrabold tracking-tight">바꾼 사양으로 견적 요청</h1>
      <p className="mb-4 text-[0.86rem] text-ink-3">
        <span className="num font-semibold">{d.rfq.case_no}</span> 회신에서 받은 사양으로 채워 두었습니다. 확인하고 필요한 곳만 고쳐서 보내세요.
        {d.files.length > 0 && " 그때 첨부한 도면은 담당자가 함께 보므로 다시 붙이지 않아도 됩니다."}
      </p>
      {d.followUp && (
        <div className="mb-4">
          <Notice tone="warn" title={`이미 ${d.followUp.case_no}로 다시 요청하셨습니다`}>한 번 더 보내면 요청이 하나 더 만들어집니다.</Notice>
        </div>
      )}
      <Card className="mb-4 p-5" data-testid="fix-summary">
        <h2 className="mb-2 text-[1rem] font-bold">바뀐 내용</h2>
        <FixChanges changes={offer.changes} />
        <FixCautions items={offer.cautions} />
        <FixHypothesis show={offer.hypothesis} />
        <p className="mt-3 text-[0.8rem] text-ink-3">{FIX_CHECK}</p>
      </Card>
      <RfqForm
        internal={false}
        storageKey={`hb.draft.rfq.portal.${me?.id ?? "x"}.fix.${d.rfq.id}`}
        initial={initial}
        onDone={(id, caseNo) => {
          toast("ok", `요청 ${caseNo} 접수되었습니다.`);
          router.push(href(`/portal/rfq/${id}`));
        }}
      />
    </div>
  );
}
