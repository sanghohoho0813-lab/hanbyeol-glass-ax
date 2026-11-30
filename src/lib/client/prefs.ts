"use client";
/** 화면 설정 (테마·글자 크기·모션·기기 보기) — localStorage + 같은 주소의 다른 창/미리보기와 동기화 */
import { useSyncExternalStore } from "react";
import { DEFAULT_THEME, type ThemeId } from "@/lib/theme/themes";

/** 실제 기기에 맞게(auto) · PC · 모바일 · PC+모바일 — 표시 방식은 src/lib/shared/deviceViews.ts resolveRender */
export type DeviceView = "auto" | "pc" | "mobile" | "dual";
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
const DEFAULTS: Prefs = { view: "standard", theme: DEFAULT_THEME, font: "m", motion: "auto", deviceView: "auto", tourDone: false };

/**
 * 기기 보기 선택은 이 탭에서만 기억한다 (새로고침·화면 이동은 유지)
 * 링크를 새로 열면 항상 '실제 기기에 맞게' — PC에서는 PC 화면, 휴대폰에서는 모바일 화면 (대표 피드백: 링크를 열면 PC 화면)
 * 같은 탭 안의 미리보기 iframe도 같은 저장소를 읽지만, 바꾸기는 부모 화면에 요청한다 (DeviceStage)
 */
const DEVICE_KEY = "hb.device.v1";
function readDevice(): DeviceView {
  try {
    const v = sessionStorage.getItem(DEVICE_KEY);
    return v === "mobile" || v === "dual" || v === "pc" || v === "auto" ? v : "auto";
  } catch {
    return "auto";
  }
}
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
  state = { ...state, deviceView: readDevice() };
  try {
    ch = new BroadcastChannel("hb-prefs");
    ch.onmessage = (e) => {
      // 보기 기기 선택은 탭마다 따로 (다른 탭·휴대폰 미리보기 창의 선택을 따라가지 않음)
      const { deviceView: _d, ...rest } = e.data as Partial<Prefs>;
      state = { ...state, ...rest };
      apply();
      subs.forEach((f) => f());
    };
  } catch {
    ch = null;
  }
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY || !e.newValue) return;
    try {
      state = { ...DEFAULTS, ...JSON.parse(e.newValue), deviceView: state.deviceView };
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

/** 이 탭의 기기 보기 선택 (미리보기 iframe 안에서 부모의 선택을 읽을 때) */
export function readDeviceView(): DeviceView {
  return typeof window === "undefined" ? "auto" : readDevice();
}

export function getPrefs(): Prefs {
  load();
  return state;
}

export function setPrefs(p: Partial<Prefs>) {
  load();
  state = { ...state, ...p };
  const { deviceView, ...shared } = state;
  try {
    // 화면 설정(테마·글자·보기 방식 등)은 브라우저에 · 기기 보기는 이 탭에만
    localStorage.setItem(KEY, JSON.stringify(shared));
    if (p.deviceView) sessionStorage.setItem(DEVICE_KEY, deviceView);
  } catch {
    // 저장 실패해도 현재 화면에는 적용
  }
  apply();
  const { deviceView: _d, ...broadcast } = p;
  if (Object.keys(broadcast).length) ch?.postMessage(broadcast);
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
