import type { NextRequest } from "next/server";
import { AppError } from "@/lib/shared/errors";
import { errorResponse, json, requireActor } from "@/server/http";
import { opsStatus } from "@/server/opsStatus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const a = await requireActor(req);
    if (a.role !== "ceo" && a.role !== "office") throw new AppError("FORBIDDEN", "권한이 없습니다.");
    return json(await opsStatus(a));
  } catch (e) {
    return errorResponse(e);
  }
}
