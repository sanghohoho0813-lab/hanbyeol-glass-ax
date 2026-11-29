/** 첨부 파일: 형식 확인(파일 앞부분 서명) · 크기 제한 · 저장(DB bytea) — 권한은 RLS + 소유 대상 확인 */
import { createHash } from "node:crypto";
import { AppError } from "@/lib/shared/errors";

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
