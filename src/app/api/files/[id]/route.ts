import { NextResponse, type NextRequest } from "next/server";
import { errorResponse, json, sessionActor } from "@/server/http";
import { assertDeployment } from "@/server/system";
import { readFileByLink, readFileForActor, type StoredFile } from "@/server/files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 첨부 내려받기
 * - 로그인: 행 보안이 공개 범위·거래처를 거른다 (다른 거래처·내부 전용·대표 전용은 404)
 * - 만료 링크(?m=&e=&s=): 서명·만료 확인 후 발급자의 현재 권한으로 (로그인 불필요 · 10분)
 * 모든 내려받기는 기록된다 (file_access_log)
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    if (!/^fil_[A-Za-z0-9_\-]{6,40}$/.test(id)) return json({ error: "파일을 찾을 수 없습니다." }, 404);
    await assertDeployment();
    const sp = req.nextUrl.searchParams;
    let f: StoredFile | null = null;
    if (sp.get("s")) {
      f = await readFileByLink(id, sp.get("m") ?? "", Number(sp.get("e")), sp.get("s") ?? "");
      if (!f) return json({ error: "링크가 만료되었거나 더 이상 열 수 없는 파일입니다. 담당자에게 새 링크를 요청하세요." }, 404);
    } else {
      const actor = await sessionActor(req);
      if (!actor) return json({ error: "로그인이 필요합니다." }, 401);
      f = await readFileForActor(actor, id);
      if (!f) return json({ error: "파일을 찾을 수 없습니다." }, 404);
    }
    return new NextResponse(new Uint8Array(f.data), {
      headers: {
        "Content-Type": f.mime,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
