"use client";
/** 거래처: 문의 — 한별강화 담당자와 대화 */
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { MessageSquare } from "lucide-react";
import { useQuery } from "@/lib/client/data";
import { dt } from "@/lib/client/format";
import { Q } from "@/components/common";
import { CmdForm } from "@/components/forms/CmdForm";
import { InquiryStatus, InquiryThread } from "@/components/inquiry/Inquiry";
import { ReadOnlyGuard } from "@/components/shell/PortalShell";
import { Drawer } from "@/components/ui/overlay";
import { Card, Empty } from "@/components/ui/ui";

export default function PortalInquiriesPage() {
  return (
    <Suspense>
      <Inquiries />
    </Suspense>
  );
}

function Inquiries() {
  const q = useQuery<{ id: string; subject: string; status: string; case_no: string | null; created_at: string; updated_at: string; replyBy: string | null }[]>("portal.inquiries", {});
  // 알림·검색에서 온 문의는 바로 연다
  const linked = useSearchParams().get("i");
  const [seen, setSeen] = useState(linked);
  const [open, setOpen] = useState<string | null>(linked);
  if (linked !== seen) {
    setSeen(linked);
    setOpen(linked);
  }
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-2">
        <h1 className="text-[1.5rem] font-extrabold tracking-tight">문의</h1>
        <ReadOnlyGuard>
          <CmdForm
            name="inquiry.create"
            title="새 문의"
            button="새 문의"
            variant="primary"
            size="md"
            fields={[
              { k: "subject", label: "제목", type: "text" },
              { k: "body", label: "내용", type: "textarea" },
              { k: "caseNo", label: "관련 주문·요청 번호 (선택)", type: "text", optional: true },
            ]}
            done="문의를 보냈습니다."
            testid="portal-inquiry-new"
          />
        </ReadOnlyGuard>
      </div>
      <Card>
        <Q q={q} rows={4}>
          {(rows) =>
            rows.length === 0 ? (
              <Empty title="문의 내역이 없습니다." icon={<MessageSquare size={28} />} />
            ) : (
              <ul className="divide-y divide-line">
                {rows.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => setOpen(r.id)} className="hov hov-row flex w-full items-center justify-between gap-2 px-4 py-3 text-left">
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{r.subject}</span>
                        <span className="block text-[0.74rem] text-ink-3">
                          {r.case_no && `${r.case_no} · `}
                          {dt(r.updated_at)}
                          {r.replyBy && ` · 답변 예정 ${dt(r.replyBy)}`}
                        </span>
                      </span>
                      <InquiryStatus s={r.status} />
                    </button>
                  </li>
                ))}
              </ul>
            )
          }
        </Q>
      </Card>
      {open && (
        <Drawer open onClose={() => setOpen(null)} title="문의">
          <InquiryThread id={open} side="CUSTOMER" />
        </Drawer>
      )}
    </div>
  );
}
