"use client";
/** 로그인 사용자 · 배포 모드 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { call } from "./api";
import { invalidateAll } from "./data";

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
    } catch (e) {
      setS((x) => ({ ...x, ready: true, error: (e as Error).message }));
    }
  }, []);
  const logout = useCallback(async () => {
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
    window.addEventListener("hb:session", () => ch?.postMessage(1));
    return () => {
      window.removeEventListener("hb:unauth", on);
      ch?.close();
    };
  }, [reload]);
  return <SessionCtx.Provider value={{ ...s, reload, logout }}>{children}</SessionCtx.Provider>;
}

export const useSession = () => useContext(SessionCtx);

/** 로그인·로그아웃·계정 전환 후 같은 주소의 다른 창(모바일 미리보기 포함)에 알림 */
export function broadcastSession() {
  window.dispatchEvent(new Event("hb:session"));
}
