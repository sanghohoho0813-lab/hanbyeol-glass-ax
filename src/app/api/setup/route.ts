import type { NextRequest } from "next/server";
import { login } from "@/server/auth";
import { actorBody, assertSameOrigin, clientIp, errorResponse, json, readJson, setSessionCookie } from "@/server/http";
import { appMode } from "@/server/mode";
import { RULES, limit } from "@/server/rateLimit";
import { AppError } from "@/lib/shared/errors";
import { isSetupDone, setupCompany } from "@/server/system";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return json({ mode: appMode(), setupDone: await isSetupDone(), codeRequired: !!process.env.SETUP_CODE || (process.env.NODE_ENV === "production" && !!process.env.VERCEL) });
  } catch (e) {
    return errorResponse(e);
  }
}

/** 빈 운영 DB 최초 설정 — 회사가 하나도 없을 때 1번만. 운영(Vercel)에서는 SETUP_CODE 필수 */
export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req);
    limit(RULES.setup, `setup:${clientIp(req)}`);
    if (appMode() !== "live") throw new AppError("FORBIDDEN", "데모 배포는 최초 설정을 쓰지 않습니다 (자동으로 데모 데이터가 만들어집니다).");
    const b = await readJson(req, 10_000);
    const code = process.env.SETUP_CODE?.trim();
    if (process.env.NODE_ENV === "production" && process.env.VERCEL && !code) throw new AppError("CONFIG", "운영 배포에는 SETUP_CODE 환경변수가 필요합니다.");
    if (code && b.setupCode !== code) throw new AppError("FORBIDDEN", "설정 코드가 올바르지 않습니다.");
    await setupCompany({ companyName: String(b.companyName ?? ""), bizNo: String(b.bizNo ?? ""), ceoName: String(b.ceoName ?? ""), email: String(b.email ?? ""), password: String(b.password ?? "") });
    const r = await login(b.email, b.password, req.headers.get("user-agent") ?? "");
    const res = json({ me: actorBody(r.actor) });
    setSessionCookie(res, req, r.token, r.expires);
    return res;
  } catch (e) {
    return errorResponse(e, null, "setup");
  }
}
