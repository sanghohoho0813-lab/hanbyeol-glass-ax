import type { NextRequest } from "next/server";
import { assertSameOrigin, clearSessionCookie, clientIp, errorResponse, json } from "@/server/http";
import { isDemo } from "@/server/mode";
import { RULES, limit } from "@/server/rateLimit";
import { resetDemo } from "@/server/ready";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 데모 초기화 (데모 배포 + DEMO DB에서만) — 모든 데모 데이터를 같은 시나리오로 다시 만든다 */
export async function POST(req: NextRequest) {
  try {
    if (!isDemo()) return json({ error: "not found" }, 404);
    assertSameOrigin(req);
    limit(RULES.demoReset, `reset:${clientIp(req)}`);
    await resetDemo();
    const res = json({ ok: true });
    clearSessionCookie(res);
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}
