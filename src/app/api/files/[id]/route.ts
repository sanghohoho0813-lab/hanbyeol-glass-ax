import { NextResponse, type NextRequest } from "next/server";
import { withActor } from "@/server/context";
import { errorResponse, json, requireActor } from "@/server/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 첨부 내려받기 — RLS가 권한 없는 파일을 0행으로 돌려준다 (다른 거래처·내부 전용 파일) */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor(req);
    const { id } = await ctx.params;
    if (!/^fil_[A-Za-z0-9_\-]{6,40}$/.test(id)) return json({ error: "파일을 찾을 수 없습니다." }, 404);
    const f = await withActor(actor, async (tx) => (await tx.query<{ name: string; mime: string; data: Uint8Array | Buffer }>(`select name, mime, data from files where id = $1 and deleted_at is null`, [id]))[0]);
    if (!f) return json({ error: "파일을 찾을 수 없습니다." }, 404);
    const body = f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data as ArrayBuffer);
    return new NextResponse(new Uint8Array(body), {
      headers: {
        "Content-Type": f.mime,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
