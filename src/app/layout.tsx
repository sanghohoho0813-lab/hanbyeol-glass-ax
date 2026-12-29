import type { Metadata, Viewport } from "next";
import "@fontsource/noto-sans-kr/400.css";
import "@fontsource/noto-sans-kr/500.css";
import "@fontsource/noto-sans-kr/600.css";
import "@fontsource/noto-sans-kr/700.css";
import "@fontsource/noto-sans-kr/800.css";
import "./globals.css";
import { themeCss, DEFAULT_THEME } from "@/lib/theme/themes";
import { BOOT_SCRIPT } from "@/lib/client/prefs";
import { LOAD_GUARD } from "@/lib/client/loadGuard";
import { Providers } from "@/components/shell/Providers";

export const metadata: Metadata = {
  title: { default: "HANBYEOL GLASS — 강화·배강도·접합유리 B2B 견적·발주", template: "%s · HANBYEOL GLASS" },
  description: "㈜한별강화 — 강화유리·배강도유리·접합유리 맞춤 가공. 규격 입력으로 견적 요청, 생산 진행 확인, 간편 재주문.",
  applicationName: "HANBYEOL GLASS AX",
  openGraph: { title: "HANBYEOL GLASS", description: "강화·배강도·접합유리 B2B 견적·발주 플랫폼", type: "website", locale: "ko_KR" },
  icons: { icon: "/icon.svg" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" data-theme={DEFAULT_THEME} data-font="m" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: LOAD_GUARD }} />
        <script dangerouslySetInnerHTML={{ __html: BOOT_SCRIPT }} />
        <style dangerouslySetInnerHTML={{ __html: themeCss() }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
