import type { NextRequest } from "next/server";
import { AppError } from "@/lib/shared/errors";
import { asSystem } from "@/server/context";
import { assertSameOrigin, clientIp, errorResponse, json, readJson } from "@/server/http";
import { insertRow, newId } from "@/server/kernel";
import { RULES, limit } from "@/server/rateLimit";
import { ensureReady } from "@/server/ready";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const s = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** 신규 거래처 등록 문의 (로그인 없음) — 잠재 거래처 + 후속 연락 활동으로 접수, 계정은 담당자가 확인 후 발급 */
export async function POST(req: NextRequest) {
  try {
    assertSameOrigin(req);
    limit(RULES.publicLead, `lead:${clientIp(req)}`);
    await ensureReady();
    const b = await readJson(req, 8_000);
    if (s(b.website, 50)) return json({ ok: true }); // 자동 입력 방지(허니팟)
    const company = s(b.companyName, 80);
    const contact = s(b.contactName, 40);
    const phone = s(b.phone, 30);
    const email = s(b.email, 120);
    const message = s(b.message, 1500);
    if (company.length < 2 || contact.length < 1 || (phone.length < 8 && !email.includes("@"))) throw new AppError("VALIDATION", "회사명·담당자·연락처(전화 또는 이메일)를 입력해주세요.");
    if (b.agree !== true) throw new AppError("VALIDATION", "개인정보 수집·이용에 동의해주세요.");
    await asSystem(async (tx) => {
      const co = (await tx.query<{ id: string; data_class: string }>(`select id, data_class from companies order by created_at limit 1`))[0];
      if (!co) throw new AppError("STATE", "아직 운영 준비 중입니다.");
      const id = newId("cus");
      const n = (await tx.query<{ value: number }>(`insert into counters (company_id, key, value) values ($1, 'customer', 1) on conflict (company_id, key) do update set value = counters.value + 1 returning value`, [co.id]))[0].value;
      await insertRow(tx, "customers", { id, company_id: co.id, code: `C${String(n).padStart(4, "0")}`, name: `${company} (등록 문의)`, phone, email, status: "PROSPECT", note: `[포털 등록 문의] 담당 ${contact}\n${message}`, data_class: co.data_class === "DEMO" ? "DEMO" : "LIVE" });
      await insertRow(tx, "crm_activities", { id: newId("crm"), company_id: co.id, customer_id: id, kind: "FOLLOWUP", summary: `포털 거래처 등록 문의 — ${contact} ${phone} ${email}`.trim(), due_on: new Date().toISOString().slice(0, 10), data_class: co.data_class === "DEMO" ? "DEMO" : "LIVE" });
    });
    return json({ ok: true });
  } catch (e) {
    return errorResponse(e, null, "lead");
  }
}
