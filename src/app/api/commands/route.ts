import type { NextRequest } from "next/server";
import { AppError } from "@/lib/shared/errors";
import { assertSameOrigin, errorResponse, json, readJson, requireActor } from "@/server/http";
import { executeCommand } from "@/server/kernel";
import { isDemo } from "@/server/mode";
import { RULES, limit } from "@/server/rateLimit";
import { commandByName } from "@/server/registry";
import { autoIntake } from "@/server/system";
import { signOutMember } from "@/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** { name, args } + 헤더 Idempotency-Key → 권한·검증·트랜잭션 실행. 같은 키 재전송은 저장된 결과 반환 */
export async function POST(req: NextRequest) {
  let companyId: string | null = null;
  try {
    assertSameOrigin(req);
    const actor = await requireActor(req);
    companyId = actor.companyId;
    limit(RULES.commands, `cmd:${actor.memberId}`);
    const body = await readJson(req, 3_000_000);
    const def = commandByName(body.name);
    if (!def) throw new AppError("NOT_FOUND", "알 수 없는 명령입니다.");
    const idemKey = req.headers.get("idempotency-key") ?? "";
    const r = await executeCommand(def, actor, body.args ?? {}, { idemKey, requestId: crypto.randomUUID(), isDemo: isDemo() });
    // 비밀번호 초기화·계정 중지: 그 사람의 기존 로그인을 모두 끝낸다
    const signOut = (r.result as { signOut?: boolean } | null)?.signOut;
    const target = (body.args as { memberId?: unknown } | undefined)?.memberId;
    if (signOut && typeof target === "string") await signOutMember(target);
    // 거래처 견적 요청 → 내부 AX 자동 접수 (제조가능성·최적화·원가·납기 계산 → 초안 견적)
    let intake: unknown = null;
    if (!r.replayed && ["rfq.submit", "rfq.update", "order.reorder"].includes(def.name)) {
      const res = r.result as { rfqId?: string; duplicate?: boolean };
      if (res.rfqId && !res.duplicate) intake = await autoIntake(actor.companyId, res.rfqId, idemKey || crypto.randomUUID(), isDemo());
    }
    return json({ result: r.result, replayed: r.replayed, events: r.events, intake: intake ? "computed" : null });
  } catch (e) {
    return errorResponse(e, companyId, "commands");
  }
}
