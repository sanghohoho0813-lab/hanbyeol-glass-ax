"use client";
/** 문의 — 내부 목록 · 대화(거래처·내부 공용) · 답변/종료 */
import { useState } from "react";
import { MessageSquare, Send } from "lucide-react";
import { useCommand, useQuery } from "@/lib/client/data";
import { dt } from "@/lib/client/format";
import { DueBadge, Q } from "@/components/common";
import { Drawer } from "@/components/ui/overlay";
import { Badge, Button, Card, Empty, ErrorBox, Tabs, Textarea, Toggle, cx } from "@/components/ui/ui";
import { AiButton } from "@/components/ai/AiAction";

const ST: Record<string, [string, "warn" | "info" | "neutral" | "ok"]> = { OPEN: ["답변 대기", "warn"], ANSWERED: ["답변함", "info"], CLOSED: ["종료", "neutral"] };

export function InquiryStatus({ s }: { s: string }) {
  const [t, tone] = ST[s] ?? [s, "neutral"];
  return <Badge tone={tone}>{t}</Badge>;
}

export function InquiryList({ initialOpen }: { initialOpen?: string | null }) {
  const [st, setSt] = useState<"OPEN" | "all">("OPEN");
  const q = useQuery<{ id: string; subject: string; status: string; case_no: string | null; created_at: string; updated_at: string; customer_name: string; assignee_name: string | null; reply_due_at: string | null; due_state: string }[]>("inquiry.list", { status: st === "OPEN" ? "OPEN" : undefined });
  const [open, setOpen] = useState<string | null>(initialOpen ?? null);
  return (
    <Card>
      <div className="flex items-center justify-between gap-2 px-5 pt-4">
        <h2 className="text-[1.02rem] font-bold">거래처 문의</h2>
        <Tabs value={st} onChange={setSt} items={[{ id: "OPEN", label: "답변 대기" }, { id: "all", label: "전체" }]} />
      </div>
      <Q q={q} rows={4}>
        {(rows) =>
          rows.length === 0 ? (
            <Empty title="문의가 없습니다." icon={<MessageSquare size={28} />} />
          ) : (
            <ul className="mt-2 divide-y divide-line">
              {rows.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => setOpen(r.id)} className="hov hov-row flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-5 py-3 text-left" data-testid="inquiry-row">
                    <span className="min-w-0 flex-[1_1_15rem]">
                      <span className="block @2xl/main:truncate text-[0.9rem] font-semibold">{r.subject}</span>
                      <span className="block text-[0.74rem] text-ink-3">
                        {r.customer_name} {r.case_no && `· ${r.case_no}`} · {dt(r.updated_at)} · 담당 {r.assignee_name ?? "미지정"}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                      <DueBadge at={r.reply_due_at} state={r.due_state} />
                      <InquiryStatus s={r.status} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )
        }
      </Q>
      {open && (
        <Drawer open onClose={() => setOpen(null)} title="문의">
          <InquiryThread id={open} side="STAFF" />
        </Drawer>
      )}
    </Card>
  );
}

export function InquiryThread({ id, side }: { id: string; side: "STAFF" | "CUSTOMER" }) {
  const q = useQuery<{ inquiry: { id: string; subject: string; status: string; case_no: string | null; created_at: string; customer_name: string }; messages: { id: string; author_side: string; body: string; created_at: string; author_name: string | null }[] }>("inquiry.thread", { inquiryId: id });
  const cmd = useCommand();
  const [body, setBody] = useState("");
  const [close, setClose] = useState(false);
  async function send() {
    const r = await cmd.run("inquiry.reply", { inquiryId: id, body, close });
    if (r) {
      setBody("");
      setClose(false);
    }
  }
  return (
    <div className="flex h-full flex-col">
      <Q q={q} rows={4}>
        {(d) => (
          <>
            <div className="border-b border-line px-4 py-3">
              <p className="font-bold">{d.inquiry.subject}</p>
              <p className="text-[0.74rem] text-ink-3">
                {side === "STAFF" && `${d.inquiry.customer_name} · `}
                {d.inquiry.case_no && `${d.inquiry.case_no} · `}
                {dt(d.inquiry.created_at)} · <InquiryStatus s={d.inquiry.status} />
              </p>
            </div>
            <ol className="flex-1 space-y-3 overflow-y-auto px-4 py-3" data-testid="inquiry-thread">
              {d.messages.map((m) => {
                const mine = m.author_side === side;
                return (
                  <li key={m.id} className={cx("flex", mine ? "justify-end" : "justify-start")}>
                    <div className={cx("max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[0.86rem]", mine ? "bg-ink text-white" : "bg-[#eef0f3] text-ink")}>
                      <p className="whitespace-pre-wrap break-words">{m.body}</p>
                      <p className={cx("mt-1 text-[0.68rem]", mine ? "text-white/70" : "text-ink-3")}>
                        {m.author_side === "STAFF" ? "한별강화" : "거래처"}
                        {m.author_name && ` · ${m.author_name}`} · {dt(m.created_at)}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
            {d.inquiry.status !== "CLOSED" ? (
              <div className="safe-b space-y-2 border-t border-line bg-surface px-4 pt-3">
                {side === "STAFF" && (
                  <div className="flex justify-end">
                    <AiButton actionId="INQUIRY_REPLY_DRAFT" targetId={id} size="sm" onApplyDraft={(t) => setBody(t)} />
                  </div>
                )}
                <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder={side === "STAFF" ? "답변 입력" : "추가 문의 입력"} maxLength={4000} aria-label="메시지" data-testid="inquiry-body" />
                <div className="flex items-center justify-between gap-2">
                  {side === "STAFF" ? <Toggle checked={close} onChange={setClose} label="답변하고 종료" id={`close-${id}`} /> : <span />}
                  <Button size="sm" icon={<Send size={14} />} busy={cmd.busy} disabled={!body.trim()} onClick={send} data-testid="inquiry-send">
                    보내기
                  </Button>
                </div>
                <ErrorBox error={cmd.error} />
              </div>
            ) : (
              <p className="border-t border-line px-4 py-3 text-[0.82rem] text-ink-3">종료된 문의입니다. 새 문의를 남겨주세요.</p>
            )}
          </>
        )}
      </Q>
    </div>
  );
}
