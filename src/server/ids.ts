import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes } from "node:crypto";

/**
 * 같은 순서로 같은 id를 만드는 구간 (설정 없는 Vercel 데모의 데모 데이터 생성 전용)
 * 서버가 여러 대로 나뉘어도 데모 계정·거래처·주문 id가 같아서, 한 서버에서 받은 id로 다른 서버에 요청해도 찾을 수 있다.
 * 일반 요청·운영에서는 쓰지 않는다 (항상 무작위).
 */
const deterministic = new AsyncLocalStorage<{ counter: number; seed: string }>();

export function withDeterministicIds<T>(seed: string, fn: () => Promise<T>): Promise<T> {
  return deterministic.run({ counter: 0, seed }, fn);
}

/** 접두어 + 무작위 12자 (예: rfq_4kq2…) */
export function newId(prefix: string): string {
  const d = deterministic.getStore();
  if (d) {
    d.counter += 1;
    return `${prefix}_${createHash("sha256").update(`${d.seed}|${prefix}|${d.counter}`).digest().subarray(0, 9).toString("base64url")}`;
  }
  return `${prefix}_${randomBytes(9).toString("base64url")}`;
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
