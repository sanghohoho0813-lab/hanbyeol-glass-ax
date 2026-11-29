import type { NextRequest } from "next/server";
import { demoLogin } from "@/server/auth";
import { actorBody, assertSameOrigin, clientIp, errorResponse, json, readJson, setSessionCookie } from "@/server/http";
import { isDemo } from "@/server/mode";
import { RULES, limit } from "@/server/rateLimit";
import { ensureReady } from "@/server/ready";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 데모 배포 전용: 데모 계정으로 바로 로그인 (실제 세션·실제 서버 권한) */
export async function POST(req: NextRequest) {
  try {
    if (!isDemo()) return json({ error: "not found" }, 404);
    assertSameOrigin(req);
    limit(RULES.demoLogin, `demo:${clientIp(req)}`);
    await ensureReady();
    const b = await readJson(req, 2_000);
    if (typeof b.memberId !== "string") return json({ error: "계정을 선택해주세요." }, 400);
    const r = await demoLogin(b.memberId, req.headers.get("user-agent") ?? "");
    const res = json({ me: actorBody(r.actor) });
    setSessionCookie(res, req, r.token, r.expires);
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}
