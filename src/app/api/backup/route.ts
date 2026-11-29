import { NextResponse, type NextRequest } from "next/server";
import { AppError } from "@/lib/shared/errors";
import { dumpCompany, packBackup } from "@/server/backup";
import { errorResponse, requireActor } from "@/server/http";
import { withActor } from "@/server/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 전체 백업 내려받기 (대표자만) — 기록: 감사로그 */
export async function GET(req: NextRequest) {
  try {
    const a = await requireActor(req);
    if (a.role !== "ceo") throw new AppError("FORBIDDEN", "백업은 대표자만 내려받을 수 있습니다.");
    const b = await dumpCompany(a.companyId);
    await withActor(a, (tx) => tx.query(`insert into audit_log (company_id, actor_member_id, actor_role, command, entity_type, entity_id, after) values ($1,$2,$3,'backup.download','company',$1,$4)`, [a.companyId, a.memberId, a.role, JSON.stringify(b.counts)]));
    const day = new Date().toISOString().slice(0, 10);
    return new NextResponse(new Uint8Array(packBackup(b)), { headers: { "Content-Type": "application/gzip", "Content-Disposition": `attachment; filename="hanbyeol-glass-ax-backup-${day}.json.gz"`, "Cache-Control": "no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
