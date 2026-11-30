"use client";
/** 거래처: 내 정보 · 회사 정보(읽기) · 같은 회사 계정 · 비밀번호 변경 */
import { useState } from "react";
import { call } from "@/lib/client/api";
import { useQuery } from "@/lib/client/data";
import { useSession } from "@/lib/client/session";
import { dt } from "@/lib/client/format";
import { Q, Section } from "@/components/common";
import { usePortal } from "@/components/shell/PortalShell";
import { useToast } from "@/components/ui/overlay";
import { Badge, Button, ErrorBox, Field, Input, KV } from "@/components/ui/ui";

interface A {
  customer: { name: string; segment: string; biz_no: string; phone: string; email: string; address: string; region: string; payment_terms_days: number };
  members: { name: string; email: string; title: string; active: boolean; last_login_at: string | null }[];
  me: { name: string; email: string };
}

export default function PortalAccountPage() {
  const q = useQuery<A>("portal.account", {});
  const { readOnly } = usePortal();
  return (
    <div className="space-y-5">
      <h1 className="text-[1.5rem] font-extrabold tracking-tight">내 정보</h1>
      <Q q={q} rows={5}>
        {(d) => (
          <>
            <Section primary title="회사 정보" sub="변경이 필요하면 문의로 알려주세요">
              <KV cols={2} items={[["회사명", d.customer.name], ["사업자등록번호", d.customer.biz_no || "—"], ["전화", d.customer.phone || "—"], ["이메일", d.customer.email || "—"], ["주소", d.customer.address || "—"], ["결제 조건", `${d.customer.payment_terms_days}일`]]} />
            </Section>
            <Section title="우리 회사 계정">
              <ul className="divide-y divide-line">
                {d.members.map((m) => (
                  <li key={m.email} className="flex items-center justify-between gap-2 py-2 text-[0.86rem]">
                    <span>
                      <b>{m.name}</b> {m.title} <span className="text-ink-3">· {m.email}</span>
                    </span>
                    <span className="text-[0.74rem] text-ink-3">{m.active ? (m.last_login_at ? `최근 ${dt(m.last_login_at)}` : "로그인 전") : <Badge>비활성</Badge>}</span>
                  </li>
                ))}
              </ul>
            </Section>
          </>
        )}
      </Q>
      {!readOnly && <Password />}
    </div>
  );
}

function Password() {
  const { reload } = useSession();
  const toast = useToast();
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  async function go() {
    setErr(null);
    setBusy(true);
    try {
      await call("/api/auth/password", { json: { current: cur, next } });
      await reload();
      setCur("");
      setNext("");
      toast("ok", "비밀번호를 바꿨습니다.");
    } catch (e) {
      setErr(e as Error);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Section title="비밀번호 변경">
      <div className="grid max-w-md gap-3">
        <Field label="현재 비밀번호" htmlFor="p-cur">
          <Input id="p-cur" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
        </Field>
        <Field label="새 비밀번호" hint="8자 이상 · 영문+숫자" htmlFor="p-next">
          <Input id="p-next" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        <ErrorBox error={err} />
        <Button busy={busy} disabled={!cur || !next} onClick={go}>
          변경
        </Button>
      </div>
    </Section>
  );
}
