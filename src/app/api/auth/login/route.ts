import type { NextRequest } from "next/server";
import { login } from "@/server/auth";
import { actorBody, assertSameOrigin, clientIp, errorResponse, json, readJson, setSessionCookie } from "@/server/http";
import { RULES, limit } from "@/server/rateLimit";
import { ensureReady } from "@/server/ready";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req);
    limit(RULES.login, `login:${clientIp(req)}`);
    await ensureReady();
    const b = await readJson(req, 10_000);
    const r = await login(b.email, b.password, req.headers.get("user-agent") ?? "");
    const res = json({ me: actorBody(r.actor) });
    setSessionCookie(res, req, r.token, r.expires);
    return res;
  } catch (e) {
    return errorResponse(e, null, "login");
  }
}
