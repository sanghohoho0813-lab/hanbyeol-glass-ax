"use client";
/**
 * 데모 배포 전용: 로그인 화면 없이 AX 업무 화면 ↔ 거래처 포털을 오간다
 * - 실제 세션·실제 서버 권한으로 데모 계정에 들어간다 (서버의 /api/demo/login — 운영 배포에서는 404)
 * - 마지막으로 고른 내부 역할·거래처를 이 브라우저에 기억해, 다시 들어올 때 같은 계정으로 들어간다
 * - 운영(live)에서는 아무것도 하지 않는다 (로그인 화면으로)
 */
import { useEffect, useRef, useState } from "react";
import type { Role } from "@/lib/shared/roles";
import { call } from "./api";
import { invalidateAll } from "./data";
import { broadcastSession, useSession } from "./session";

export interface DemoAccount {
  id: string;
  name: string;
  title: string;
  role: Role;
  customerName: string | null;
}
export type DemoSide = "internal" | "customer";

const KEY = "hb-demo-last";
type Last = Partial<Record<DemoSide, { role: Role; customerName: string | null }>>;

function readLast(): Last {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Last;
  } catch {
    return {};
  }
}

export function rememberDemo(a: DemoAccount) {
  try {
    const last = readLast();
    last[a.role === "customer" ? "customer" : "internal"] = { role: a.role, customerName: a.customerName };
    localStorage.setItem(KEY, JSON.stringify(last));
  } catch {
    // 저장소를 못 쓰는 브라우저 — 기본 계정(대표·첫 거래처)으로 들어간다
  }
}

/** 이 쪽(내부/거래처)으로 들어갈 계정: 마지막에 고른 계정 → 없으면 대표 / 첫 거래처 */
export function pickDemo(accounts: DemoAccount[], side: DemoSide): DemoAccount | undefined {
  const pool = accounts.filter((a) => (side === "customer" ? a.role === "customer" : a.role !== "customer"));
  const last = readLast()[side];
  return (last && pool.find((a) => a.role === last.role && a.customerName === last.customerName)) ?? (side === "internal" ? pool.find((a) => a.role === "ceo") : undefined) ?? pool[0];
}

/**
 * 입장 대기 안내 — 데모 서버가 새로 시작되면 데모 데이터를 실제 명령으로 만드느라 처음 한 번 오래 걸린다.
 * 오래 걸리는 것은 첫 요청(내가 누구인지 묻는 요청)이라, 그 답이 오기 전부터 보여야 멈춘 화면으로 보이지 않는다.
 */
export function DemoEnterNotice({ entering }: { entering: boolean }) {
  const { ready, mode } = useSession();
  const waiting = entering || !ready;
  const [sec, setSec] = useState(0);
  useEffect(() => {
    if (!waiting) return;
    const t0 = Date.now();
    const t = setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(t);
  }, [waiting]);
  if (!waiting || (!entering && sec < 2)) return null;
  return (
    <div className="mb-4 max-w-[60ch] text-[0.86rem] leading-relaxed text-ink-2" data-testid="demo-entering">
      <p className="font-semibold" role="status">
        {mode === "live" ? "서버 응답을 기다리고 있습니다." : entering ? "데모 계정으로 들어가는 중입니다." : "데모 서버를 켜고 데모 데이터를 준비하고 있습니다."}
      </p>
      <p className="text-ink-3">
        {mode === "live" ? "인터넷 연결이 느리면 더 걸릴 수 있습니다." : "한동안 쓰지 않아 서버가 새로 켜진 경우 처음 한 번 30초 정도 걸릴 수 있습니다. 그다음 화면부터는 바로 열립니다."}
        {sec >= 2 && <span className="tnum" aria-hidden> · {sec}초째</span>}
      </p>
    </div>
  );
}

export async function demoAccounts(): Promise<{ accounts: DemoAccount[]; temporaryDb: boolean }> {
  const r = await call<{ accounts: DemoAccount[]; temporaryDb?: boolean }>("/api/demo/accounts");
  return { accounts: r.accounts, temporaryDb: !!r.temporaryDb };
}

/** 데모 계정으로 실제 로그인 (세션 쿠키) — 같은 브라우저의 다른 창·휴대폰 미리보기도 함께 바뀐다 */
export async function demoLogin(a: DemoAccount, reload: () => Promise<void>) {
  await call("/api/demo/login", { json: { memberId: a.id } });
  rememberDemo(a);
  setLoggedOut(false);
  invalidateAll();
  await reload();
  broadcastSession();
}

/** 사용자가 직접 로그아웃했으면 자동으로 다시 들어가지 않는다 (이 탭에서만 기억) */
const OUT = "hb-demo-out";
export function setLoggedOut(v: boolean) {
  try {
    if (v) sessionStorage.setItem(OUT, "1");
    else sessionStorage.removeItem(OUT);
  } catch {
    // 무시
  }
}
function loggedOut(): boolean {
  try {
    return sessionStorage.getItem(OUT) === "1";
  } catch {
    return false;
  }
}

/**
 * 데모에서 로그인하지 않은 채 AX·포털 주소로 들어오면 자동으로 데모 계정으로 들어간다.
 * 반환값 failed=true면 (데모 API 실패) 로그인 화면으로 보낸다 — 가상 데이터로 조용히 바꾸지 않는다.
 */
export function useDemoAutoEnter(side: DemoSide): { entering: boolean; failed: boolean } {
  const { me, mode, ready, reload } = useSession();
  const [state, setState] = useState({ entering: false, failed: false });
  const tried = useRef(false);
  const want = ready && !me && mode === "demo" && !loggedOut();
  useEffect(() => {
    if (!want || tried.current) {
      if (ready && !me && mode === "demo" && loggedOut()) setState({ entering: false, failed: true });
      return;
    }
    tried.current = true;
    setState({ entering: true, failed: false });
    void (async () => {
      try {
        const { accounts } = await demoAccounts();
        const a = pickDemo(accounts, side);
        if (!a) throw new Error("데모 계정이 없습니다.");
        await demoLogin(a, reload);
        setState({ entering: false, failed: false });
      } catch {
        setState({ entering: false, failed: true });
      }
    })();
  }, [want, side, reload, ready, me, mode]);
  // 로그아웃 등으로 다시 로그인 안 된 상태가 되면 한 번 더 시도할 수 있게
  useEffect(() => {
    if (me) tried.current = false;
  }, [me]);
  return state;
}
