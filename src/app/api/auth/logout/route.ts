import type { NextRequest } from "next/server";
import { logout, SESSION_COOKIE } from "@/server/auth";
import { assertSameOrigin, clearSessionCookie, errorResponse, json } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req);
    await logout(req.cookies.get(SESSION_COOKIE)?.value);
    const res = json({ ok: true });
    clearSessionCookie(res);
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}
