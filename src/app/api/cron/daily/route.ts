import type { NextRequest } from "next/server";
import { asSystem, withActor, type Actor } from "@/server/context";
import { dataClassOf } from "@/server/auth";
import { json } from "@/server/http";
import { syncEvidence } from "@/server/domain/evidence";
import { todaySeoul } from "@/lib/engine/calendar";
import type { DataClass } from "@/lib/shared/roles";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 매일 점검 (Vercel Cron · Authorization: Bearer CRON_SECRET): 유효기간 지난 견적 만료 · 실증 동기화 */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "unauthorized" }, 401);
  const companies = await asSystem((tx) => tx.query<{ id: string; data_class: DataClass; settings: { practiceMode?: boolean } }>(`select id, data_class, settings from companies`));
  const today = todaySeoul();
  const out: Record<string, unknown> = {};
  for (const c of companies) {
    const actor: Actor = { memberId: "system:cron", companyId: c.id, role: "office", customerId: null, name: "매일 점검", email: "", title: "시스템", dataClass: dataClassOf(c.data_class, c.settings), mustChangePassword: false };
    out[c.id] = await withActor(actor, async (tx) => {
      const exp = await tx.query<{ id: string; case_no: string; customer_id: string; rfq_id: string }>(`update quotes set status = 'EXPIRED', version = version + 1, updated_at = now() where status in ('SENT','ACCEPTED') and valid_until < $1 returning id, case_no, customer_id, rfq_id`, [today]);
      for (const q of exp) {
        await tx.query(`update rfqs set status = 'EXPIRED', version = version + 1, updated_at = now() where id = $1 and status = 'QUOTED'`, [q.rfq_id]);
        await tx.query(`insert into domain_events (company_id, type, case_no, entity_type, entity_id, actor_member_id, actor_role, customer_id, data_class, command, command_id) values ($1,'QUOTE_EXPIRED',$2,'quote',$3,'system:cron','office',$4,$5,'cron.daily',$6)`, [c.id, q.case_no, q.id, q.customer_id, actor.dataClass, `cron-${q.id}`]);
      }
      const synced = await syncEvidence(tx, c.id, new Date());
      return { expired: exp.length, synced };
    });
  }
  return json({ ok: true, today, companies: out });
}
