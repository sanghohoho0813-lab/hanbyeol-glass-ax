"use client";
/** API 호출 — 오류를 코드·필드별 메시지와 함께 돌려준다 */
export class ApiError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
    public details: Record<string, unknown> = {},
  ) {
    super(message);
  }
  get fieldErrors(): Record<string, string> {
    return (this.details.fieldErrors as Record<string, string>) ?? {};
  }
  get network() {
    return this.code === "NETWORK";
  }
}

export async function call<T>(url: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(url, {
      ...rest,
      method: rest.method ?? (json !== undefined ? "POST" : "GET"),
      headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(rest.headers ?? {}) },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ApiError("네트워크에 연결할 수 없습니다. 연결 상태를 확인해주세요.", "NETWORK", 0);
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    if (!res.ok) throw new ApiError(`서버 응답 오류 (${res.status})`, res.status >= 500 ? "SERVER" : "UNKNOWN", res.status);
  }
  if (!res.ok) {
    const { error, code, ...details } = body as { error?: string; code?: string };
    throw new ApiError(error ?? `요청 실패 (${res.status})`, code ?? "UNKNOWN", res.status, details);
  }
  return body as T;
}

export function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k${Date.now()}${Math.random().toString(36).slice(2, 12)}`;
}
