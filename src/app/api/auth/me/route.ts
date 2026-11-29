import type { NextRequest } from "next/server";
import { actorBody, errorResponse, json, renewCookie, sessionActor } from "@/server/http";
import { appMode } from "@/server/mode";
import { ensureReady } from "@/server/ready";
import { isSetupDone } from "@/server/system";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 로그인 사용자 + 배포 모드 + 최초 설정 여부 */
export async function GET(req: NextRequest) {
  try {
    await ensureReady();
    let renewed: Date | null = null;
    const a = await sessionActor(req, (d) => (renewed = d));
    const res = json({ me: a ? actorBody(a) : null, mode: appMode(), setupDone: await isSetupDone() });
    return renewCookie(res, req, renewed);
  } catch (e) {
    return errorResponse(e);
  }
}
