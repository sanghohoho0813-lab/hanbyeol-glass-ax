/**
 * 알림 센터 — 업무 이벤트가 생기면 같은 트랜잭션에서 알림을 만든다 (화면 안 알림만 · 문자·카카오톡 발송 아님)
 *
 * 받는 범위(audience)는 DB 행 정책과 짝이다:
 *  - BIZ      : 대표·사무실 (거래처 요청·취소·문의·청구처럼 영업이 처리할 일)
 *  - STAFF    : 생산 담당까지 (수주 확정·작업 지시·불량·보류·취소) → 금액·거절 사유는 넣지 않는다
 *  - CUSTOMER : 그 거래처만 (customer_id 필수) → 내부 사유·보류 이유·다른 거래처 이름을 넣지 않는다
 * 알림 만들기에 실패해도 본래 업무(발주·출하)는 되돌리지 않는다 (savepoint).
 */
import { v } from "@/lib/shared/v";
import { elevated } from "../context";
import { atRisk, shipForecast } from "./common";
import { command, insertRow, newId, registerAfterHook, type Cx, type DomainEvent } from "../kernel";

type Audience = "BIZ" | "STAFF" | "CUSTOMER";
interface Draft {
  audience: Audience;
  kind: string;
  title: string;
  body?: string;
  href: string;
  caseNo?: string | null;
  customerId?: string | null;
  assignee?: string | null;
  urgent?: boolean;
}

const md = (d: unknown) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d) ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : "");
const cut = (s: unknown, n = 80) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n)}…` : t;
};
const join = (...p: (string | null | undefined | false)[]) => p.filter(Boolean).join(" · ");

interface Info {
  customerId: string;
  customer: string;
  caseNo: string;
  site: string;
  rfqId: string;
  orderId: string | null;
  assignee: string | null;
}

/** 이벤트 대상 → 사건 정보 (거래처·현장·화면 주소에 필요한 번호) */
async function infoOf(cx: Cx, by: { rfqId?: string; orderId?: string; quoteId?: string; shipmentId?: string }): Promise<Info | null> {
  const where = by.orderId ? `o.id = $1` : by.quoteId ? `r.id = (select rfq_id from quotes where id = $1)` : by.shipmentId ? `o.id = (select order_id from shipments where id = $1)` : `r.id = $1`;
  const r = (
    await cx.tx.query<{ customer_id: string; customer: string; case_no: string; site_name: string; rfq_id: string; order_id: string | null; assignee_member_id: string | null }>(
      `select r.customer_id, c.name as customer, r.case_no, coalesce(nullif(o.site_name, ''), r.site_name) as site_name, r.id as rfq_id, o.id as order_id, r.assignee_member_id
         from rfqs r join customers c on c.id = r.customer_id left join orders o on o.rfq_id = r.id where r.company_id = $2 and ${where} order by o.confirmed_at desc nulls last limit 1`,
      [by.orderId ?? by.quoteId ?? by.shipmentId ?? by.rfqId, cx.actor.companyId],
    )
  )[0];
  return r ? { customerId: r.customer_id, customer: r.customer, caseNo: r.case_no, site: r.site_name, rfqId: r.rfq_id, orderId: r.order_id, assignee: r.assignee_member_id } : null;
}

async function draftsFor(cx: Cx, e: DomainEvent): Promise<Draft[]> {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  const byCustomer = cx.actor.role === "customer";
  const out: Draft[] = [];
  const biz = (i: Info, kind: string, title: string, body: string, href: string, urgent = false) => out.push({ audience: "BIZ", kind, title: `${title} — ${i.customer}`, body, href, caseNo: i.caseNo, assignee: i.assignee, urgent });
  const staff = (i: Info, kind: string, title: string, body: string, href: string, urgent = false) => out.push({ audience: "STAFF", kind, title: `${title} — ${i.customer}`, body, href, caseNo: i.caseNo, urgent });
  // 거래처가 직접 한 일은 거래처에게 다시 알리지 않는다
  const cust = (i: Info, kind: string, title: string, body: string, href: string, urgent = false) => {
    if (!byCustomer) out.push({ audience: "CUSTOMER", kind, title, body, href, caseNo: i.caseNo, customerId: i.customerId, urgent });
  };
  switch (e.type) {
    case "RFQ_SUBMITTED": {
      const i = await infoOf(cx, { rfqId: e.entityId });
      if (i) biz(i, e.type, p.reorder ? "재주문 요청" : p.fromFix ? "대안 사양으로 다시 요청" : "새 견적 요청", join(i.caseNo, i.site, `${Number(p.lines ?? 0)}종`), `/ax/quotes/${i.rfqId}`);
      break;
    }
    case "QUOTE_CHANGE_REQUESTED":
    case "QUOTE_REJECTED": {
      const i = await infoOf(cx, { quoteId: e.entityId });
      if (i) biz(i, e.type, e.type === "QUOTE_REJECTED" ? "견적 거절" : "견적 변경 요청", join(i.caseNo, cut(p.reason ?? p.message)), `/ax/quotes/${i.rfqId}`, e.type === "QUOTE_CHANGE_REQUESTED");
      break;
    }
    case "RFQ_WITHDRAWN": {
      const i = await infoOf(cx, { rfqId: e.entityId });
      if (i) biz(i, e.type, "견적 요청 철회", join(i.caseNo, cut(p.reason)), `/ax/quotes/${i.rfqId}`);
      break;
    }
    case "QUOTE_SENT": {
      const i = await infoOf(cx, { quoteId: e.entityId });
      if (i) cust(i, e.type, "견적이 도착했습니다", join(i.caseNo, i.site), `/portal/rfq/${i.rfqId}`);
      break;
    }
    case "QUOTE_EXPIRED": {
      const i = await infoOf(cx, { quoteId: e.entityId });
      if (i) cust(i, e.type, "견적 유효기간이 지났습니다", join(i.caseNo, i.site, "변경 요청으로 새 견적을 받을 수 있습니다"), `/portal/rfq/${i.rfqId}`);
      break;
    }
    case "RFQ_DECLINED": {
      const i = await infoOf(cx, { rfqId: e.entityId });
      if (i) cust(i, e.type, "견적 요청에 회신이 왔습니다", join(i.caseNo, i.site, p.offered ? "만들 수 있는 사양을 함께 보냈습니다" : "이 사양으로는 제작이 어렵습니다"), `/portal/rfq/${i.rfqId}`);
      break;
    }
    case "ORDER_CONFIRMED":
    case "ORDER_AMENDED": {
      const i = await infoOf(cx, { orderId: e.entityId });
      if (!i) break;
      const due = md(p.promisedDate);
      // 견적을 계산한 날과 발주한 날이 다르다 → 발주가 확정된 지금 일정으로 약속일을 지킬 수 있는지 다시 본다 (내부 알림에만)
      const f = (await elevated(cx.tx, () => shipForecast(cx.tx, cx.today))).get(e.entityId);
      const tight = !!f && atRisk(f);
      staff(i, e.type, `${e.type === "ORDER_CONFIRMED" ? "수주 확정" : "주문 변경"}${tight ? " · 약속일 지키기 어려움" : ""}`, join(i.caseNo, i.site, due && `약속 출하 ${due}`, tight && (f.noSheet ? "맞는 원판 규격 없음" : `지금 기준 예상 ${md(f.ship)}`)), `/ax/orders/${e.entityId}`, tight);
      cust(i, e.type, e.type === "ORDER_CONFIRMED" ? "발주가 확정되었습니다" : "주문 내용이 변경되었습니다", join(i.caseNo, i.site, due && `약속 출하일 ${due}`), `/portal/orders/${e.entityId}`);
      break;
    }
    case "ORDER_CANCEL_REQUESTED": {
      const i = await infoOf(cx, { orderId: e.entityId });
      if (i) biz(i, e.type, "주문 취소 요청", join(i.caseNo, cut(p.reason)), `/ax/orders/${e.entityId}`, true);
      break;
    }
    case "ORDER_CANCELLED":
    case "ORDER_HELD":
    case "ORDER_RESUMED": {
      const i = await infoOf(cx, { orderId: e.entityId });
      if (!i) break;
      const [a, b] = e.type === "ORDER_CANCELLED" ? ["주문 취소", "주문이 취소되었습니다"] : e.type === "ORDER_HELD" ? ["주문 보류", "주문이 일시 보류되었습니다"] : ["주문 재개", "보류했던 주문을 다시 진행합니다"];
      // 보류·취소 사유는 내부 정보일 수 있어 거래처·생산 알림에 넣지 않는다 (화면에서 권한에 따라 확인)
      staff(i, e.type, a, join(i.caseNo, i.site), `/ax/orders/${e.entityId}`, e.type !== "ORDER_RESUMED");
      cust(i, e.type, b, join(i.caseNo, i.site), `/portal/orders/${e.entityId}`, e.type !== "ORDER_RESUMED");
      break;
    }
    case "DUE_CHANGED": {
      const i = await infoOf(cx, { orderId: e.entityId });
      if (!i) break;
      const move = `${md(p.from) || "미정"} → ${md(p.to)}`;
      staff(i, e.type, "약속 출하일 변경", join(i.caseNo, i.site, move), `/ax/orders/${e.entityId}`);
      // 거래처에는 안내문만 (내부 합의 기록·누구 사정인지는 보내지 않는다)
      cust(i, e.type, "출하일이 바뀌었습니다", join(i.caseNo, move, cut(p.note)), `/portal/orders/${e.entityId}`, true);
      break;
    }
    case "ORDER_LATE_RISK": {
      // 거래처 화면의 출하 예정일도 함께 바뀐다 → 담당자가 먼저 알고 연락하도록 내부에만 알린다
      const i = await infoOf(cx, { orderId: e.entityId });
      if (i) staff(i, e.type, "약속일을 넘기게 됐습니다", join(i.caseNo, `약속 ${md(p.due)}`, p.ship ? `예상 ${md(p.ship)}` : "맞는 원판 규격 없음", cut(p.reason, 40)), `/ax/orders/${e.entityId}`, true);
      break;
    }
    case "PRIORITY_CHANGED": {
      const i = await infoOf(cx, { orderId: e.entityId });
      if (i) staff(i, e.type, "작업 순서 변경", join(i.caseNo, i.site, Number(p.impacts ?? 0) > 0 && `다른 주문 ${Number(p.impacts)}건 일정 영향`), `/ax/orders/${e.entityId}`);
      break;
    }
    case "PLAN_RELEASED": {
      out.push({ audience: "STAFF", kind: e.type, title: `작업 지시 — ${String(p.planNo ?? "")}`, body: `주문 ${(p.orders as string[] | undefined)?.length ?? 0}건`, href: `/ax/production/plans/${e.entityId}` });
      // 한 주문이 재질별로 여러 계획에 나뉘어도 거래처에는 '생산 시작'을 한 번만
      for (const orderId of (p.orders as string[] | undefined) ?? []) {
        const i = await infoOf(cx, { orderId });
        if (!i) continue;
        const dup = await cx.tx.query(`select 1 from notifications where company_id = $1 and customer_id = $2 and kind = 'PRODUCTION_STARTED' and href = $3 limit 1`, [cx.actor.companyId, i.customerId, `/portal/orders/${orderId}`]);
        if (!dup.length) cust(i, "PRODUCTION_STARTED", "생산을 시작했습니다", join(i.caseNo, i.site), `/portal/orders/${orderId}`);
      }
      break;
    }
    case "DEFECT_FOUND": {
      const i = await infoOf(cx, { orderId: e.entityId });
      if (i) staff(i, e.type, `검사 불합격 ${Number(p.failed ?? 0)}장`, join(i.caseNo, "재제작 여부를 확인하세요"), `/ax/orders/${e.entityId}`, true);
      break;
    }
    case "SHIPMENT_PLANNED":
    case "SHIPMENT_DISPATCHED":
    case "SHIPMENT_DELIVERED":
    case "SHIPMENT_CANCELLED": {
      const i = await infoOf(cx, { shipmentId: e.entityId });
      if (!i?.orderId) break;
      const no = String(p.shipmentNo ?? "");
      const href = `/portal/orders/${i.orderId}`;
      if (e.type === "SHIPMENT_PLANNED") cust(i, e.type, `출하 예정일이 잡혔습니다${md(p.plannedDate) && ` (${md(p.plannedDate)})`}`, join(i.caseNo, i.site), href);
      if (e.type === "SHIPMENT_DISPATCHED") cust(i, e.type, "물건이 출발했습니다", join(i.caseNo, i.site, no), href);
      if (e.type === "SHIPMENT_CANCELLED") cust(i, e.type, "출하 일정이 취소되었습니다", join(i.caseNo, i.site, "담당자가 다시 안내드립니다"), href, true);
      if (e.type === "SHIPMENT_DELIVERED") {
        if (byCustomer) staff(i, e.type, "인수 확인", join(i.caseNo, no), `/ax/orders/${i.orderId}`);
        else cust(i, e.type, "인수 완료로 기록했습니다", join(i.caseNo, no), href);
      }
      break;
    }
    case "INVOICE_ISSUED":
    case "PAYMENT_RECORDED": {
      const i = await infoOf(cx, { orderId: String(p.orderId ?? "") });
      if (i) cust(i, e.type, e.type === "INVOICE_ISSUED" ? "청구서가 발행되었습니다" : "입금이 확인되었습니다", join(i.caseNo, String(p.invoiceNo ?? "")), `/portal/orders/${i.orderId}`);
      break;
    }
    case "INQUIRY_CREATED":
    case "INQUIRY_ANSWERED": {
      const q = (await cx.tx.query<{ subject: string; customer_id: string; case_no: string | null; customer: string; assignee_member_id: string | null }>(`select i.subject, i.customer_id, i.case_no, c.name as customer, i.assignee_member_id from inquiries i join customers c on c.id = i.customer_id where i.id = $1 and i.company_id = $2`, [e.entityId, cx.actor.companyId]))[0];
      if (!q) break;
      if (byCustomer) out.push({ audience: "BIZ", kind: e.type, title: `문의 — ${q.customer}`, body: cut(q.subject), href: `/ax/customers?tab=inquiries&i=${e.entityId}`, caseNo: q.case_no, assignee: q.assignee_member_id });
      else out.push({ audience: "CUSTOMER", kind: e.type, title: e.type === "INQUIRY_ANSWERED" ? "문의에 답변이 도착했습니다" : "담당자가 문의를 남겼습니다", body: cut(q.subject), href: `/portal/inquiries?i=${e.entityId}`, caseNo: q.case_no, customerId: q.customer_id });
      break;
    }
    case "REQUEST_REASSIGNED": {
      const who = String(p.to ?? "");
      if (!who || who === cx.actor.memberId) break;
      const isRfq = e.entityType === "rfq";
      const i = isRfq ? await infoOf(cx, { rfqId: e.entityId }) : null;
      out.push({ audience: "BIZ", kind: e.type, title: `담당자로 지정됨${i ? ` — ${i.customer}` : ""}`, body: join(i?.caseNo, i?.site) || "문의 답변 담당", href: isRfq ? `/ax/quotes/${e.entityId}` : `/ax/customers?tab=inquiries&i=${e.entityId}`, caseNo: i?.caseNo, assignee: who });
      break;
    }
  }
  return out;
}

/** 모든 명령 뒤: 이 명령이 남긴 업무 이벤트 → 알림 (같은 트랜잭션 — 업무가 취소되면 알림도 없다) */
registerAfterHook(async (cx: Cx) => {
  if (!cx.events.length) return;
  await cx.tx.query(`savepoint hb_notify`);
  try {
    // 거래처·생산 역할은 알림을 쓸 권한이 없다 → 서버가 정한 내용만 내부 권한으로 추가
    await elevated(cx.tx, async () => {
      for (const e of cx.events)
        for (const d of await draftsFor(cx, e))
          await insertRow(cx.tx, "notifications", {
            id: newId("ntf"),
            company_id: cx.actor.companyId,
            audience: d.audience,
            customer_id: d.customerId ?? null,
            kind: d.kind,
            title: d.title.slice(0, 160),
            body: (d.body ?? "").slice(0, 240),
            href: d.href,
            case_no: d.caseNo ?? null,
            assignee_member_id: d.assignee ?? null,
            actor_member_id: cx.actor.memberId,
            urgent: !!d.urgent,
            data_class: cx.dataClass,
            created_at: cx.now,
          });
    });
    await cx.tx.query(`release savepoint hb_notify`);
  } catch (err) {
    await cx.tx.query(`rollback to savepoint hb_notify`);
    console.error("[notify] 알림 생성 실패 (업무 기록은 유지)", cx.command, err instanceof Error ? err.message : err);
  }
});

/** 읽지 않은 알림으로 세는 기간 — 오래된 알림이 숫자로 쌓이지 않게 */
export const UNREAD_DAYS = 14;

export const readNotifications = command({
  name: "notify.read",
  roles: ["ceo", "office", "production", "customer"],
  args: v.obj({ ids: v.dflt(v.arr(v.id("ntf_"), { max: 100, label: "알림" }), []), all: v.dflt(v.bool(), false) }),
}).run(async (cx, a) => {
  // 읽을 수 있는 알림만 (행 정책) — 남의 알림 번호를 보내도 아무 일도 없다
  const r = await cx.tx.query(
    `insert into notification_reads (company_id, member_id, notification_id, read_at)
       select n.company_id, $1, n.id, $2 from notifications n
        where ${a.all ? `n.created_at > $3::timestamptz - interval '${UNREAD_DAYS} days'` : `n.id = any($3)`}
     on conflict (member_id, notification_id) do nothing returning notification_id`,
    [cx.actor.memberId, cx.now.toISOString(), a.all ? cx.now.toISOString() : a.ids],
  );
  return { read: r.length };
});
