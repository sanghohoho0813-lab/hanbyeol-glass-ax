import { asSystem } from "@/server/context";
import { activeConfig } from "@/server/domain/common";
import { errorResponse, json } from "@/server/http";
import { ensureReady } from "@/server/ready";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 공개: 현재 제조조건의 가공 가능 범위만 (두께·크기 한계·확인 상태). 원가·단가·생산 정보는 포함하지 않는다 */
export async function GET() {
  try {
    await ensureReady();
    const out = await asSystem(async (tx) => {
      const co = (await tx.query<{ id: string }>(`select id from companies order by created_at limit 1`))[0];
      if (!co) return null;
      await tx.query(`select set_config('app.company_id', $1, true)`, [co.id]);
      const cfg = await activeConfig(tx);
      return { status: cfg.status, version: cfg.version, thickness: cfg.thickness, sizeLimits: { TEMPER: cfg.sizeLimits.TEMPER, HS: cfg.sizeLimits.HS, LAMINATED: cfg.sizeLimits.LAMINATED }, laminating: { maxLayers: cfg.laminating.maxLayers } };
    });
    return json({ capabilities: out }, 200, { "Cache-Control": "public, max-age=300" });
  } catch (e) {
    return errorResponse(e);
  }
}
