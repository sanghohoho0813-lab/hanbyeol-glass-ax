import type { NextRequest } from "next/server";
import { AppError } from "@/lib/shared/errors";
import { withActor } from "@/server/context";
import { MAX_FILE_BYTES, safeName, sha256, sniff } from "@/server/files";
import { assertSameOrigin, errorResponse, json, requireActor } from "@/server/http";
import { insertRow, newId } from "@/server/kernel";
import { RULES, limit } from "@/server/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 첨부 업로드 (multipart: file, ownerType, ownerId[, customerId])
 * - 거래처: 자기 거래처 파일만 (RLS) · 견적 요청 전에는 ownerId = 요청 키(clientKey)로 임시 보관 후 요청 시 연결
 * - 내부: 대상(요청·주문·검사)의 거래처로 저장, 검사 사진 등은 내부 전용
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
    const ownerType = String(form.get("ownerType") ?? "RFQ");
    if (!["RFQ", "INQUIRY", "ORDER", "INSPECTION", "SHIPMENT"].includes(ownerType)) throw new AppError("VALIDATION", "첨부 대상이 올바르지 않습니다.");
    if (actor.role === "customer" && !["RFQ", "INQUIRY"].includes(ownerType)) throw new AppError("FORBIDDEN", "첨부할 수 없는 대상입니다.");
    const ownerId = String(form.get("ownerId") ?? "");
    if (!/^[A-Za-z0-9_\-]{8,80}$/.test(ownerId)) throw new AppError("VALIDATION", "첨부 대상 번호가 올바르지 않습니다.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const name = safeName(file.name);
    const mime = sniff(name, bytes);
    const id = newId("fil");
    const out = await withActor(actor, async (tx) => {
      // 거래처: 이미 있는 요청·문의에 붙일 때는 자기 것인지 확인 (행 보안 아래에서 보이는 것만). 아직 없는 요청은 요청 키로 임시 보관
      if (actor.role === "customer") {
        if (ownerId.startsWith("rfq_") && !(await tx.query(`select id from rfqs where id = $1`, [ownerId]))[0]) throw new AppError("NOT_FOUND", "첨부할 견적 요청을 찾을 수 없습니다.");
        if (ownerId.startsWith("inq_") && !(await tx.query(`select id from inquiries where id = $1`, [ownerId]))[0]) throw new AppError("NOT_FOUND", "첨부할 문의를 찾을 수 없습니다.");
        if (ownerType === "INQUIRY" && !ownerId.startsWith("inq_")) throw new AppError("VALIDATION", "첨부 대상 번호가 올바르지 않습니다.");
      }
      let customerId: string | null = actor.role === "customer" ? actor.customerId : String(form.get("customerId") ?? "") || null;
      if (actor.role !== "customer" && ownerType === "ORDER") customerId = (await tx.query<{ customer_id: string }>(`select customer_id from orders where id = $1`, [ownerId]))[0]?.customer_id ?? customerId;
      if (actor.role !== "customer" && ownerType === "RFQ" && ownerId.startsWith("rfq_")) customerId = (await tx.query<{ customer_id: string }>(`select customer_id from rfqs where id = $1`, [ownerId]))[0]?.customer_id ?? customerId;
      await insertRow(tx, "files", { id, company_id: actor.companyId, customer_id: customerId, owner_type: ownerType, owner_id: ownerId, name, mime, size: bytes.byteLength, sha256: sha256(bytes), data: Buffer.from(bytes), internal_only: ownerType === "INSPECTION", uploaded_by: actor.memberId });
      return { id, name, size: bytes.byteLength, mime };
    });
    return json({ file: out });
  } catch (e) {
    return errorResponse(e, companyId, "files");
  }
}
