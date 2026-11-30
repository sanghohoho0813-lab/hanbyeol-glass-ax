import type { NextRequest } from "next/server";
import { getUiPrefs, saveUiPrefs } from "@/server/auth";
import { assertSameOrigin, errorResponse, json, readJson, requireActor } from "@/server/http";
import { appMode } from "@/server/mode";
import { RULES, limit } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 사용자 화면 설정 (v5.1 보기 방식: 기본 보기 / 간편하게 보기)
 * 운영: 사용자 계정에 저장 → 다른 기기·다시 로그인에도 유지
 * 데모: 여러 사람이 같은 데모 계정을 쓰므로 저장하지 않는다 (브라우저에만 저장 · 응답은 빈 설정)
 */
export async function GET(req: NextRequest) {
  try {
    const a = await requireActor(req);
    return json({ prefs: appMode() === "live" ? await getUiPrefs(a.memberId) : {}, stored: appMode() === "live" ? "account" : "browser" });
  } catch (e) {
    return errorResponse(e);
  }
}

export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req);
    const a = await requireActor(req);
    limit(RULES.commands, `prefs:${a.memberId}`);
    const b = await readJson(req, 2_000);
    if (appMode() !== "live") return json({ prefs: {}, stored: "browser" });
    return json({ prefs: await saveUiPrefs(a.memberId, b), stored: "account" });
  } catch (e) {
    return errorResponse(e);
  }
}
