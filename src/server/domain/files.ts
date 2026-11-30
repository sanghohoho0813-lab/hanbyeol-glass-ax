/**
 * 첨부 관리 명령: 공개 범위 변경 · 삭제(보관 기록 남김)
 * - 공개 범위: 영업·생산은 거래처 공유 ↔ 내부 전용만, 대표 전용 지정·해제는 대표만 (DB 정책이 다시 확인)
 * - 삭제: 올린 사람 또는 대표·사무실(대표 전용 파일은 대표만) · 거래처는 자기가 올린 파일만
 */
import { AppError } from "@/lib/shared/errors";
import { v } from "@/lib/shared/v";
import { command, one } from "../kernel";

export const setFileVisibility = command({
  name: "file.setVisibility",
  roles: ["ceo", "office", "production"],
  args: v.obj({ fileId: v.id("fil_"), visibility: v.oneOf(["CUSTOMER", "INTERNAL", "CEO"] as const, "공개 범위") }),
}).run(async (cx, a) => {
  const f = await one<{ visibility: string; owner_type: string; owner_id: string; name: string }>(cx.tx, `select visibility, owner_type, owner_id, name from files where id = $1 and deleted_at is null for update`, [a.fileId], "파일");
  if (cx.actor.role !== "ceo" && (a.visibility === "CEO" || f.visibility === "CEO")) throw new AppError("FORBIDDEN", "대표 전용 지정·해제는 대표만 할 수 있습니다.");
  if (f.visibility === a.visibility) return { ok: true, changed: false };
  await cx.tx.query(`update files set visibility = $2, internal_only = $3 where id = $1`, [a.fileId, a.visibility, a.visibility !== "CUSTOMER"]);
  await cx.audit("file", a.fileId, { visibility: f.visibility }, { visibility: a.visibility, name: f.name });
  await cx.emit({ type: "FILE_VISIBILITY_CHANGED", entityType: "file", entityId: a.fileId, payload: { from: f.visibility, to: a.visibility, ownerType: f.owner_type } });
  return { ok: true, changed: true };
});

export const deleteFile = command({
  name: "file.delete",
  roles: ["ceo", "office", "production", "customer"],
  args: v.obj({ fileId: v.id("fil_"), reason: v.str({ min: 2, max: 200, label: "삭제 사유" }) }),
}).run(async (cx, a) => {
  const f = await one<{ uploaded_by: string | null; visibility: string; name: string; owner_type: string }>(cx.tx, `select uploaded_by, visibility, name, owner_type from files where id = $1 and deleted_at is null for update`, [a.fileId], "파일");
  const own = f.uploaded_by === cx.actor.memberId;
  const allowed = cx.actor.role === "ceo" || own || (cx.actor.role === "office" && f.visibility !== "CEO");
  if (!allowed) throw new AppError("FORBIDDEN", cx.actor.role === "customer" ? "직접 올린 파일만 삭제할 수 있습니다." : "올린 사람 또는 대표·사무실만 삭제할 수 있습니다.");
  // 내용은 지우지 않고 숨김 처리 (감사·복구용) — 백업에도 남는다
  await cx.tx.query(`update files set deleted_at = $2, deleted_by = $3 where id = $1`, [a.fileId, cx.now.toISOString(), cx.actor.memberId]);
  await cx.audit("file", a.fileId, { name: f.name, visibility: f.visibility }, { deleted: true, reason: a.reason });
  await cx.emit({ type: "FILE_DELETED", entityType: "file", entityId: a.fileId, payload: { ownerType: f.owner_type } });
  return { ok: true };
});
