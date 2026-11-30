import { asSystem } from "@/server/context";
import { errorResponse, json } from "@/server/http";
import { ephemeralDemoDb, isDemo } from "@/server/mode";
import { ensureReady } from "@/server/ready";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 데모 배포: 원클릭 로그인용 데모 계정 목록 (운영 배포에서는 404) */
export async function GET() {
  try {
    if (!isDemo()) return json({ error: "not found" }, 404);
    await ensureReady();
    const rows = await asSystem((tx) =>
      tx.query<{ id: string; name: string; title: string; role: string; customer_name: string | null }>(
        `select m.id, m.name, m.title, m.role, c.name as customer_name from members m join companies co on co.id = m.company_id left join customers c on c.id = m.customer_id where co.data_class = 'DEMO' and m.active order by case m.role when 'ceo' then 1 when 'office' then 2 when 'production' then 3 else 4 end, c.name`,
      ),
    );
    // temporaryDb: 공유 DB 없이 서버 메모리 임시 DB로 도는 데모 (화면에 정직하게 알림)
    return json({ accounts: rows.map((r) => ({ id: r.id, name: r.name, title: r.title, role: r.role, customerName: r.customer_name })), temporaryDb: ephemeralDemoDb() });
  } catch (e) {
    return errorResponse(e);
  }
}
