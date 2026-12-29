/** 알림 목록 — 내부(ax.notifications) · 거래처(portal.notifications). 보이는 범위는 DB 행 정책이 정한다 */
import { v } from "@/lib/shared/v";
import { UNREAD_DAYS } from "../domain/notify";
import { query, type Qx } from "../kernel";

interface Row {
  id: string;
  kind: string;
  title: string;
  body: string;
  href: string;
  case_no: string | null;
  urgent: boolean;
  created_at: Date | string;
  read: boolean;
  mine?: boolean;
}

async function list(qx: Qx, where: string, cols = "") {
  const me = qx.actor.memberId;
  const items = await qx.tx.query<Row>(
    `select n.id, n.kind, n.title, n.body, n.href, n.case_no, n.urgent, n.created_at, (rd.notification_id is not null) as read${cols}
       from notifications n left join notification_reads rd on rd.notification_id = n.id and rd.member_id = $1
      where ${where} order by n.created_at desc, n.id desc limit 50`,
    [me],
  );
  const unread = Number(
    (await qx.tx.query<{ n: number }>(`select count(*)::int as n from notifications n where ${where} and n.created_at > $2::timestamptz - interval '${UNREAD_DAYS} days' and not exists (select 1 from notification_reads rd where rd.notification_id = n.id and rd.member_id = $1)`, [me, qx.now.toISOString()]))[0].n,
  );
  return { items, unread, unreadDays: UNREAD_DAYS };
}

// 내가 한 일은 내 알림에 넣지 않는다 · 거래처용 알림은 내부 목록에 섞지 않는다
export const axNotifications = query({ name: "ax.notifications", roles: ["ceo", "office", "production"], args: v.obj({}) }).run((qx) => list(qx, `n.audience in ('BIZ','STAFF') and n.actor_member_id is distinct from $1`, `, coalesce(n.assignee_member_id = $1, false) as mine`));
export const portalNotifications = query({ name: "portal.notifications", roles: ["customer"], args: v.obj({}) }).run((qx) => list(qx, `n.audience = 'CUSTOMER' and $1::text is not null`));
