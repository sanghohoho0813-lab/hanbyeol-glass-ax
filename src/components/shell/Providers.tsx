"use client";
import type { ReactNode } from "react";
import { SessionProvider } from "@/lib/client/session";
import { ToastProvider } from "@/components/ui/overlay";
import { DeviceStage } from "@/components/device/DeviceStage";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <ToastProvider>
        <DeviceStage>{children}</DeviceStage>
      </ToastProvider>
    </SessionProvider>
  );
}
