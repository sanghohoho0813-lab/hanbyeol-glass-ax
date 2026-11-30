/**
 * 첨부 목록·공유 링크 — 행 보안이 공개 범위를 거르므로 같은 조회라도 역할마다 보이는 파일이 다르다
 * 주문 하나에 연결된 자료: 견적 요청 도면(RFQ) · 주문 자료(ORDER) · 검사 사진(INSPECTION) · 출하 서류(SHIPMENT)
 */
import { v } from "@/lib/shared/v";
import { AppError } from "@/lib/shared/errors";
import { query, type Qx } from "../kernel";
import { issueFileLinkTx } from "../files";
import { elevated } from "../context";

async function orderFiles(qx: Qx, orderId: string) {
  const o = (await qx.tx.query<{ id: string; rfq_id: string }>(`select id, rfq_id from orders where id = $1`, [orderId]))[0];
  if (!o) throw new AppError("NOT_FOUND", "주문을 찾을 수 없습니다.");
  const owners = [o.id, o.rfq_id];
  // 검사 기록은 거래처 DB 역할이 읽을 수 없는 표 → 이미 확인된(자기) 주문의 검사 id만 서버가 찾는다. 파일 자체는 여전히 공개 범위로 걸러진다
  owners.push(...(await elevated(qx.tx, () => qx.tx.query<{ id: string }>(`select id from inspections where order_id = $1`, [orderId]))).map((r) => r.id));
  owners.push(...(await qx.tx.query<{ id: string }>(`select id from shipments where order_id = $1`, [orderId])).map((r) => r.id));
  const rows = await qx.tx.query<{ id: string; name: string; mime: string; size: number; owner_type: string; owner_id: string; visibility: string; created_at: string; uploaded_by: string | null; uploader_name: string | null; uploader_role: string | null }>(
    `select f.id, f.name, f.mime, f.size, f.owner_type, f.owner_id, f.visibility, f.created_at, f.uploaded_by, m.name as uploader_name, m.role as uploader_role
       from files f left join members m on m.id = f.uploaded_by where f.owner_id = any($1) and f.deleted_at is null
         and f.owner_id like (case f.owner_type when 'RFQ' then 'rfq\_%' when 'ORDER' then 'ord\_%' when 'INSPECTION' then 'ins\_%' when 'SHIPMENT' then 'shp\_%' when 'INQUIRY' then 'inq\_%' else '-' end)
       order by f.created_at desc`,
    [owners],
  );
  return rows.map((r) => ({ ...r, mine: r.uploaded_by === qx.actor.memberId, uploaded_by: undefined, uploader_name: qx.actor.role === "customer" ? (r.uploader_role === "customer" ? r.uploader_name : "한별강화") : r.uploader_name }));
}

export const filesForOrder = query({ name: "file.forOrder", roles: ["ceo", "office", "production"], args: v.obj({ orderId: v.id("ord_") }) }).run(async (qx, a) => {
  const files = await orderFiles(qx, a.orderId);
  const inspections = await qx.tx.query(`select id, inspected_at from inspections where order_id = $1 and status = 'ACTIVE' order by inspected_at`, [a.orderId]);
  const shipments = await qx.tx.query(`select id, shipment_no from shipments where order_id = $1 and status <> 'CANCELLED' order by created_at`, [a.orderId]);
  return { files, targets: { orderId: a.orderId, inspections, shipments } };
});

export const portalOrderFiles = query({ name: "portal.orderFiles", roles: ["customer"], args: v.obj({ orderId: v.id("ord_") }) }).run(async (qx, a) => ({ files: await orderFiles(qx, a.orderId) }));

/** 10분짜리 공유 링크 — 발급자가 지금 볼 수 있는 파일만, 사용할 때 발급자 권한을 다시 확인 */
export const fileLink = query({ name: "file.link", roles: ["ceo", "office", "production", "customer"], args: v.obj({ fileId: v.id("fil_") }) }).run(async (qx, a) => issueFileLinkTx(qx.tx, qx.actor, a.fileId));
