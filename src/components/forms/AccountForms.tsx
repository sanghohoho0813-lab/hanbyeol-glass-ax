"use client";
/** 계정 발급·비밀번호 초기화 — 임시 비밀번호는 이 화면에 한 번만 표시 (서버에는 해시만 저장) */
import { useState } from "react";
import { Copy, KeyRound, UserPlus } from "lucide-react";
import { useCommand } from "@/lib/client/data";
import { ROLE_LABEL, type Role } from "@/lib/shared/roles";
import { Modal, useToast } from "@/components/ui/overlay";
import { Button, ErrorBox, Field, Input, Notice, Select } from "@/components/ui/ui";

function TempShown({ pw, who, onClose }: { pw: string; who: string; onClose: () => void }) {
  const toast = useToast();
  return (
    <Modal open sticky onClose={onClose} title="임시 비밀번호 (한 번만 표시)" footer={<Button onClick={onClose}>확인했습니다</Button>}>
      <div className="space-y-3">
        <p className="text-[0.86rem] text-ink-2">{who}에게 안전한 방법(전화·대면)으로 전달하세요. 첫 로그인 때 본인 비밀번호로 바꿔야 합니다. 이 창을 닫으면 다시 볼 수 없습니다.</p>
        <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-2 px-4 py-3">
          <code className="num text-[1.15rem] font-bold tracking-wider" data-testid="temp-password">
            {pw}
          </code>
          <Button
            size="sm"
            variant="secondary"
            icon={<Copy size={14} />}
            onClick={() =>
              navigator.clipboard
                .writeText(pw)
                .then(() => toast("ok", "복사했습니다."))
                .catch(() => toast("warn", "복사할 수 없습니다. 직접 적어주세요."))
            }
          >
            복사
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function CreateMemberButton({ customerId, customerName, roles = ["office", "production"], label = "사용자 추가" }: { customerId?: string; customerName?: string; roles?: Role[]; label?: string }) {
  const cmd = useCommand();
  const [open, setOpen] = useState(false);
  const blank = { email: "", name: "", title: "", role: (customerId ? "customer" : roles[0]) as Role };
  const [f, setF] = useState(blank);
  const [shown, setShown] = useState<string | null>(null);
  async function go() {
    const r = await cmd.run<{ tempPassword: string }>("member.create", { ...f, customerId });
    if (r) {
      setOpen(false);
      setShown(r.tempPassword);
    }
  }
  return (
    <>
      <Button size="sm" variant="secondary" icon={<UserPlus size={15} />} onClick={() => setOpen(true)} data-testid="member-create">
        {label}
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} discard={() => (setF(blank), cmd.setError(null))} title={customerId ? `${customerName} 포털 계정 발급` : "사용자 추가"} footer={<Button busy={cmd.busy} onClick={go} data-testid="member-create-ok">발급</Button>}>
        <div className="space-y-3">
          {customerId && <Notice tone="info">이 계정은 {customerName}의 견적·주문·출하만 볼 수 있습니다 (서버·DB 행 보안으로 차단).</Notice>}
          <Field label="이메일 (로그인 아이디)" required htmlFor="m-email" error={cmd.error?.fieldErrors.email}>
            <Input id="m-email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} data-testid="member-email" />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="이름" required htmlFor="m-name">
              <Input id="m-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} data-testid="member-name" />
            </Field>
            <Field label="직함" htmlFor="m-title">
              <Input id="m-title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
            </Field>
          </div>
          {!customerId && (
            <Field label="역할" htmlFor="m-role">
              <Select id="m-role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <ErrorBox error={cmd.error} />
        </div>
      </Modal>
      {shown && <TempShown pw={shown} who={f.name || f.email} onClose={() => (setShown(null), setF(blank))} />}
    </>
  );
}

export function ResetPasswordButton({ memberId, name }: { memberId: string; name: string }) {
  const cmd = useCommand();
  const [ask, setAsk] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  async function go() {
    const r = await cmd.run<{ tempPassword: string }>("member.resetPassword", { memberId });
    if (r) {
      setAsk(false);
      setShown(r.tempPassword);
    }
  }
  return (
    <>
      <Button size="sm" variant="ghost" icon={<KeyRound size={14} />} onClick={() => setAsk(true)}>
        비밀번호 초기화
      </Button>
      <Modal
        open={ask}
        onClose={() => setAsk(false)}
        title={`${name} 비밀번호 초기화`}
        footer={
          <Button variant="danger" busy={cmd.busy} onClick={go}>
            초기화
          </Button>
        }
      >
        <p className="text-[0.86rem] text-ink-2">새 임시 비밀번호를 만들고, 이 사용자의 모든 기기 로그인을 해제합니다.</p>
        <ErrorBox error={cmd.error} />
      </Modal>
      {shown && <TempShown pw={shown} who={name} onClose={() => setShown(null)} />}
    </>
  );
}
