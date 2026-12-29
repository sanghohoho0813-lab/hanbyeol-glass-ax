"use client";
import { useEffect, type ReactNode } from "react";
import { SessionProvider } from "@/lib/client/session";
import { ToastProvider } from "@/components/ui/overlay";
import { DeviceStage } from "@/components/device/DeviceStage";

export function Providers({ children }: { children: ReactNode }) {
  // 앱이 시작됐다는 표시 (loadGuard: 시작하지 못한 화면에는 '닫기'를 주지 않는다)
  useEffect(() => {
    document.documentElement.dataset.app = "on";
  }, []);
  return (
    <SessionProvider>
      <ToastProvider>
        <DeviceStage>{children}</DeviceStage>
      </ToastProvider>
    </SessionProvider>
  );
}
