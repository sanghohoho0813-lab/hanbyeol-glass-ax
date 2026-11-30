import type { NextRequest } from "next/server";
import { assertSameOrigin, clientIp, errorResponse, json, readJson, requireActor } from "@/server/http";
import { isDemo } from "@/server/mode";
import { RULES, limit } from "@/server/rateLimit";
import { COURSE_STEPS, runCourseStep, type CourseCtx, type CourseStep } from "@/server/demoCourse";
import { AppError } from "@/lib/shared/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 시연 코스 한 단계 실행 (데모 배포 전용 · 로그인한 데모 사용자만) — 각 단계는 그 일을 하는 계정 권한으로 실제 명령 실행 */
export async function POST(req: NextRequest) {
  try {
    if (!isDemo()) return json({ error: "not found" }, 404);
    assertSameOrigin(req);
    await requireActor(req);
    limit(RULES.demoLogin, `course:${clientIp(req)}`);
    const b = await readJson(req, 4_000);
    if (!COURSE_STEPS.includes(b.step as CourseStep)) throw new AppError("VALIDATION", "알 수 없는 단계입니다.");
    const ctx = (b.ctx && typeof b.ctx === "object" ? b.ctx : {}) as CourseCtx;
    const out = await runCourseStep(b.step as CourseStep, ctx);
    return json({ ctx: out });
  } catch (e) {
    return errorResponse(e);
  }
}
