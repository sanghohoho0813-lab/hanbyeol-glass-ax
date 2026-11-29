"use client";
/** 빈 운영 DB 최초 설정 (회사 1개 · 대표 계정) — 회사가 이미 있으면 서버가 거부 · 운영 배포는 설정 코드 필요 · 백업 파일로 복원도 여기서 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { call } from "@/lib/client/api";
import { invalidateAll } from "@/lib/client/data";
import { broadcastSession, useSession } from "@/lib/client/session";
import { Brand } from "@/components/shell/parts";
import { Button, Card, ErrorBox, Field, Input, LoadingBlock, Notice, Tabs } from "@/components/ui/ui";

export default function SetupPage() {
  const router = useRouter();
  const { reload } = useSession();
  const [info, setInfo] = useState<{ mode: string; setupDone: boolean; codeRequired: boolean } | null>(null);
  const [tab, setTab] = useState<"new" | "restore">("new");
  const [f, setF] = useState({ companyName: "㈜한별강화", bizNo: "", ceoName: "", email: "", password: "", again: "", setupCode: "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Error | null>(null);
  useEffect(() => {
    call<{ mode: string; setupDone: boolean; codeRequired: boolean }>("/api/setup").then(setInfo).catch((e) => setErr(e));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (f.password !== f.again) return setErr(new Error("비밀번호가 서로 다릅니다."));
    setBusy(true);
    try {
      await call("/api/setup", { json: f });
      invalidateAll();
      await reload();
      broadcastSession();
      router.replace("/ax/settings?welcome=1");
    } catch (x) {
      setErr(x as Error);
    } finally {
      setBusy(false);
    }
  }
  async function restore(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return setErr(new Error("백업 파일을 선택해주세요."));
    setErr(null);
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("setupCode", f.setupCode);
      await call("/api/setup/restore", { method: "POST", body: fd });
      router.replace("/login?restored=1");
    } catch (x) {
      setErr(x as Error);
    } finally {
      setBusy(false);
    }
  }

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4 py-10">
      <div className="w-full max-w-[520px]">
        <div className="mb-6">
          <Brand />
        </div>
        <Card className="p-6">
          <h1 className="text-[1.35rem] font-extrabold">최초 설정</h1>
          {!info && !err && <LoadingBlock rows={3} />}
          {info?.mode === "demo" && <Notice tone="info" title="데모 배포입니다">데모 배포는 가상 데이터가 자동으로 만들어지므로 최초 설정이 필요 없습니다.</Notice>}
          {info?.setupDone && <Notice tone="ok" title="이미 설정이 끝났습니다">로그인 화면으로 이동하세요. 최초 설정은 회사가 하나도 없을 때 한 번만 할 수 있습니다.</Notice>}
          {info && info.mode === "live" && !info.setupDone && (
            <>
              <p className="mt-1 text-[0.84rem] text-ink-3">빈 운영 DB에 회사와 대표 계정을 만듭니다. 제조조건·원가는 &lsquo;가설(데모 설정값)&rsquo;으로 시작하며 설정 화면에서 공장 기준으로 바꿔야 합니다.</p>
              <Tabs className="mt-4" value={tab} onChange={setTab} items={[{ id: "new", label: "새로 시작" }, { id: "restore", label: "백업 파일로 복원" }]} />
              {tab === "new" ? (
                <form onSubmit={submit} className="mt-4 space-y-3" noValidate>
                  <Field label="회사명" required htmlFor="s-co">
                    <Input id="s-co" value={f.companyName} onChange={set("companyName")} />
                  </Field>
                  <Field label="사업자등록번호" htmlFor="s-biz">
                    <Input id="s-biz" value={f.bizNo} onChange={set("bizNo")} inputMode="numeric" />
                  </Field>
                  <Field label="대표 이름" required htmlFor="s-ceo">
                    <Input id="s-ceo" value={f.ceoName} onChange={set("ceoName")} />
                  </Field>
                  <Field label="대표 이메일 (로그인 아이디)" required htmlFor="s-email">
                    <Input id="s-email" type="email" autoComplete="username" value={f.email} onChange={set("email")} />
                  </Field>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="비밀번호" required hint="8자 이상 · 영문+숫자" htmlFor="s-pw">
                      <Input id="s-pw" type="password" autoComplete="new-password" value={f.password} onChange={set("password")} />
                    </Field>
                    <Field label="비밀번호 확인" required htmlFor="s-pw2">
                      <Input id="s-pw2" type="password" autoComplete="new-password" value={f.again} onChange={set("again")} />
                    </Field>
                  </div>
                  {info.codeRequired && (
                    <Field label="설정 코드" required hint="배포 환경변수 SETUP_CODE 값 (설치 담당자에게 받으세요)" htmlFor="s-code">
                      <Input id="s-code" value={f.setupCode} onChange={set("setupCode")} />
                    </Field>
                  )}
                  <ErrorBox error={err} />
                  <Button type="submit" size="lg" className="w-full" busy={busy}>
                    회사 만들고 시작
                  </Button>
                </form>
              ) : (
                <form onSubmit={restore} className="mt-4 space-y-3">
                  <p className="text-[0.82rem] text-ink-3">운영 관리 화면에서 내려받은 백업 파일(.json.gz)을 올리면 표별 무결성(sha256)을 확인한 뒤 빈 DB에 복원합니다. 같은 배포 종류(운영)의 백업만 받습니다.</p>
                  <input type="file" accept=".gz,.json,application/gzip,application/json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="block w-full text-[0.86rem]" aria-label="백업 파일" />
                  {info.codeRequired && (
                    <Field label="설정 코드" required htmlFor="r-code">
                      <Input id="r-code" value={f.setupCode} onChange={set("setupCode")} />
                    </Field>
                  )}
                  <ErrorBox error={err} />
                  <Button type="submit" size="lg" className="w-full" busy={busy}>
                    복원
                  </Button>
                </form>
              )}
            </>
          )}
          {err && !info && <ErrorBox error={err} />}
        </Card>
      </div>
    </div>
  );
}
