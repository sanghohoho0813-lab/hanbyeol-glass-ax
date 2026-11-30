/**
 * 로그인·세션
 * - 비밀번호: scrypt (salt 16바이트, N=16384) — 원문 저장 안 함
 * - 세션: 무작위 32바이트 토큰을 HttpOnly 쿠키로, DB에는 SHA-256 해시만 (DB가 유출돼도 세션 탈취 불가)
 * - 마지막 사용 후 14일 유지(사용 시 연장), 최초 로그인 후 최대 90일
 * - 연속 실패 8회 → 10분 잠금
 */
import { createHash, createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from "node:crypto";
import { AppError } from "@/lib/shared/errors";
import type { DataClass, Role } from "@/lib/shared/roles";
import { asSystem, type Actor } from "./context";
import { ephemeralDemoDb } from "./mode";
import type { Tx } from "./sql";

export const SESSION_COOKIE = "hb_session";
export const SESSION_DAYS = 14;
export const SESSION_MAX_DAYS = 90;
const MAX_FAILS = 8;
const LOCK_MINUTES = 10;

function scrypt(pw: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => scryptCb(pw, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key))));
}

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const N = 16384,
    r = 8,
    p = 1;
  const key = await scrypt(pw.normalize("NFKC"), salt, 64, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, "base64");
  const key = await scrypt(pw.normalize("NFKC"), Buffer.from(saltB64, "base64"), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== "string" || pw.length < 8) return "비밀번호는 8자 이상이어야 합니다.";
  if (pw.length > 128) return "비밀번호가 너무 깁니다.";
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return "비밀번호에 영문과 숫자를 함께 넣어주세요.";
  return null;
}

export function normalizeEmail(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const e = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 160 ? e : null;
}

export function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

interface MemberRow {
  id: string;
  company_id: string;
  email: string;
  name: string;
  title: string;
  role: Role;
  customer_id: string | null;
  active: boolean;
  must_change_password: boolean;
  company_class: DataClass;
  company_settings: { practiceMode?: boolean } | null;
}

export function dataClassOf(companyClass: DataClass, settings: { practiceMode?: boolean } | null): DataClass {
  if (companyClass === "DEMO") return "DEMO";
  if (companyClass === "TEST") return "TEST";
  if (settings?.practiceMode) return "PRACTICE";
  return "LIVE";
}

function toActor(r: MemberRow): Actor {
  return {
    memberId: r.id,
    companyId: r.company_id,
    role: r.role,
    customerId: r.customer_id,
    name: r.name,
    email: r.email,
    title: r.title,
    dataClass: dataClassOf(r.company_class, r.company_settings),
    mustChangePassword: r.must_change_password,
  };
}

const MEMBER_SELECT = `select m.id, m.company_id, m.email, m.name, m.title, m.role, m.customer_id, m.active, m.must_change_password,
  c.data_class as company_class, c.settings as company_settings
  from members m join companies c on c.id = m.company_id`;

export async function createSession(tx: Tx, memberId: string, companyId: string, userAgent = ""): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await tx.query(`insert into sessions (token_hash, member_id, company_id, expires_at, user_agent) values ($1, $2, $3, $4, $5)`, [tokenHash(token), memberId, companyId, expires.toISOString(), userAgent.slice(0, 200)]);
  return { token, expires };
}

/** 사용자 id → 현재 권한 (만료 링크 사용 시점에 발급자의 권한·사용 여부를 다시 확인) — 사용 중지·비밀번호 변경 필요 계정은 null */
export async function actorForMember(memberId: string): Promise<Actor | null> {
  return asSystem(async (tx) => {
    const r = (await tx.query<MemberRow>(`${MEMBER_SELECT} where m.id = $1`, [memberId]))[0];
    if (!r || !r.active || r.must_change_password) return null;
    return toActor(r);
  });
}

/** 쿠키 토큰 → 로그인 사용자 (만료·비활성 확인, 사용 시 기간 연장) */
export async function actorFromToken(token: string | undefined, onRenew?: (exp: Date) => void): Promise<Actor | null> {
  if (!token || token.length < 20 || token.length > 100) return null;
  return asSystem(async (tx) => {
    const sel = () =>
      tx.query<MemberRow & { s_created: Date | string; s_expires: Date | string; s_seen: Date | string }>(
        `${MEMBER_SELECT.replace("from members m", ", s.created_at as s_created, s.expires_at as s_expires, s.last_seen_at as s_seen from members m")} join sessions s on s.member_id = m.id where s.token_hash = $1`,
        [tokenHash(token)],
      );
    let rows = await sel();
    // 임시 DB 데모: 다른 서버에서 받은 서명 세션이면 이 서버 DB에 같은 세션을 만든다
    if (!rows.length && (await adoptDemoToken(tx, token))) rows = await sel();
    const r = rows[0];
    if (!r) return null;
    const exp = new Date(r.s_expires);
    if (exp.getTime() <= Date.now() || !r.active) {
      await tx.query(`delete from sessions where token_hash = $1`, [tokenHash(token)]);
      return null;
    }
    // 10분마다 한 번 연장 (최대 SESSION_MAX_DAYS)
    const seen = new Date(r.s_seen).getTime();
    if (Date.now() - seen > 10 * 60_000) {
      const cap = new Date(r.s_created).getTime() + SESSION_MAX_DAYS * 86_400_000;
      const next = new Date(Math.min(cap, Date.now() + SESSION_DAYS * 86_400_000));
      await tx.query(`update sessions set last_seen_at = now(), expires_at = $2 where token_hash = $1`, [tokenHash(token), next.toISOString()]);
      if (next.getTime() > exp.getTime()) onRenew?.(next);
    }
    return toActor(r);
  });
}

export async function login(emailRaw: unknown, password: unknown, userAgent: string): Promise<{ token: string; expires: Date; actor: Actor }> {
  const email = normalizeEmail(emailRaw);
  const generic = new AppError("UNAUTHENTICATED", "이메일 또는 비밀번호가 올바르지 않습니다.");
  if (!email || typeof password !== "string" || !password) throw generic;
  return asSystem(async (tx) => {
    const rows = await tx.query<MemberRow & { password_hash: string; failed_logins: number; locked_until: Date | string | null }>(
      `${MEMBER_SELECT.replace("m.must_change_password,", "m.must_change_password, m.password_hash, m.failed_logins, m.locked_until,")} where m.email = $1 for update of m`,
      [email],
    );
    const m = rows[0];
    if (!m) {
      // 존재 여부를 응답 시간으로 알 수 없게 같은 비용의 계산을 한다
      await verifyPassword(password, "scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA==$" + "A".repeat(86) + "==");
      throw generic;
    }
    if (m.locked_until && new Date(m.locked_until).getTime() > Date.now()) {
      const left = Math.max(1, Math.ceil((new Date(m.locked_until).getTime() - Date.now()) / 60_000));
      throw new AppError("RATE_LIMIT", `로그인 시도가 많아 잠시 잠겼습니다. 약 ${left}분 뒤 다시 시도하거나 관리자에게 비밀번호 초기화를 요청하세요.`);
    }
    const ok = await verifyPassword(password, m.password_hash);
    if (!ok) {
      // 실패 횟수는 성공할 때까지 누적: 8회마다 잠금, 잠금 시간은 10분 → 20분 → 40분 … 최대 24시간 (대입 공격 속도 제한)
      const fails = (m.failed_logins ?? 0) + 1;
      const lockMin = fails % MAX_FAILS === 0 ? Math.min(24 * 60, LOCK_MINUTES * 2 ** (fails / MAX_FAILS - 1)) : 0;
      await tx.query(`update members set failed_logins = $2, locked_until = $3 where id = $1`, [m.id, fails, lockMin ? new Date(Date.now() + lockMin * 60_000).toISOString() : null]);
      throw generic;
    }
    if (!m.active) throw new AppError("FORBIDDEN", "사용이 중지된 계정입니다. 관리자에게 문의해주세요.");
    await tx.query(`update members set failed_logins = 0, locked_until = null, last_login_at = now() where id = $1`, [m.id]);
    const s = await createSession(tx, m.id, m.company_id, userAgent);
    return { ...s, actor: toActor(m) };
  });
}

export async function logout(token: string | undefined) {
  if (!token) return;
  await asSystem((tx) => tx.query(`delete from sessions where token_hash = $1`, [tokenHash(token)]));
}

/** 사용자 화면 설정 (v5.1 보기 방식) — 본인 행만 · 허용된 키만 (시스템 경로: 앱 역할은 자기 행도 고칠 수 없다) */
export type UiPrefs = { view?: "standard" | "simple" };
export async function getUiPrefs(memberId: string): Promise<UiPrefs> {
  const r = (await asSystem((tx) => tx.query<{ ui_prefs: UiPrefs }>(`select ui_prefs from members where id = $1`, [memberId])))[0];
  const v = r?.ui_prefs?.view;
  return v === "simple" || v === "standard" ? { view: v } : {};
}
export async function saveUiPrefs(memberId: string, p: unknown): Promise<UiPrefs> {
  const view = (p as { view?: unknown })?.view;
  if (view !== "standard" && view !== "simple") throw new AppError("VALIDATION", "보기 방식은 standard 또는 simple입니다.");
  await asSystem((tx) => tx.query(`update members set ui_prefs = ui_prefs || $2::jsonb where id = $1`, [memberId, JSON.stringify({ view })]));
  return { view };
}

/** 비밀번호 초기화·계정 중지 뒤: 그 사람의 모든 로그인 세션을 끝낸다 (명령은 세션 표에 접근할 수 없어 API 계층에서 호출) */
export async function signOutMember(memberId: string) {
  await asSystem((tx) => tx.query(`delete from sessions where member_id = $1`, [memberId]));
}

export async function changePassword(actor: Actor, current: unknown, next: unknown) {
  const p = passwordProblem(next);
  if (p) throw new AppError("VALIDATION", p, { fieldErrors: { next: p } });
  await asSystem(async (tx) => {
    const r = (await tx.query<{ password_hash: string }>(`select password_hash from members where id = $1`, [actor.memberId]))[0];
    if (!r || typeof current !== "string" || !(await verifyPassword(current, r.password_hash))) throw new AppError("VALIDATION", "현재 비밀번호가 올바르지 않습니다.", { fieldErrors: { current: "현재 비밀번호가 올바르지 않습니다." } });
    await tx.query(`update members set password_hash = $2, must_change_password = false, version = version + 1, updated_at = now() where id = $1`, [actor.memberId, await hashPassword(next as string)]);
    // 다른 기기 세션 정리 (현재 세션 제외는 호출자가 다시 로그인 처리)
  });
}

/** 데모 배포 전용: 데모 계정으로 바로 로그인 (호출자가 데모 모드 확인) */
export async function demoLogin(memberId: string, userAgent: string): Promise<{ token: string; expires: Date; actor: Actor }> {
  return asSystem(async (tx) => {
    const m = (await tx.query<MemberRow>(`${MEMBER_SELECT} where m.id = $1 and c.data_class = 'DEMO' and m.active`, [memberId]))[0];
    if (!m) throw new AppError("NOT_FOUND", "데모 계정을 찾을 수 없습니다.");
    if (ephemeralDemoDb()) {
      // 서버 메모리 임시 DB 데모: 다른 서버(다른 임시 DB)에서도 확인할 수 있는 서명 토큰 (데모 id는 서버마다 같다 — ids.ts)
      const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
      const token = signDemoToken(m.id, expires.getTime());
      await tx.query(`insert into sessions (token_hash, member_id, company_id, expires_at, user_agent) values ($1, $2, $3, $4, $5) on conflict (token_hash) do nothing`, [tokenHash(token), m.id, m.company_id, expires.toISOString(), userAgent.slice(0, 200)]);
      return { token, expires, actor: toActor(m) };
    }
    const s = await createSession(tx, m.id, m.company_id, userAgent);
    return { ...s, actor: toActor(m) };
  });
}

/**
 * 임시 DB 데모 전용 서명 세션: dm.<계정 id>.<만료 ms>.<서명>
 * - 이 서버의 임시 DB에 세션이 없어도(다른 서버에서 로그인) 서명이 맞으면 같은 데모 계정 세션을 이 DB에 만든다
 * - 데모 데이터만 있는 배포에서만 쓴다 (공유 DB·운영은 무작위 토큰 + DB 세션만)
 * - 서명 키: DEMO_SESSION_SECRET(있으면) → 배포 id. 데모 계정은 원래 누구나 원클릭으로 들어갈 수 있으므로 이 토큰으로 더 얻는 권한은 없다
 */
function demoKey(): string {
  // 빈 문자열은 건너뛴다 (|| ) · 설정이 없으면 배포 id — 공개될 수 있는 값이므로 이 토큰은 "데모 계정 원클릭 입장"보다 강한 권한을 주지 않는다
  return createHash("sha256").update(`hb-demo-session|${process.env.DEMO_SESSION_SECRET?.trim() || process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_URL || "local"}`).digest("base64url");
}
function signDemoToken(memberId: string, exp: number): string {
  const body = `dm.${memberId}.${exp}`;
  return `${body}.${createHmac("sha256", demoKey()).update(body).digest("base64url").slice(0, 32)}`;
}
function verifyDemoToken(token: string): { memberId: string; exp: number } | null {
  const m = /^dm\.([A-Za-z0-9_-]{4,40})\.(\d{10,15})\.([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m) return null;
  const expected = signDemoToken(m[1], Number(m[2]));
  const a = Buffer.from(token);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  if (Number(m[2]) <= Date.now()) return null;
  // 만료를 멀리 적은 토큰은 거부 (발급 기간 14일 + 하루 여유)
  if (Number(m[2]) > Date.now() + (SESSION_DAYS + 1) * 86_400_000) return null;
  return { memberId: m[1], exp: Number(m[2]) };
}

/** 이 서버의 임시 DB에 없는 데모 서명 세션 → 같은 데모 계정이 있으면 세션 행을 만든다 */
async function adoptDemoToken(tx: Tx, token: string): Promise<boolean> {
  if (!token.startsWith("dm.") || !ephemeralDemoDb()) return false;
  const v = verifyDemoToken(token);
  if (!v) return false;
  const m = (await tx.query<{ id: string; company_id: string }>(`select m.id, m.company_id from members m join companies c on c.id = m.company_id where m.id = $1 and c.data_class = 'DEMO' and m.active`, [v.memberId]))[0];
  if (!m) return false;
  await tx.query(`insert into sessions (token_hash, member_id, company_id, expires_at) values ($1, $2, $3, $4) on conflict (token_hash) do nothing`, [tokenHash(token), m.id, m.company_id, new Date(v.exp).toISOString()]);
  return true;
}
