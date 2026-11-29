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
    // 자료 이관 미리보기(최대 1,000행)만 큰 본문 허용 — 그 밖의 조회는 200KB
    const body = await readJson(req, 1_500_000);
    if (body.name !== "import.preview" && JSON.stringify(body).length > 200_000) throw new AppError("VALIDATION", "요청이 너무 큽니다.");
    const def = queryByName(body.name);
    if (!def) throw new AppError("NOT_FOUND", "알 수 없는 조회입니다.");
    // 내부 직원의 거래처 화면 미리보기: 같은 조회를 그 거래처 권한(RLS 포함)으로 실행 — 읽기 전용
    let runAs = actor;
    if (typeof body.previewCustomerId === "string" && def.name.startsWith("portal.")) {
      if (actor.role !== "ceo" && actor.role !== "office") throw new AppError("FORBIDDEN", "거래처 화면 미리보기 권한이 없습니다.");
      if (!/^cus_[A-Za-z0-9_\-]{6,40}$/.test(body.previewCustomerId)) throw new AppError("VALIDATION", "거래처가 올바르지 않습니다.");
      runAs = { ...actor, role: "customer", customerId: body.previewCustomerId };
    }
    const data = await executeQuery(def, runAs, body.args ?? {});
    return renewCookie(json({ data, at: new Date().toISOString() }), req, renewed);
  } catch (e) {
    return errorResponse(e, companyId, "query");
  }
}
