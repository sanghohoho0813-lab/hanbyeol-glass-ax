import type { NextConfig } from "next";

const PROD = process.env.NODE_ENV === "production";

/**
 * 설정 없는 Vercel 데모(DATABASE_URL 없음 → 서버 메모리 임시 DB)에서는 모든 /api/* 를 한 함수(/api/gw)로 모은다.
 * Vercel이 경로별로 함수를 나누면 함수마다 임시 DB가 따로 생겨 로그인과 조회가 서로 다른 DB를 보기 때문이다.
 * 공유 DB가 있는 배포·운영은 원래 경로를 그대로 쓴다. 로컬 시험: HB_SINGLE_API=1
 */
const SINGLE_API = process.env.HB_SINGLE_API === "1" || (!!process.env.VERCEL && !process.env.DATABASE_URL?.trim() && process.env.APP_MODE?.trim().toLowerCase() !== "live");

/**
 * 보안 헤더
 * - CSP: 외부 스크립트·글꼴·연결 차단 (자체 호스팅 글꼴·이미지만). 테마 부트 스크립트·Next 인라인 데이터 때문에 script-src 'unsafe-inline'.
 * - frame-ancestors 'self': 같은 주소 안에서만 휴대폰 미리보기(iframe) 허용
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self'",
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const nextConfig: NextConfig = {
  // E2E 테스트는 별도 빌드 폴더(.next-e2e)를 써서 개발 서버(.next)와 섞이지 않게 한다
  distDir: process.env.NEXT_DIST_DIR || ".next",
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ["@electric-sql/pglite", "postgres"],
  env: { NEXT_PUBLIC_APP_MODE: process.env.APP_MODE ?? "demo" },
  // 데모 배포: 첫 화면은 AX 업무 화면 (공개 홈은 /?public=1) — 운영(APP_MODE=live) 빌드에는 없음
  async redirects() {
    if ((process.env.APP_MODE?.trim().toLowerCase() ?? "demo") === "live") return [];
    return [{ source: "/", destination: "/ax", permanent: false, missing: [{ type: "query", key: "public" }] }];
  },
  async rewrites() {
    return { beforeFiles: SINGLE_API ? [{ source: "/api/:path((?!gw/).*)", destination: "/api/gw/:path" }] : [], afterFiles: [], fallback: [] };
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: PROD ? CSP : "frame-ancestors 'self'" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "geolocation=(), camera=(), microphone=(), payment=(), usb=(), interest-cohort=()" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
        ],
      },
      { source: "/ax/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/portal/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/api/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ];
  },
};

export default nextConfig;
