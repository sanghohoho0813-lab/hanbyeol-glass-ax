"use client";
/** 로그인 사용자 · 배포 모드 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { call } from "./api";
import { invalidateAll } from "./data";
import { getPrefs, setPrefs, type ViewDensity } from "./prefs";

export type Role = "ceo" | "office" | "production" | "customer";
export interface Me {
  id: string;
  name: string;
  email: string;
  title: string;
  role: Role;
  customerId: string | null;
  dataClass: string;
  mustChangePassword: boolean;
}
interface Ctx {
  me: Me | null;
  mode: "demo" | "live";
  setupDone: boolean;
  ready: boolean;
  error: string | null;
  reload: () => Promise<void>;
  logout: () => Promise<void>;
}
const SessionCtx = createContext<Ctx>({ me: null, mode: "demo", setupDone: true, ready: false, error: null, reload: async () => {}, logout: async () => {} });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [s, setS] = useState<{ me: Me | null; mode: "demo" | "live"; setupDone: boolean; ready: boolean; error: string | null }>({ me: null, mode: (process.env.NEXT_PUBLIC_APP_MODE as "demo" | "live") ?? "demo", setupDone: true, ready: false, error: null });
  const reload = useCallback(async () => {
    try {
      const r = await call<{ me: Me | null; mode: "demo" | "live"; setupDone: boolean }>("/api/auth/me");
      setS({ ...r, ready: true, error: null });
      if (r.me) {
        // 어떤 방법으로든 다시 로그인했으면 '직접 로그아웃함' 표시를 지운다 (데모 자동 입장 다시 허용)
        try {
          sessionStorage.removeItem("hb-demo-out");
        } catch {
          // 무시
        }
      }
      // 운영: 계정에 저장된 보기 방식(기본/간편)을 이 기기에도 적용 — 데모는 브라우저 설정만
      if (r.me && r.mode === "live") {
        try {
          const p = await call<{ prefs: { view?: ViewDensity } }>("/api/auth/prefs");
          // 계정에 저장된 값이 없으면 기본 보기 — 같은 브라우저를 쓰던 다른 사용자의 선택을 이어받지 않는다
          const v: ViewDensity = p.prefs.view === "simple" ? "simple" : "standard";
          if (v !== getPrefs().view) setPrefs({ view: v });
        } catch {
          // 설정을 못 읽어도 업무는 계속 (현재 기기 설정 사용)
        }
      }
    } catch (e) {
      setS((x) => ({ ...x, ready: true, error: (e as Error).message }));
    }
  }, []);
  const logout = useCallback(async () => {
    // 데모: 직접 로그아웃하면 자동 입장(데모 계정)으로 다시 들어가지 않게 — 로그인 화면에서 고르면 다시 풀린다
    try {
      sessionStorage.setItem("hb-demo-out", "1");
    } catch {
      // 무시
    }
    await call("/api/auth/logout", { json: {} }).catch(() => {});
    invalidateAll();
    await reload();
  }, [reload]);
  useEffect(() => {
    void reload();
    const on = () => void reload();
    window.addEventListener("hb:unauth", on);
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel("hb-session");
      ch.onmessage = on;
    } catch {
      ch = null;
    }
    // 이 effect가 다시 실행되면(재마운트) 예전 리스너가 닫힌 채널로 보내지 않게 함께 해제한다
    const announce = () => {
      try {
        ch?.postMessage(1);
      } catch {
        // 채널이 닫힘 — 무시
      }
    };
    window.addEventListener("hb:session", announce);
    return () => {
      window.removeEventListener("hb:unauth", on);
      window.removeEventListener("hb:session", announce);
      ch?.close();
      ch = null;
    };
  }, [reload]);
  return <SessionCtx.Provider value={{ ...s, reload, logout }}>{children}</SessionCtx.Provider>;
}

export const useSession = () => useContext(SessionCtx);

/** 로그인·로그아웃·계정 전환 후 같은 주소의 다른 창(모바일 미리보기 포함)에 알림 */
export function broadcastSession() {
  window.dispatchEvent(new Event("hb:session"));
}
