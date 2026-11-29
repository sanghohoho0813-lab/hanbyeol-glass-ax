import type { Metadata } from "next";
import { AxShell } from "@/components/shell/AxShell";

export const metadata: Metadata = { title: "HANBYEOL GLASS AX · 내부 운영", robots: { index: false, follow: false } };

export default function AxLayout({ children }: { children: React.ReactNode }) {
  return <AxShell>{children}</AxShell>;
}
