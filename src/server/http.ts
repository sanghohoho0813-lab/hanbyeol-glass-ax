/** API 공통: 응답 · 오류 · 본문 읽기 · 같은 출처 확인 · 세션 */
import { NextResponse, type NextRequest } from "next/server";
import { AppError } from "@/lib/shared/errors";
import { cleanText } from "@/lib/shared/v";
import { actorFromToken, SESSION_COOKIE, SESSION_MAX_DAYS } from "./auth";
import type { Actor } from "./context";
import { ephemeralDemoDb } from "./mode";
import { ConfigError, instanceId } from "./sql";
import { assertDeployment, logError } from "./system";

/** 임시 메모리 DB 데모: 응답마다 서버 프로세스 식별값을 붙인다 (요청이 다른 서버로 가서 데이터가 달라 보이는지 진단) */
function instanceHeader(): Record<string, string> {
  try {
    return ephemeralDemoDb() ? { "x-hb-instance": instanceId() } : {};
  } catch {
    return {};
  }
}

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...instanceHeader(), ...headers } });

export function clientIp(req: NextRequest): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || req.headers.get("x-real-ip") || "local";
}

/** 다른 사이트에서 보낸 쓰기 요청 차단 (Origin이 있으면 같은 호스트여야 함) */
export function assertSameOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (!origin) return;
  try {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    if (new URL(origin).host === host) return;
  } catch {
    // 형식 오류 → 차단
  }
  throw new AppError("FORBIDDEN", "허용되지 않은 요청 출처입니다.");
}

function cleanJson(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return cleanText(v);
  if (!v || typeof v !== "object") return v;
  if (depth > 30) throw new AppError("VALIDATION", "요청 형식이 올바르지 않습니다.");
  if (Array.isArray(v)) return v.map((x) => cleanJson(x, depth + 1));
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(o)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    out[k] = cleanJson(o[k], depth + 1);
  }
  return out;
}

export async function readJson(req: NextRequest, maxBytes = 2_000_000): Promise<Record<string, unknown>> {
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > maxBytes) throw new AppError("VALIDATION", "요청이 너무 큽니다.");
  const text = await req.text();
  if (text.length > maxBytes) throw new AppError("VALIDATION", "요청이 너무 큽니다.");
  let body: unknown;
  try {
    body = JSON.parse(text || "{}");
  } catch {
    throw new AppError("VALIDATION", "요청 형식이 올바르지 않습니다.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new AppError("VALIDATION", "요청 형식이 올바르지 않습니다.");
  return cleanJson(body) as Record<string, unknown>;
}

export async function sessionActor(req: NextRequest, onRenew?: (exp: Date) => void): Promise<Actor | null> {
  return actorFromToken(req.cookies.get(SESSION_COOKIE)?.value, onRenew);
}

export async function requireActor(req: NextRequest, onRenew?: (exp: Date) => void): Promise<Actor> {
  await assertDeployment();
  const a = await sessionActor(req, onRenew);
  if (!a) throw new AppError("UNAUTHENTICATED", "로그인이 필요합니다.");
  return a;
}

export function errorResponse(e: unknown, companyId: string | null = null, source = "api"): NextResponse {
  if (e instanceof AppError) return json({ error: e.message, code: e.code, ...(e.details ?? {}) }, e.status);
  if (e instanceof ConfigError) return json({ error: e.message, code: "CONFIG" }, 503);
  const msg = String((e as Error)?.message ?? e);
  // 동시에 같은 행을 만들려다 생긴 고유키 충돌 → 중복 요청
  if (/duplicate key|unique constraint/i.test(msg)) return json({ error: "이미 처리된 요청이거나 중복된 값입니다. 새로고침 후 확인해주세요.", code: "DUPLICATE" }, 409);
  if (/could not serialize|deadlock/i.test(msg)) return json({ error: "다른 작업과 동시에 처리되어 실패했습니다. 다시 시도해주세요.", code: "VERSION_CONFLICT" }, 409);
  console.error("[api]", e);
  void logError(companyId, source, e);
  return json({ error: "서버에서 처리하지 못했습니다. 잠시 후 다시 시도해주세요. (기록됨)", code: "SERVER" }, 500);
}

export function setSessionCookie(res: NextResponse, req: NextRequest, token: string, expires: Date) {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https",
    path: "/",
    expires,
    maxAge: Math.max(0, Math.min(SESSION_MAX_DAYS * 86_400, Math.floor((expires.getTime() - Date.now()) / 1000))),
  });
}

export function clearSessionCookie(res: NextResponse) {
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, sameSite: "lax", path: "/", maxAge: 0 });
}

export function renewCookie(res: NextResponse, req: NextRequest, exp: Date | null) {
  const t = req.cookies.get(SESSION_COOKIE)?.value;
  if (exp && t) setSessionCookie(res, req, t, exp);
  return res;
}

export function actorBody(a: Actor) {
  return { id: a.memberId, name: a.name, email: a.email, title: a.title, role: a.role, customerId: a.customerId, dataClass: a.dataClass, mustChangePassword: a.mustChangePassword };
}
