"use client";
/**
 * 보기 방식 (v5.1 §2): 기본 보기(standard) / 간편하게 보기(simple)
 * - 같은 기능·같은 데이터·같은 서버 권한. 정보 노출 순서와 단계만 다르다.
 * - 운영은 계정에 저장(다른 기기·다시 로그인에도 유지), 데모는 이 브라우저에만.
 */
import { useCallback } from "react";
import { call } from "./api";
import { setPrefs, usePrefs, type ViewDensity } from "./prefs";
import { useSession } from "./session";
import { useToast } from "@/components/ui/overlay";

export function useView(): { view: ViewDensity; simple: boolean; setView: (v: ViewDensity) => void } {
  const { view } = usePrefs();
  const { me, mode } = useSession();
  const toast = useToast();
  const setView = useCallback(
    (v: ViewDensity) => {
      setPrefs({ view: v });
      if (me && mode === "live") void call("/api/auth/prefs", { json: { view: v } }).catch(() => toast("bad", "보기 설정을 계정에 저장하지 못했습니다. 이 기기에서는 적용됩니다."));
    },
    [me, mode, toast],
  );
  return { view, simple: view === "simple", setView };
}
