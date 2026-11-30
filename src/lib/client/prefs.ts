"use client";
/** 화면 설정 (테마·글자 크기·모션·기기 보기) — localStorage + 같은 주소의 다른 창/미리보기와 동기화 */
import { useSyncExternalStore } from "react";
import { DEFAULT_THEME, type ThemeId } from "@/lib/theme/themes";

export type DeviceView = "pc" | "mobile" | "dual";
/** v5.1 보기 방식: 기본 보기 / 간편하게 보기 — 테마·글자 크기·기기 보기·역할과 독립 */
export type ViewDensity = "standard" | "simple";
export interface Prefs {
  view: ViewDensity;
  theme: ThemeId;
  font: "s" | "m" | "l";
  motion: "full" | "reduce" | "auto";
  deviceView: DeviceView;
  tourDone: boolean;
}

const KEY = "hb.prefs.v1";
const DEFAULTS: Prefs = { view: "standard", theme: DEFAULT_THEME, font: "m", motion: "auto", deviceView: process.env.NEXT_PUBLIC_APP_MODE === "live" ? "pc" : "dual", tourDone: false };
let state: Prefs = DEFAULTS;
let loaded = false;
const subs = new Set<() => void>();
let ch: BroadcastChannel | null = null;

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) state = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    // 저장소 접근 불가 (사생활 보호 모드 등) → 기본값
  }
  try {
    ch = new BroadcastChannel("hb-prefs");
    ch.onmessage = (e) => {
      state = { ...state, ...(e.data as Partial<Prefs>) };
      apply();
      subs.forEach((f) => f());
    };
  } catch {
    ch = null;
  }
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try {
      state = { ...DEFAULTS, ...JSON.parse(e.newValue) };
      apply();
      subs.forEach((f) => f());
    } catch {
      // 무시
    }
  });
}

export function apply() {
  if (typeof document === "undefined") return;
  const h = document.documentElement;
  h.dataset.theme = state.theme;
  h.dataset.font = state.font;
  h.dataset.view = state.view;
  if (state.motion === "auto") delete h.dataset.motion;
  else h.dataset.motion = state.motion;
}

export function getPrefs(): Prefs {
  load();
  return state;
}

export function setPrefs(p: Partial<Prefs>) {
  load();
  state = { ...state, ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // 저장 실패해도 현재 화면에는 적용
  }
  apply();
  ch?.postMessage(p);
  subs.forEach((f) => f());
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(
    (f) => {
      load();
      subs.add(f);
      return () => subs.delete(f);
    },
    () => getPrefs(),
    () => DEFAULTS,
  );
}

/** layout <head>에서 첫 그리기 전에 실행 (깜빡임 방지) */
export const BOOT_SCRIPT = `(function(){try{var p=JSON.parse(localStorage.getItem('${KEY}')||'{}');var h=document.documentElement;h.dataset.theme=p.theme||'${DEFAULT_THEME}';h.dataset.font=p.font||'m';h.dataset.view=p.view==='simple'?'simple':'standard';if(p.motion&&p.motion!=='auto')h.dataset.motion=p.motion;}catch(e){document.documentElement.dataset.theme='${DEFAULT_THEME}';}})();`;
