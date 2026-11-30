/**
 * 첨부 파일: 형식 확인(파일 앞부분 서명) · 크기 제한 · 저장(DB bytea) · 공개 범위 · 만료 링크 · 내려받기 기록
 *
 * 공개 범위(visibility) — DB 행 보안이 강제한다
 * - CUSTOMER: 해당 거래처 + 내부 직원 (도면·견적 관련 자료·출하 서류)
 * - INTERNAL: 내부 직원만 (검사 사진·작업 메모 — 거래처에 보이지 않음)
 * - CEO: 대표만 (매입 계약서·원가 자료)
 * 만료 링크: 발급자 권한으로만 열린다 — 사용 시점에 발급자의 사용 여부·공개 범위를 다시 확인 (발급 후 범위를 좁히면 링크도 막힘)
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { AppError } from "@/lib/shared/errors";
import type { Role } from "@/lib/shared/roles";
import { actorForMember } from "./auth";
import { asSystem, elevated, withActor, type Actor } from "./context";
import type { Tx } from "./sql";
import { appMode } from "./mode";

export type Visibility = "CUSTOMER" | "INTERNAL" | "CEO";
export const VISIBILITY_LABEL: Record<Visibility, string> = { CUSTOMER: "거래처 공유", INTERNAL: "내부 전용", CEO: "대표 전용" };
export type OwnerType = "RFQ" | "INQUIRY" | "ORDER" | "INSPECTION" | "SHIPMENT";

/** 역할이 올릴 수 있는 대상·공개 범위 (서버가 강제) */
export function uploadRule(role: Role, ownerType: OwnerType, requested: Visibility | null): Visibility {
  if (role === "customer") {
    if (!["RFQ", "INQUIRY", "ORDER"].includes(ownerType)) throw new AppError("FORBIDDEN", "첨부할 수 없는 대상입니다.");
    return "CUSTOMER";
  }
  const v = requested ?? (ownerType === "INSPECTION" ? "INTERNAL" : ownerType === "ORDER" ? "INTERNAL" : "CUSTOMER");
  if (v === "CEO" && role !== "ceo") throw new AppError("FORBIDDEN", "대표 전용 파일은 대표만 올릴 수 있습니다.");
  if (role === "production" && !["ORDER", "INSPECTION", "SHIPMENT"].includes(ownerType)) throw new AppError("FORBIDDEN", "생산 담당은 주문·검사·출하 자료만 첨부할 수 있습니다.");
  return v;
}

/** 역할이 볼 수 있는 공개 범위 (DB 정책과 같은 규칙 — 화면 안내·테스트용) */
export function canSee(role: Role, v: Visibility): boolean {
  return role === "ceo" ? true : role === "customer" ? v === "CUSTOMER" : v !== "CEO";
}

let demoSecret: Buffer | null = null;
function linkSecret(): Buffer {
  const env = process.env.FILE_LINK_SECRET;
  if (env && env.length >= 16) return Buffer.from(env);
  if (appMode() === "live") throw new AppError("CONFIG", "파일 링크 비밀값(FILE_LINK_SECRET, 16자 이상)이 설정되지 않아 공유 링크를 만들 수 없습니다.");
  demoSecret ??= randomBytes(32);
  return demoSecret;
}

export const LINK_TTL_MS = 10 * 60_000;

function sign(fileId: string, memberId: string, exp: number): string {
  return createHmac("sha256", linkSecret()).update(`${fileId}.${memberId}.${exp}`).digest("base64url");
}

/** 만료 링크 발급 — 발급자가 지금 볼 수 있는 파일만 (발급자 권한으로 묶인 트랜잭션 안에서) */
export async function issueFileLinkTx(tx: Tx, actor: Actor, fileId: string, now = Date.now()): Promise<{ url: string; expiresAt: string }> {
  const f = (await tx.query<{ id: string; visibility: Visibility }>(`select id, visibility from files where id = $1 and deleted_at is null`, [fileId]))[0];
  if (!f) throw new AppError("NOT_FOUND", "파일을 찾을 수 없습니다.");
  // 공유 링크는 로그인 없이 열리므로 '거래처 공유' 파일만 (내부 전용·대표 전용은 링크로 내보낼 수 없다)
  if (f.visibility !== "CUSTOMER") throw new AppError("FORBIDDEN", "거래처 공유 파일만 링크로 보낼 수 있습니다. 공개 범위를 먼저 바꿔주세요.");
  const exp = now + LINK_TTL_MS;
  // 기록 표는 대표 전용 → 같은 트랜잭션에서 서버 정의 기록으로
  await elevated(tx, () => tx.query(`insert into file_access_log (company_id, file_id, member_id, actor_role, via) values ($1, $2, $3, $4, 'LINK_ISSUED')`, [actor.companyId, fileId, actor.memberId, actor.role]));
  return { url: `/api/files/${fileId}?m=${encodeURIComponent(actor.memberId)}&e=${exp}&s=${sign(fileId, actor.memberId, exp)}`, expiresAt: new Date(exp).toISOString() };
}

/** 트랜잭션 밖에서 발급 (테스트·스크립트용) */
export async function issueFileLink(actor: Actor, fileId: string, now = Date.now()) {
  return withActor(actor, (tx) => issueFileLinkTx(tx, actor, fileId, now));
}

export interface StoredFile {
  name: string;
  mime: string;
  data: Uint8Array;
  visibility: Visibility;
}

async function readAs(actor: Actor, fileId: string): Promise<StoredFile | null> {
  const f = await withActor(actor, async (tx) => (await tx.query<{ name: string; mime: string; data: Uint8Array | Buffer; visibility: Visibility }>(`select name, mime, data, visibility from files where id = $1 and deleted_at is null`, [fileId]))[0]);
  if (!f) return null;
  return { name: f.name, mime: f.mime, visibility: f.visibility, data: f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data as ArrayBuffer) };
}

/** 로그인 사용자 내려받기 (행 보안이 공개 범위·거래처를 거른다) */
export async function readFileForActor(actor: Actor, fileId: string): Promise<StoredFile | null> {
  // 임시 비밀번호를 아직 바꾸지 않은 계정은 다른 업무와 같이 파일도 열 수 없다
  if (actor.mustChangePassword) return null;
  const f = await readAs(actor, fileId);
  if (f) await logAccess(actor, fileId, "SESSION");
  return f;
}

/** 만료 링크 내려받기 — 서명·만료 확인 후 발급자의 '현재' 권한으로 읽는다 (로그인 불필요) */
export async function readFileByLink(fileId: string, memberId: string, exp: number, sig: string, now = Date.now()): Promise<StoredFile | null> {
  if (!/^mem_[A-Za-z0-9_\-]{6,40}$/.test(memberId) || !Number.isFinite(exp) || !/^[A-Za-z0-9_\-]{20,100}$/.test(sig)) return null;
  if (exp < now || exp > now + LINK_TTL_MS + 60_000) return null;
  const want = Buffer.from(sign(fileId, memberId, exp));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  const actor = await actorForMember(memberId);
  if (!actor) return null;
  const f = await readAs(actor, fileId);
  // 발급 뒤 '내부 전용'으로 바뀐 파일은 링크로 열리지 않는다
  if (!f || f.visibility !== "CUSTOMER") return null;
  await logAccess(actor, fileId, "LINK");
  return f;
}

async function logAccess(actor: Actor, fileId: string, via: "SESSION" | "LINK" | "LINK_ISSUED") {
  await asSystem((tx) => tx.query(`insert into file_access_log (company_id, file_id, member_id, actor_role, via) values ($1, $2, $3, $4, $5)`, [actor.companyId, fileId, actor.memberId, actor.role, via]));
}

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const SIGS: { mime: string; ext: string[]; test: (b: Uint8Array) => boolean }[] = [
  { mime: "application/pdf", ext: ["pdf"], test: (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 },
  { mime: "image/png", ext: ["png"], test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: "image/jpeg", ext: ["jpg", "jpeg"], test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: "image/webp", ext: ["webp"], test: (b) => b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 },
  { mime: "application/acad", ext: ["dwg"], test: (b) => b[0] === 0x41 && b[1] === 0x43 && b[2] === 0x31 && b[3] === 0x30 },
  { mime: "application/dxf", ext: ["dxf"], test: (b) => /^\s*0\s*\r?\n\s*SECTION/.test(new TextDecoder().decode(b.slice(0, 64))) },
  { mime: "application/zip", ext: ["zip"], test: (b) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 },
];

export function sniff(name: string, bytes: Uint8Array): string {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const hit = SIGS.find((s) => s.test(bytes));
  if (!hit) throw new AppError("VALIDATION", "PDF·이미지(PNG/JPG/WEBP)·도면(DWG/DXF)·ZIP 파일만 첨부할 수 있습니다.");
  if (!hit.ext.includes(ext)) throw new AppError("VALIDATION", `파일 내용(${hit.ext[0].toUpperCase()})과 확장자(.${ext})가 다릅니다.`);
  return hit.mime;
}

export function safeName(name: string): string {
  const n = name.normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim();
  return (n || "file").slice(-120);
}

export function sha256(b: Uint8Array): string {
  return createHash("sha256").update(b).digest("hex");
}
