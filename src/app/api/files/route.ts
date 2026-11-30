import type { NextRequest } from "next/server";
import { AppError } from "@/lib/shared/errors";
import { withActor } from "@/server/context";
import { MAX_FILE_BYTES, safeName, sha256, sniff, uploadRule, type OwnerType, type Visibility } from "@/server/files";
import { assertSameOrigin, errorResponse, json, requireActor } from "@/server/http";
import { insertRow, newId } from "@/server/kernel";
import { RULES, limit } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 첨부 업로드 (multipart: file, ownerType, ownerId[, visibility][, customerId: 제출 전 견적 요청만])
 * - 거래처: 자기 요청·문의·주문에만, 항상 '거래처 공유' (DB 행 보안이 다시 확인)
 * - 내부: 대상의 거래처를 서버가 대상에서 가져온다 · 공개 범위 기본값 = 검사·주문 '내부 전용', 그 외 '거래처 공유' · '대표 전용'은 대표만
 */
export async function POST(req: NextRequest) {
  let companyId: string | null = null;
  try {
    assertSameOrigin(req);
    const actor = await requireActor(req);
    companyId = actor.companyId;
    limit(RULES.upload, `up:${actor.memberId}`);
    if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE_BYTES + 100_000) throw new AppError("VALIDATION", "파일은 10MB 이하만 첨부할 수 있습니다.");
    const form = await req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new AppError("VALIDATION", "파일을 선택해주세요.");
    if (file.size <= 0 || file.size > MAX_FILE_BYTES) throw new AppError("VALIDATION", "파일은 10MB 이하만 첨부할 수 있습니다.");
    const ownerType = String(form.get("ownerType") ?? "RFQ") as OwnerType;
    if (!["RFQ", "INQUIRY", "ORDER", "INSPECTION", "SHIPMENT"].includes(ownerType)) throw new AppError("VALIDATION", "첨부 대상이 올바르지 않습니다.");
    const vReq = String(form.get("visibility") ?? "");
    if (vReq && !["CUSTOMER", "INTERNAL", "CEO"].includes(vReq)) throw new AppError("VALIDATION", "공개 범위가 올바르지 않습니다.");
    // 역할별 허용 대상·공개 범위 (거래처는 항상 '거래처 공유')
    const visibility = uploadRule(actor.role, ownerType, (vReq || null) as Visibility | null);
    const ownerId = String(form.get("ownerId") ?? "");
    if (!/^[A-Za-z0-9_\-]{8,80}$/.test(ownerId)) throw new AppError("VALIDATION", "첨부 대상 번호가 올바르지 않습니다.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const name = safeName(file.name);
    const mime = sniff(name, bytes);
    const id = newId("fil");
    const out = await withActor(actor, async (tx) => {
      // 대상이 이미 있는 경우: 지금 권한으로 보이는 대상인지 확인하고, 거래처는 입력값이 아닌 대상에서 가져온다 (사용자 입력의 거래처 id를 믿지 않음)
      const ownerTable: Record<OwnerType, string> = { RFQ: "rfqs", INQUIRY: "inquiries", ORDER: "orders", INSPECTION: "inspections", SHIPMENT: "shipments" };
      const prefix: Record<OwnerType, string> = { RFQ: "rfq_", INQUIRY: "inq_", ORDER: "ord_", INSPECTION: "ins_", SHIPMENT: "shp_" };
      let customerId: string | null = actor.role === "customer" ? actor.customerId : null;
      if (ownerId.startsWith(prefix[ownerType])) {
        const row =
          ownerType === "INSPECTION"
            ? (await tx.query<{ customer_id: string }>(`select o.customer_id from inspections i join orders o on o.id = i.order_id where i.id = $1`, [ownerId]))[0]
            : (await tx.query<{ customer_id: string }>(`select customer_id from ${ownerTable[ownerType]} where id = $1`, [ownerId]))[0];
        if (!row) throw new AppError("NOT_FOUND", "첨부할 대상을 찾을 수 없습니다.");
        customerId = row.customer_id;
      } else if (ownerType === "RFQ" && !/^[a-z]{3}_/.test(ownerId)) {
        // 아직 제출 전 견적 요청: 요청 키로 임시 보관 → 요청 제출 때 같은 거래처의 요청에만 연결 (rfq.submit에서 확인)
        if (actor.role !== "customer") {
          const cid = String(form.get("customerId") ?? "");
          if (!/^cus_[A-Za-z0-9_\-]{6,40}$/.test(cid) || !(await tx.query(`select id from customers where id = $1`, [cid]))[0]) throw new AppError("VALIDATION", "거래처를 먼저 선택해주세요.");
          customerId = cid;
        }
      } else throw new AppError("VALIDATION", "첨부 대상 번호가 올바르지 않습니다.");
      await insertRow(tx, "files", { id, company_id: actor.companyId, customer_id: customerId, owner_type: ownerType, owner_id: ownerId, name, mime, size: bytes.byteLength, sha256: sha256(bytes), data: Buffer.from(bytes), visibility, internal_only: visibility !== "CUSTOMER", uploaded_by: actor.memberId });
      await tx.query(`insert into audit_log (company_id, actor_member_id, actor_role, command, entity_type, entity_id, after) values ($1,$2,$3,'file.upload','file',$4,$5)`, [actor.companyId, actor.memberId, actor.role, id, JSON.stringify({ name, ownerType, ownerId, visibility, size: bytes.byteLength })]);
      return { id, name, size: bytes.byteLength, mime, visibility };
    });
    return json({ file: out });
  } catch (e) {
    return errorResponse(e, companyId, "files");
  }
}
