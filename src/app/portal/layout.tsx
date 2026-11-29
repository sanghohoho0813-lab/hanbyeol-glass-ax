import type { Metadata } from "next";
import { PortalShell } from "@/components/shell/PortalShell";

export const metadata: Metadata = { title: "㈜한별강화 거래처 포털", robots: { index: false, follow: false } };

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return <PortalShell>{children}</PortalShell>;
}
