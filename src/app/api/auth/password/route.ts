import type { NextRequest } from "next/server";
import { changePassword, createSession, logout, SESSION_COOKIE } from "@/server/auth";
import { asSystem } from "@/server/context";
import { assertSameOrigin, errorResponse, json, readJson, requireActor, setSessionCookie } from "@/server/http";
import { RULES, limit } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 비밀번호 변경 → 모든 기기 로그아웃 후 이 기기만 새 세션 */
export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req);
    const a = await requireActor(req);
    limit(RULES.login, `pw:${a.memberId}`);
    const b = await readJson(req, 5_000);
    await changePassword(a, b.current, b.next);
    await logout(req.cookies.get(SESSION_COOKIE)?.value);
    const s = await asSystem(async (tx) => {
      await tx.query(`delete from sessions where member_id = $1`, [a.memberId]);
      return createSession(tx, a.memberId, a.companyId, req.headers.get("user-agent") ?? "");
    });
    const res = json({ ok: true });
    setSessionCookie(res, req, s.token, s.expires);
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}
