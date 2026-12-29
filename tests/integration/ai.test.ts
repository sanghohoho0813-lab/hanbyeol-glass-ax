/**
 * AI 버튼 (v5.1 Q16) — 실제로 작동하는가 · 권한 밖 역할은 거부되는가 · 원가가 새지 않는가 · 입력에 따라 결과가 바뀌는가
 * 외부 AI 호출이 없다는 것도 확인한다 (처리 코드에 네트워크 호출 없음 · 결과에 작동 방식 표시).
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";
import { AI_ACTIONS, AI_MODE_LABEL, type AiActionId, type AiResult } from "@/lib/shared/aiRegistry";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
const NOW = new Date("2026-11-30T15:00:00+09:00");
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = <T = unknown>(key: string, name: string, args: unknown = {}) => K.executeQuery(R.queryByName(name)!, actor(key), args, NOW) as Promise<T>;
const ai = (key: string, actionId: AiActionId, extra: Record<string, unknown> = {}) => q<AiResult>(key, "ai.run", { actionId, ...extra });
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));

let rfqs: { id: string; verdict: string | null; status: string }[];
let inquiryId: string;

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
  rfqs = await q("ceo", "rfq.list");
  inquiryId = (await sys<{ id: string }>(`select id from inquiries order by created_at desc limit 1`))[0].id;
}, 600_000);

function shape(r: AiResult, id: AiActionId) {
  expect(r.actionId).toBe(id);
  expect(r.modeLabel).toBe(AI_MODE_LABEL);
  expect(["OK", "NO_DATA"]).toContain(r.status);
  expect(r.limits.length).toBeGreaterThan(0);
  expect(r.limits.join(" ")).toMatch(/학습된 AI|규칙/);
  expect(r.version).toBeTruthy();
}

describe("AI 버튼: 허용된 역할에서 실제 데이터로 결과를 낸다", () => {
  it("오늘 업무 정리 — 대표·영업·생산 모두 TOP1과 근거", async () => {
    for (const who of ["ceo", "office", "production"]) {
      const r = await ai(who, "AX_TODAY_BRIEFING");
      shape(r, "AX_TODAY_BRIEFING");
      expect(r.status).toBe("OK");
      expect(r.top?.title).toBeTruthy();
      expect(r.reasons.length + r.risks.length).toBeGreaterThan(0);
      for (const a of r.actions) expect(a.route).toMatch(/^\/ax/);
    }
  });

  it("견적 분석 — 견적마다 결과가 다르고(판정·추천), 제조 불가는 '제작 불가 회신'", async () => {
    const blocked = rfqs.find((x) => x.verdict === "BLOCKED");
    const ok = rfqs.find((x) => x.verdict && x.verdict !== "BLOCKED" && ["SUBMITTED", "IN_REVIEW", "CHANGE_REQUESTED"].includes(x.status));
    expect(blocked && ok).toBeTruthy();
    const a = await ai("ceo", "QUOTE_DECISION_ANALYSIS", { targetId: blocked!.id });
    const b = await ai("ceo", "QUOTE_DECISION_ANALYSIS", { targetId: ok!.id });
    shape(a, "QUOTE_DECISION_ANALYSIS");
    expect(a.top?.title).toMatch(/제작 불가/);
    expect(b.top?.title).not.toBe(a.top?.title);
    expect(b.draft?.text).toMatch(/견적을 보내드립니다/);
    expect(a.draft?.text).toMatch(/제작이 어렵습니다/);
  });

  it("견적 분석 — 이미 발송·수주된 견적은 단계에 맞는 문구 · 초안 금액은 실제 견적 금액", async () => {
    const sent = rfqs.find((x) => x.status === "QUOTED");
    const ordered = rfqs.find((x) => x.status === "CONVERTED");
    expect(sent && ordered).toBeTruthy();
    const s = await ai("office", "QUOTE_DECISION_ANALYSIS", { targetId: sent!.id });
    expect(s.top?.title).toMatch(/발송한 견적/);
    expect(s.draft?.text).toMatch(/검토 부탁드립니다/);
    const amount = (await sys<{ supply_amount: number }>(`select supply_amount from quotes where rfq_id = $1 order by revision desc limit 1`, [sent!.id]))[0].supply_amount;
    expect(s.draft?.text).toContain(Math.round(Number(amount)).toLocaleString("ko-KR"));
    const o = await ai("office", "QUOTE_DECISION_ANALYSIS", { targetId: ordered!.id });
    expect(o.top?.title).toMatch(/수주 완료/);
    expect(o.draft?.text).not.toMatch(/견적을 보내드립니다/);
  });

  it("생산계획 분석 — 계획 전 주문을 재질로 묶은 후보", async () => {
    const r = await ai("production", "PRODUCTION_MERGE_ANALYSIS");
    shape(r, "PRODUCTION_MERGE_ANALYSIS");
    // 데모 데이터에는 계획 전 주문이 있다 → 실제 결과여야 한다 (데이터 없음으로 통과하지 않게)
    expect(r.status).toBe("OK");
    expect(r.top?.title).toMatch(/재질 주문 \d+건|먼저 계획/);
  });

  it("불량 원인 분석 — 원인·유형 집계와 표본 크기 안내", async () => {
    const r = await ai("production", "QUALITY_CAUSE_ANALYSIS");
    shape(r, "QUALITY_CAUSE_ANALYSIS");
    // 데모 데이터에는 불합격 검사가 있다 → 실제 결과여야 한다
    expect(r.status).toBe("OK");
    expect(r.reasons.some((x) => /원인|유형|공정 중/.test(x.text))).toBe(true);
  });

  it("문의 회신 초안 — 초안만 만들고 보내지 않는다 (메시지 수 그대로)", async () => {
    const before = (await sys<{ n: number }>(`select count(*)::int as n from inquiry_messages where inquiry_id = $1`, [inquiryId]))[0].n;
    const r = await ai("office", "INQUIRY_REPLY_DRAFT", { targetId: inquiryId });
    shape(r, "INQUIRY_REPLY_DRAFT");
    expect(r.draft?.text).toMatch(/담당자님/);
    const after = (await sys<{ n: number }>(`select count(*)::int as n from inquiry_messages where inquiry_id = $1`, [inquiryId]))[0].n;
    expect(after).toBe(before);
  });

  it("거래처 품목 찾기 — 용도·크기에 따라 결과가 바뀐다 (난간→접합 · 샤워부스→강화 · 너무 크면 경고)", async () => {
    const a = await ai("custA", "PORTAL_PRODUCT_FINDER", { input: { use: "RAILING", widthMm: 1200, heightMm: 1000 } });
    const b = await ai("custA", "PORTAL_PRODUCT_FINDER", { input: { use: "SHOWER", widthMm: 900, heightMm: 2000 } });
    const c = await ai("custA", "PORTAL_PRODUCT_FINDER", { input: { use: "SHOWER", widthMm: 9000, heightMm: 9000 } });
    shape(a, "PORTAL_PRODUCT_FINDER");
    expect(a.actions[0].route).toBe("/portal/request?kind=LAMINATED");
    expect(b.actions[0].route).toBe("/portal/request?kind=TEMPERED");
    expect(c.risks.join(" ")).toMatch(/가공 범위.*넘습니다/);
    expect(b.risks).toEqual([]);
  });
});

describe("AI 버튼: 권한", () => {
  const forbidden: [string, AiActionId, Record<string, unknown>][] = [
    ["production", "QUOTE_DECISION_ANALYSIS", { targetId: "rfq_xxxxxxxxxxxx" }],
    ["office", "PRODUCTION_MERGE_ANALYSIS", {}],
    ["production", "INQUIRY_REPLY_DRAFT", { targetId: "inq_xxxxxxxxxxxx" }],
    ["custA", "AX_TODAY_BRIEFING", {}],
    ["custA", "QUALITY_CAUSE_ANALYSIS", {}],
    ["ceo", "PORTAL_PRODUCT_FINDER", { input: { use: "RAILING" } }],
  ];
  for (const [who, id, extra] of forbidden)
    it(`${who} → ${id} 거부`, async () => {
      await expect(ai(who, id, extra)).rejects.toThrow(/권한/);
    });

  it("등록부의 역할과 서버 처리가 같다 (모든 기능 × 모든 역할을 실제로 호출)", async () => {
    expect(Object.keys(AI_ACTIONS).length).toBeGreaterThanOrEqual(3);
    expect(Object.keys(AI_ACTIONS).length).toBeLessThanOrEqual(6);
    const okRfq = rfqs.find((x) => x.verdict && x.verdict !== "BLOCKED")!.id;
    const extra: Record<AiActionId, Record<string, unknown>> = {
      AX_TODAY_BRIEFING: {},
      QUOTE_DECISION_ANALYSIS: { targetId: okRfq },
      PRODUCTION_MERGE_ANALYSIS: {},
      QUALITY_CAUSE_ANALYSIS: {},
      INQUIRY_REPLY_DRAFT: { targetId: inquiryId },
      PORTAL_PRODUCT_FINDER: { input: { use: "WINDOW" } },
    };
    const roleOf: Record<string, string> = { ceo: "ceo", office: "office", production: "production", custA: "customer" };
    for (const d of Object.values(AI_ACTIONS))
      for (const who of Object.keys(roleOf)) {
        const allowed = d.roles.includes(roleOf[who] as never);
        const run = ai(who, d.id, extra[d.id]);
        if (allowed) await expect(run, `${who} ${d.id}`).resolves.toMatchObject({ actionId: d.id });
        else await expect(run, `${who} ${d.id}`).rejects.toThrow(/권한/);
      }
  });

  it("거래처는 회신 초안 기능 자체를 쓸 수 없다 (다른 거래처 문의 포함)", async () => {
    await expect(ai("custB", "INQUIRY_REPLY_DRAFT", { targetId: inquiryId })).rejects.toThrow(/권한/);
  });
});

describe("AI 버튼: 원가·내부 정보가 새지 않는다", () => {
  it("영업 견적 분석 결과에 대표 원가·마진율 숫자가 없다", async () => {
    for (const r of rfqs.filter((x) => x.verdict && x.verdict !== "BLOCKED").slice(0, 3)) {
      const c = (await sys<{ est_cost: number; est_margin_rate: number }>(`select qc.est_cost, qc.est_margin_rate from quote_costings qc join quotes q on q.id = qc.quote_id where q.rfq_id = $1 order by qc.created_at desc limit 1`, [r.id]))[0];
      const res = JSON.stringify(await ai("office", "QUOTE_DECISION_ANALYSIS", { targetId: r.id }));
      expect(res).not.toContain(Math.round(Number(c.est_cost)).toLocaleString("ko-KR"));
      expect(res).not.toMatch(/원가\s*[:：]?\s*\d|마진\s*\d+(\.\d+)?\s*%|estCost|estMarginRate/);
    }
  });

  it("생산 담당 결과에 금액(원)이 없다", async () => {
    for (const id of ["AX_TODAY_BRIEFING", "PRODUCTION_MERGE_ANALYSIS", "QUALITY_CAUSE_ANALYSIS"] as AiActionId[]) {
      const res = JSON.stringify(await ai("production", id));
      expect(res, id).not.toMatch(/\d[\d,]*\s*원(?!판)/);
    }
  });

  it("거래처 품목 찾기 결과에 원가·단가·다른 거래처가 없다", async () => {
    const res = JSON.stringify(await ai("custA", "PORTAL_PRODUCT_FINDER", { input: { use: "FACADE", widthMm: 1500, heightMm: 2400 } }));
    expect(res).not.toMatch(/원가|단가|마진|cus_/);
  });
});

describe("AI 버튼: 기록·외부 호출 없음", () => {
  it("실행마다 ai_action_log에 한 줄 (결과 본문은 남기지 않음) · 영업·생산 DB 역할은 이 표를 읽을 수 없다", async () => {
    const n = (await sys<{ n: number }>(`select count(*)::int as n from ai_action_log`))[0].n;
    expect(n).toBeGreaterThan(10);
    const cols = (await sys<{ column_name: string }>(`select column_name from information_schema.columns where table_name = 'ai_action_log'`)).map((x) => x.column_name);
    expect(cols).not.toContain("result");
    await expect(C.withActor(actor("office"), (tx) => tx.query(`select count(*) from ai_action_log`))).rejects.toThrow(/permission denied/i);
  });

  it("처리 코드에 네트워크 호출·외부 AI SDK가 없다", () => {
    const src = readFileSync("src/server/queries/ai.ts", "utf8");
    expect(src).not.toMatch(/fetch\(|https?:\/\/|anthropic|openai|XMLHttpRequest/);
  });
});

describe("AI 버튼: 사용 지표", () => {
  const choose = (key: string, args: unknown) => K.executeCommand(R.commandByName("ai.choose")!, actor(key), args, { idemKey: `ai-choose-${++n}-aaaaaaaa`, requestId: "t", isDemo: true, now: NOW }).then((r) => r.result as { recorded: boolean });
  let n = 0;
  type Usage = { ai: { days: number; actions: { id: string; runs: number; users: number; ok: number; next: number; draft: number }[] } };
  const usage = async (key = "ceo") => (await q<Usage>(key, "evidence.overview", {})).ai.actions;

  it("결과에서 고른 것은 본인 실행에만 · 한 번만 기록된다", async () => {
    const res = await ai("office", "QUOTE_DECISION_ANALYSIS", { targetId: rfqs[0].id });
    expect(res.runId).toMatch(/^air_/);
    const before = (await usage()).find((x) => x.id === "QUOTE_DECISION_ANALYSIS")!;
    // 다른 사람(대표·거래처)이 실행 번호를 알아도 기록할 수 없다
    expect(await choose("ceo", { runId: res.runId, choice: "NEXT" })).toEqual({ recorded: false });
    expect(await choose("custA", { runId: res.runId, choice: "NEXT" })).toEqual({ recorded: false });
    expect(await choose("office", { runId: res.runId, choice: "DRAFT_COPY" })).toEqual({ recorded: true });
    expect(await choose("office", { runId: res.runId, choice: "NEXT" })).toEqual({ recorded: false });
    const after = (await usage()).find((x) => x.id === "QUOTE_DECISION_ANALYSIS")!;
    expect(after).toMatchObject({ runs: before.runs, draft: before.draft + 1, next: before.next });
    await expect(choose("office", { runId: res.runId, choice: "DONE" })).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("화면 숫자 = 기록 수 · 선택은 실행보다 많을 수 없다 · 누가 눌렀는지는 돌려주지 않는다", async () => {
    const rows = await sys<{ action_id: string; n: number; m: number }>(`select action_id, count(*)::int as n, count(distinct member_id)::int as m from ai_action_log where data_class = 'DEMO' group by 1`);
    for (const who of ["ceo", "office", "production"]) {
      const list = await usage(who);
      expect(list.map((x) => x.id).sort()).toEqual(Object.keys(AI_ACTIONS).sort());
      for (const x of list) {
        const r = rows.find((y) => y.action_id === x.id);
        expect([x.runs, x.users], `${who} ${x.id}`).toEqual([r?.n ?? 0, r?.m ?? 0]);
        expect(x.next + x.draft).toBeLessThanOrEqual(x.runs);
        expect(x.ok).toBeLessThanOrEqual(x.runs);
      }
      expect(JSON.stringify(list)).not.toMatch(/mem_|member/);
    }
  });
});
