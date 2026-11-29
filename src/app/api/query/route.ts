import type { NextRequest } from "next/server";
import { AppError } from "@/lib/shared/errors";
import { errorResponse, json, readJson, renewCookie, requireActor } from "@/server/http";
import { executeQuery } from "@/server/kernel";
import { RULES, limit } from "@/server/rateLimit";
import { queryByName } from "@/server/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 화면 조회 { name, args } — 역할별 서버 DTO (거래처에는 내부 원가·마진·타 거래처 정보가 전송되지 않음) */
export async function POST(req: NextRequest) {
  let companyId: string | null = null;
  try {
    let renewed: Date | null = null;
    const actor = await requireActor(req, (d) => (renewed = d));
    companyId = actor.companyId;
    limit(RULES.queries, `q:${actor.memberId}`);
    const body = await readJson(req, 200_000);
    const def = queryByName(body.name);
    if (!def) throw new AppError("NOT_FOUND", "알 수 없는 조회입니다.");
    const data = await executeQuery(def, actor, body.args ?? {});
    return renewCookie(json({ data, at: new Date().toISOString() }), req, renewed);
  } catch (e) {
    return errorResponse(e, companyId, "query");
  }
}
