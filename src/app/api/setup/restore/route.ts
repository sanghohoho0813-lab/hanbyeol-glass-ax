import type { NextRequest } from "next/server";
import { appMode, ephemeralDemoDb } from "@/server/mode";
import { AppError } from "@/lib/shared/errors";
import { restoreBackup, unpackBackup } from "@/server/backup";
import { assertSameOrigin, clientIp, errorResponse, json } from "@/server/http";
import { RULES, limit } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 빈 DB에 백업 복원 (운영은 SETUP_CODE 필수) */
export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req);
    // 설정 없는 공개 데모(서버 메모리 임시 DB)에서는 복원 금지 — 새로 뜬 서버의 빈 DB에 누군가 만든 백업을 먼저 넣을 수 있기 때문
    if (ephemeralDemoDb()) throw new AppError("FORBIDDEN", "이 데모 서버에서는 백업 복원을 쓸 수 없습니다.");
    limit(RULES.setup, `restore:${clientIp(req)}`);
    const form = await req.formData();
    const code = process.env.SETUP_CODE?.trim();
    // 운영(live) 배포는 어디에 설치하든 설정 코드 필수 — 빈 DB를 먼저 차지하는 사람이 회사를 만들거나 복원하지 못하게
    if (appMode() === "live" && !code) throw new AppError("CONFIG", "운영 배포에는 SETUP_CODE 환경변수가 필요합니다.");
    if (code && form.get("setupCode") !== code) throw new AppError("FORBIDDEN", "설정 코드가 올바르지 않습니다.");
    const file = form.get("file");
    if (!(file instanceof File) || file.size <= 0) throw new AppError("VALIDATION", "백업 파일을 선택해주세요.");
    if (file.size > 40 * 1024 * 1024) throw new AppError("VALIDATION", "백업 파일이 너무 큽니다 (40MB 이하).");
    const b = unpackBackup(new Uint8Array(await file.arrayBuffer()));
    const r = await restoreBackup(b);
    return json({ ok: true, ...r });
  } catch (e) {
    return errorResponse(e, null, "restore");
  }
}
