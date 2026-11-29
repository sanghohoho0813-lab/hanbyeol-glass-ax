import { randomBytes } from "node:crypto";

/** 접두어 + 무작위 12자 (예: rfq_4kq2…) */
export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString("base64url")}`;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
