"use client";
/**
 * 주문 첨부 — 도면·주문 자료·검사 사진·출하 서류를 한 곳에서
 * - 목록은 서버(DB 행 보안)가 역할별로 거른 것 (거래처: '거래처 공유'만 · 영업·생산: '대표 전용' 제외)
 * - 공유 링크: 10분 만료 · 열 때 발급자 권한을 다시 확인 · 모든 내려받기 기록
 */
import { useRef, useState } from "react";
import { Download, Link2, Paperclip, Trash2 } from "lucide-react";
import { ApiError, call } from "@/lib/client/api";
import { invalidateAll, useCommand, useQuery } from "@/lib/client/data";
import { dt } from "@/lib/client/format";
import { Q, Section } from "@/components/common";
import { ReasonButton } from "@/components/actions";
import { useToast } from "@/components/ui/overlay";
import { Badge, Button, Empty, ErrorBox, Select } from "@/components/ui/ui";

type Vis = "CUSTOMER" | "INTERNAL" | "CEO";
const VIS: Record<Vis, [string, "info" | "neutral" | "dark"]> = { CUSTOMER: ["거래처 공유", "info"], INTERNAL: ["내부 전용", "neutral"], CEO: ["대표 전용", "dark"] };
const OWNER: Record<string, string> = { RFQ: "견적 요청", ORDER: "주문", INSPECTION: "검사", SHIPMENT: "출하", INQUIRY: "문의" };

interface FileRow {
  id: string;
  name: string;
  size: number;
  owner_type: string;
  owner_id: string;
  visibility: Vis;
  created_at: string;
  uploader_name: string | null;
  mine: boolean;
}

function kb(n: number) {
  return n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`;
}

async function copyLink(fileId: string, toast: (k: "ok" | "bad", m: string) => void) {
  try {
    const r = await call<{ data: { url: string; expiresAt: string } }>("/api/query", { json: { name: "file.link", args: { fileId } } });
    const url = `${window.location.origin}${r.data.url}`;
    await navigator.clipboard?.writeText(url).catch(() => undefined);
    toast("ok", `공유 링크를 복사했습니다 (10분 뒤 만료).`);
  } catch (e) {
    toast("bad", (e as ApiError).message);
  }
}

function Upload({ targets, role, onDone, portal }: { targets: { value: string; label: string; ownerType: string }[]; role: string; onDone: () => void; portal?: boolean }) {
  const [target, setTarget] = useState(targets[0]?.value ?? "");
  const [vis, setVis] = useState<Vis>(portal ? "CUSTOMER" : "INTERNAL");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const input = useRef<HTMLInputElement>(null);
  async function go(list: FileList | null) {
    if (!list?.length) return;
    setBusy(true);
    setErr(null);
    const t = targets.find((x) => x.value === target) ?? targets[0];
    try {
      for (const f of Array.from(list).slice(0, 5)) {
        const fd = new FormData();
        fd.append("file", f);
        fd.append("ownerType", t.ownerType);
        fd.append("ownerId", t.value);
        if (!portal) fd.append("visibility", vis);
        await call("/api/files", { method: "POST", body: fd });
      }
      onDone();
    } catch (e) {
      setErr(e as ApiError);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }
  return (
    <div className="mt-3 rounded-xl border border-dashed border-line-strong p-3">
      <div className="flex flex-wrap items-end gap-2">
        {targets.length > 1 && (
          <label className="block text-[0.78rem] font-semibold text-ink-2">
            <span className="block">대상</span>
            <Select className="mt-1 w-auto min-w-[9rem]" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="첨부 대상">
              {targets.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </Select>
          </label>
        )}
        {!portal && (
          <label className="block text-[0.78rem] font-semibold text-ink-2">
            <span className="block">공개 범위</span>
            <Select className="mt-1 w-auto" value={vis} onChange={(e) => setVis(e.target.value as Vis)} aria-label="공개 범위" data-testid="att-visibility">
              <option value="INTERNAL">내부 전용</option>
              <option value="CUSTOMER">거래처 공유</option>
              {role === "ceo" && <option value="CEO">대표 전용</option>}
            </Select>
          </label>
        )}
        <Button variant="secondary" size="sm" icon={<Paperclip size={15} />} busy={busy} onClick={() => input.current?.click()} data-testid="att-upload">
          파일 올리기
        </Button>
        <input ref={input} type="file" multiple className="sr-only" accept=".pdf,.png,.jpg,.jpeg,.webp,.dwg,.dxf,.zip" onChange={(e) => go(e.target.files)} aria-label="첨부 파일 선택" data-testid="att-input" />
      </div>
      <p className="mt-1.5 text-[0.72rem] text-ink-3">PDF·사진·DWG·DXF·ZIP · 파일당 10MB{portal ? " · 올린 파일은 한별강화 담당자와 공유됩니다" : " · 내부 전용은 거래처에 보이지 않습니다"}</p>
      <ErrorBox error={err} />
    </div>
  );
}

export function Attachments({ orderId, role, portal }: { orderId: string; role: string; portal?: boolean }) {
  const q = useQuery<{ files: FileRow[]; targets?: { orderId: string; inspections: { id: string; inspected_at: string }[]; shipments: { id: string; shipment_no: string }[] } }>(portal ? "portal.orderFiles" : "file.forOrder", { orderId });
  const cmd = useCommand();
  const toast = useToast();
  const canUpload = portal ? role === "customer" : true;
  return (
    <Section title="첨부 자료" sub={portal ? "도면·출하 서류 등 함께 보는 자료" : "도면·주문 자료·검사 사진·출하 서류 — 공개 범위는 서버가 강제합니다"} testid="attachments">
      <Q q={q} rows={2}>
        {(d) => {
          const targets = portal
            ? [{ value: orderId, label: "이 주문", ownerType: "ORDER" }]
            : [
                { value: orderId, label: "주문 자료", ownerType: "ORDER" },
                ...(d.targets?.inspections ?? []).map((i, n) => ({ value: i.id, label: `검사 ${n + 1} (${dt(i.inspected_at)})`, ownerType: "INSPECTION" })),
                ...(d.targets?.shipments ?? []).map((s) => ({ value: s.id, label: `출하 ${s.shipment_no}`, ownerType: "SHIPMENT" })),
              ];
          return (
            <>
              {d.files.length === 0 ? (
                <Empty title="첨부된 자료가 없습니다." />
              ) : (
                <ul className="divide-y divide-line" data-testid="att-list">
                  {d.files.map((f) => (
                    <li key={f.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[0.84rem]" data-testid="att-row">
                      <span className="min-w-0">
                        <a href={`/api/files/${f.id}`} className="hov inline-flex max-w-full items-center gap-1.5 font-semibold text-tink hover:underline">
                          <Download size={14} aria-hidden /> <span className="truncate">{f.name}</span>
                        </a>
                        <span className="block text-[0.72rem] text-ink-3">
                          {OWNER[f.owner_type] ?? f.owner_type} · {kb(f.size)} · {f.uploader_name ?? "—"} · {dt(f.created_at)}
                        </span>
                      </span>
                      <span className="flex flex-wrap items-center gap-1">
                        <Badge tone={VIS[f.visibility][1]}>{VIS[f.visibility][0]}</Badge>
                        {!portal && f.visibility !== "CEO" && (
                          <Button size="sm" variant="ghost" busy={cmd.busy} onClick={() => cmd.run("file.setVisibility", { fileId: f.id, visibility: f.visibility === "CUSTOMER" ? "INTERNAL" : "CUSTOMER" }).then((r) => r && toast("ok", f.visibility === "CUSTOMER" ? "내부 전용으로 바꿨습니다." : "거래처와 공유했습니다."))} data-testid="att-toggle">
                            {f.visibility === "CUSTOMER" ? "내부로" : "거래처 공유"}
                          </Button>
                        )}
                        {f.visibility === "CUSTOMER" && (
                          <Button size="sm" variant="ghost" icon={<Link2 size={14} />} onClick={() => copyLink(f.id, toast)} data-testid="att-link">
                            링크
                          </Button>
                        )}
                        {(f.mine || (!portal && (role === "ceo" || role === "office"))) && (
                          <ReasonButton name="file.delete" args={{ fileId: f.id }} title="첨부 삭제" label="삭제 사유" size="sm" variant="ghost" icon={<Trash2 size={14} />} done="삭제했습니다 (기록은 남습니다)." testid="att-delete">
                            삭제
                          </ReasonButton>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {canUpload && <Upload targets={targets} role={role} portal={portal} onDone={() => invalidateAll()} />}
              <ErrorBox error={cmd.error} />
            </>
          );
        }}
      </Q>
    </Section>
  );
}
