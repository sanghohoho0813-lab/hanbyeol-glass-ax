/**
 * AI 버튼 사용 기록 — "보였다"가 아니라 "눌렀고, 결과에서 무엇을 골랐는가"만 남긴다.
 * 고른 것은 업무 완료가 아니다: 실제 업무 결과는 업무 이벤트·실증 기록에서 따로 센다.
 */
import { v } from "@/lib/shared/v";
import { elevated } from "../context";
import { command } from "../kernel";

export const chooseAi = command({
  name: "ai.choose",
  roles: ["ceo", "office", "production", "customer"],
  args: v.obj({ runId: v.id("air_"), choice: v.oneOf(["NEXT", "DRAFT_COPY", "DRAFT_APPLY"] as const) }),
}).run(async (cx, a) => {
  // 본인이 실행한 결과에만 · 처음 고른 것만 (같은 결과를 여러 번 눌러도 1회)
  const r = await elevated(cx.tx, () =>
    cx.tx.query(`update ai_action_log set chosen = $1, chosen_at = $2 where run_id = $3 and member_id = $4 and company_id = $5 and chosen is null returning seq`, [a.choice, cx.now.toISOString(), a.runId, cx.actor.memberId, cx.actor.companyId]),
  );
  return { recorded: r.length === 1 };
});
