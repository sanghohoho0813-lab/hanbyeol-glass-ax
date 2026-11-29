"use client";
/** 로그인 — 직원·거래처 공통. 데모 배포에서는 역할별 원클릭 로그인도 제공 (실제 세션) */
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { LogIn } from "lucide-react";
import { call } from "@/lib/client/api";
import { invalidateAll } from "@/lib/client/data";
import { broadcastSession, useSession, type Me } from "@/lib/client/session";
import { ROLE_LABEL, type Role } from "@/lib/shared/roles";
import { homeOf } from "@/components/device/DemoBar";
import { Brand } from "@/components/shell/parts";
import { Button, ErrorBox, Field, Input } from "@/components/ui/ui";

export default function LoginPage() {
  return (
    <Suspense>
      <Login />
    </Suspense>
  );
}

/** 로그인 뒤 이동: 같은 사이트 안의 경로만 (\, 제어문자, //, 다른 출처로 풀리는 주소 거부) */
function safeNext(n: string | null, role: Role) {
  if (!n || !n.startsWith("/") || n.startsWith("//") || /[\\\u0000-\u001f]/.test(n)) return homeOf(role);
  try {
    const u = new URL(n, window.location.origin);
    if (u.origin !== window.location.origin) return homeOf(role);
    n = u.pathname + u.search;
  } catch {
    return homeOf(role);
  }
  if (role === "customer" && !n.startsWith("/portal")) return "/portal";
  if (role !== "customer" && n.startsWith("/portal")) return "/ax";
  return n;
}

function Login() {
  const { me, ready, mode, setupDone, reload } = useSession();
  const router = useRouter();
  const sp = useSearchParams();
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<Error | null>(null);
  const [accounts, setAccounts] = useState<{ id: string; name: string; title: string; role: Role; customerName: string | null }[]>([]);

  useEffect(() => {
    if (ready && me) router.replace(safeNext(sp.get("next"), me.role));
  }, [ready, me, router, sp]);
  useEffect(() => {
    if (ready && !setupDone && mode === "live") router.replace("/setup");
  }, [ready, setupDone, mode, router]);
  useEffect(() => {
    if (mode === "demo") call<{ accounts: typeof accounts }>("/api/demo/accounts").then((r) => setAccounts(r.accounts)).catch(() => {});
  }, [mode]);

  async function done(m: Me) {
    invalidateAll();
    await reload();
    broadcastSession();
    router.replace(safeNext(sp.get("next"), m.role));
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    setBusy("pw");
    try {
      const r = await call<{ me: Me }>("/api/auth/login", { json: { email, password: pw } });
      await done(r.me);
    } catch (x) {
      setErr(x as Error);
    } finally {
      setBusy(null);
    }
  }
  async function demo(id: string) {
    setErr(null);
    setBusy(id);
    try {
      const r = await call<{ me: Me }>("/api/demo/login", { json: { memberId: id } });
      await done(r.me);
    } catch (x) {
      setErr(x as Error);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="flex min-h-[calc(100dvh-var(--demo-h,0px))] items-center justify-center bg-[radial-gradient(ellipse_at_top,#ffffff,#eef1f4)] px-4 py-10">
      <div className="w-full max-w-[440px]">
        <Link href="/" className="mb-6 inline-flex">
          <Brand />
        </Link>
        <div className="rise rounded-[22px] border border-line bg-surface p-6 shadow-[var(--shadow-lift)]">
          <h1 className="text-[1.35rem] font-extrabold">로그인</h1>
          <p className="mt-1 text-[0.84rem] text-ink-3">한별강화 직원과 등록된 거래처가 함께 쓰는 로그인입니다.</p>
          <form onSubmit={submit} className="mt-5 space-y-3.5" noValidate>
            <Field label="이메일" htmlFor="email">
              <Input id="email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required data-testid="login-email" />
            </Field>
            <Field label="비밀번호" htmlFor="pw">
              <Input id="pw" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required data-testid="login-password" />
            </Field>
            <ErrorBox error={err} />
            <Button type="submit" className="w-full" size="lg" busy={busy === "pw"} icon={<LogIn size={18} />} data-testid="login-submit">
              로그인
            </Button>
          </form>
          <p className="mt-4 text-[0.76rem] text-ink-3">비밀번호를 잊었다면 한별강화 담당자에게 초기화를 요청하세요. 처음 거래하시나요? <Link href="/#register" className="font-semibold text-tink hover:underline">거래처 등록 문의</Link></p>
        </div>

        {mode === "demo" && accounts.length > 0 && (
          <div className="rise rise-2 mt-4 rounded-[22px] border border-[#f0d3c2] bg-[#fdf6f1] p-5">
            <p className="text-[0.86rem] font-bold text-[#8a4320]">데모 계정으로 바로 보기</p>
            <p className="mt-0.5 text-[0.74rem] text-[#9a5a37]">가상 회사·가상 거래처 데이터입니다. 실제 로그인 세션과 서버 권한이 그대로 적용됩니다.</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              {accounts.slice(0, 6).map((a) => (
                <button key={a.id} type="button" disabled={!!busy} onClick={() => demo(a.id)} className="hov hov-lift press rounded-xl border border-[#f0d3c2] bg-white px-3 py-2.5 text-left disabled:opacity-60" data-testid={`demo-login-${a.role}`}>
                  <span className="block truncate text-[0.84rem] font-bold">{a.customerName ?? ROLE_LABEL[a.role]}</span>
                  <span className="block truncate text-[0.72rem] text-ink-3">
                    {a.name} {a.title} {busy === a.id && "· 로그인 중…"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="mt-6 text-center text-[0.68rem] text-ink-3">
          Developed by <b>미래에이아이랩</b>
        </p>
      </div>
    </div>
  );
}
