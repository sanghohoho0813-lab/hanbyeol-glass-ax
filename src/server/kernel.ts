/**
 * 명령·조회 실행 커널
 *
 * 명령(쓰기) 한 번 = DB 트랜잭션 한 번:
 *   권한 확인 → 인자 검증 → (멱등키) 이미 처리한 명령이면 저장된 응답 반환 → 실행 → 감사기록·업무 이벤트 →
 *   AX Coach 미션 검증 · Proof Event 갱신 → 명령 기록 저장 → 커밋
 * 실패하면 전부 되돌아간다 (부분 저장 없음).
 * 동시 수정: 버전 열(version)과 기대 버전(expectedVersion)이 다르면 VERSION_CONFLICT (409).
 * 같은 멱등키로 다른 내용을 보내면 IDEMPOTENCY_MISMATCH (422).
 */
import { createHash } from "node:crypto";
import { AppError, conflict, notFound } from "@/lib/shared/errors";
import type { DataClass, Role } from "@/lib/shared/roles";
import { parse, type Parser } from "@/lib/shared/v";
import { todaySeoul } from "@/lib/engine/calendar";
import { bindActor, elevated, type Actor } from "./context";
import { getDb, type Tx } from "./sql";
import { newId } from "./ids";

export interface DomainEvent {
  type: string;
  entityType: string;
  entityId: string;
  caseNo?: string | null;
  customerId?: string | null;
  payload?: Record<string, unknown>;
}

export interface Cx {
  tx: Tx;
  actor: Actor;
  now: Date;
  today: string;
  requestId: string;
  idemKey: string;
  dataClass: DataClass;
  events: (DomainEvent & { seq: number })[];
  emit(e: DomainEvent): Promise<number>;
  audit(entityType: string, entityId: string, before: unknown, after: unknown, caseNo?: string | null): Promise<void>;
  /** 명령 이름 */
  command: string;
  /** 이 명령이 무언가를 바꾸기 전, 오늘 기준 예상 출하 (planning: "RESCHEDULE" 명령만) — 이 일 때문에 늦어진 주문인지 가리는 기준 */
  shipsBefore?: Map<string, { ship: string | null; late: boolean }>;
  /** 일정을 다시 계산한 뒤의 예상 (rescheduleAll이 채움) — 알림이 같은 계산을 또 하지 않게 */
  shipsAfter?: Map<string, { ship: string | null; late: boolean }>;
}

/**
 * 생산·원판·일정을 건드리는 명령의 준비 단계.
 * LOCK: 회사 단위 잠금을 다른 행보다 먼저 잡는다 (두 명령이 서로 상대의 주문 행을 기다리며 멈추지 않게 · 낡은 일정으로 덮어쓰지 않게)
 * RESCHEDULE: 잠금 + 바뀌기 전 예상 출하일 기록 (끝에 rescheduleAll을 부르는 명령)
 */
export type Planning = "LOCK" | "RESCHEDULE";

export interface CommandDef<A = unknown, R = unknown> {
  name: string;
  roles: Role[];
  /** 데모 배포에서만 */
  demoOnly?: boolean;
  planning?: Planning;
  args: Parser<A>;
  run(cx: Cx, args: A): Promise<R>;
}

export interface QueryDef<A = unknown, R = unknown> {
  name: string;
  roles: Role[];
  args: Parser<A>;
  run(q: Qx, args: A): Promise<R>;
}

export interface Qx {
  tx: Tx;
  actor: Actor;
  now: Date;
  today: string;
}

/**
 * 명령·조회 정의 (2단계: 메타·검증기 → 실행 함수)
 *   export const x = command({ name, roles, args }).run(async (cx, a) => { ... });
 * 검증기에서 인자 타입을 먼저 확정한 뒤 실행 함수를 타입 검사한다 (인라인 검증기 추론 실패 방지).
 */
export function command<A>(meta: { name: string; roles: Role[]; demoOnly?: boolean; planning?: Planning; args: Parser<A> }) {
  return { run: <R>(fn: (cx: Cx, args: A) => Promise<R>): CommandDef<A, R> => ({ ...meta, run: fn }) };
}
export function query<A>(meta: { name: string; roles: Role[]; args: Parser<A> }) {
  return { run: <R>(fn: (q: Qx, args: A) => Promise<R>): QueryDef<A, R> => ({ ...meta, run: fn }) };
}

const stableHash = (v: unknown) => createHash("sha256").update(JSON.stringify(v ?? null)).digest("hex");

/** 명령 실행 후 훅 (AX Coach 검증·Proof Event) — 순환 import를 피하려고 등록식 */
type AfterHook = (cx: Cx) => Promise<void>;
const afterHooks: AfterHook[] = [];
export function registerAfterHook(h: AfterHook) {
  if (!afterHooks.includes(h)) afterHooks.push(h);
}

/** 생산·일정 명령의 준비 단계 — 같은 이유로 등록식 (domain/reschedule.ts) */
let planningHook: ((cx: Cx, kind: Planning) => Promise<void>) | null = null;
export function registerPlanningHook(h: NonNullable<typeof planningHook>) {
  planningHook = h;
}

export interface ExecMeta {
  idemKey: string;
  requestId: string;
  now?: Date;
  isDemo: boolean;
}

export async function executeCommand<A, R>(def: CommandDef<A, R>, actor: Actor, raw: unknown, meta: ExecMeta): Promise<{ result: R; replayed: boolean; events: string[] }> {
  if (!def.roles.includes(actor.role)) throw new AppError("FORBIDDEN", "이 작업을 할 권한이 없습니다.");
  if (def.demoOnly && !meta.isDemo) throw new AppError("FORBIDDEN", "데모 배포에서만 사용할 수 있습니다.");
  if (actor.mustChangePassword) throw new AppError("MUST_CHANGE_PASSWORD", "비밀번호를 먼저 바꿔주세요.");
  if (!/^[A-Za-z0-9_\-:.]{8,100}$/.test(meta.idemKey)) throw new AppError("VALIDATION", "요청 번호(멱등키)가 올바르지 않습니다.");
  const args = parse(def.args, raw);
  const reqHash = stableHash({ c: def.name, a: raw });
  const db = await getDb();
  return db.transaction(async (tx) => {
    await bindActor(tx, actor);
    // 요청 번호 기록은 저장 응답(대표 명령의 원가 결과 포함)을 담고 있어 앱 역할이 읽지 못한다 → 서버가 내부 권한으로 확인
    // 같은 번호라도 다른 사람이 보낸 요청이면 저장된 응답을 돌려주지 않는다
    const prev = (await elevated(tx, () => tx.query<{ request_hash: string; response: { result: R; events: string[] }; command: string; member_id: string }>(`select request_hash, response, command, member_id from command_log where company_id = $1 and idem_key = $2`, [actor.companyId, meta.idemKey])))[0];
    if (prev) {
      if (prev.member_id !== actor.memberId || prev.request_hash !== reqHash || prev.command !== def.name) throw new AppError("IDEMPOTENCY_MISMATCH", "같은 요청 번호로 다른 내용이 왔습니다. 화면을 새로고침한 뒤 다시 시도해주세요.");
      return { result: prev.response.result, replayed: true, events: prev.response.events };
    }
    const now = meta.now ?? new Date();
    const cx: Cx = {
      tx,
      actor,
      now,
      today: todaySeoul(now),
      requestId: meta.requestId,
      idemKey: meta.idemKey,
      dataClass: actor.dataClass,
      events: [],
      command: def.name,
      async emit(e) {
        // 명령 이름·요청 번호(멱등키)를 함께 남겨 Proof Event·감사 기록과 같은 요청으로 이어 볼 수 있게 한다
        const params = [actor.companyId, e.type, e.caseNo ?? null, e.entityType, e.entityId, actor.memberId, actor.role, e.customerId ?? null, JSON.stringify(e.payload ?? {}), cx.dataClass, now.toISOString(), def.name, meta.idemKey];
        const sql = `insert into domain_events (company_id, type, case_no, entity_type, entity_id, actor_member_id, actor_role, customer_id, payload, data_class, created_at, command, command_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`;
        let seq = 0;
        // 거래처 역할은 업무 이벤트를 읽을 수 없으므로(RLS) RETURNING 없이 추가만 한다
        if (actor.role === "customer") await tx.query(sql, params);
        else seq = Number((await tx.query<{ seq: string | number }>(`${sql} returning seq`, params))[0]?.seq ?? 0);
        cx.events.push({ ...e, seq });
        return seq;
      },
      async audit(entityType, entityId, before, after, caseNo) {
        await tx.query(
          `insert into audit_log (company_id, actor_member_id, actor_role, command, entity_type, entity_id, case_no, before, after, request_id, idem_key, at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [actor.companyId, actor.memberId, actor.role, def.name, entityType, entityId, caseNo ?? null, before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after), meta.requestId, meta.idemKey, now.toISOString()],
        );
      },
    };
    if (def.planning) {
      if (!planningHook) throw new Error("planning hook이 등록되지 않았습니다");
      await planningHook(cx, def.planning);
    }
    const result = await def.run(cx, args);
    for (const h of afterHooks) await h(cx);
    // 거래처에는 자기 일만 돌려준다 (발주 하나가 다른 주문의 지연 위험을 남겨도 그 사실을 알리지 않는다)
    const events = cx.events.filter((e) => actor.role !== "customer" || e.customerId === actor.customerId).map((e) => e.type);
    await elevated(tx, () => tx.query(`insert into command_log (company_id, idem_key, member_id, command, request_hash, response, created_at) values ($1,$2,$3,$4,$5,$6,$7)`, [
      actor.companyId,
      meta.idemKey,
      actor.memberId,
      def.name,
      reqHash,
      JSON.stringify({ result, events }),
      now.toISOString(),
    ]));
    return { result, replayed: false, events };
  });
}

export async function executeQuery<A, R>(def: QueryDef<A, R>, actor: Actor, raw: unknown, now = new Date()): Promise<R> {
  if (!def.roles.includes(actor.role)) throw new AppError("FORBIDDEN", "이 화면을 볼 권한이 없습니다.");
  if (actor.mustChangePassword) throw new AppError("MUST_CHANGE_PASSWORD", "비밀번호를 먼저 바꿔주세요.");
  const args = parse(def.args, raw);
  const db = await getDb();
  return db.transaction(async (tx) => {
    await bindActor(tx, actor);
    return def.run({ tx, actor, now, today: todaySeoul(now) }, args);
  });
}

// ─────────────────────────────────────────────────────────────
// 행 갱신 도우미
// ─────────────────────────────────────────────────────────────

const IDENT = /^[a-z_][a-z0-9_]*$/;

/** 버전 확인 갱신: expectedVersion이 주어지면 같을 때만, 버전 +1 */
export async function updateVersioned<T = Record<string, unknown>>(tx: Tx, table: string, id: string, expectedVersion: number | undefined, patch: Record<string, unknown>, opts: { touch?: boolean } = {}): Promise<T> {
  if (!IDENT.test(table)) throw new Error("bad table");
  // undefined 값은 "바꾸지 않음" (null로 덮어쓰지 않는다)
  const cols = Object.keys(patch).filter((c) => patch[c] !== undefined);
  for (const c of cols) if (!IDENT.test(c)) throw new Error("bad column");
  const sets = cols.map((c, i) => `${c} = $${i + 3}`);
  sets.push(`version = version + 1`);
  if (opts.touch !== false) sets.push(`updated_at = now()`);
  const params: unknown[] = [id, expectedVersion ?? null, ...cols.map((c) => toParam(patch[c]))];
  // 반환은 id·version만 (거래처 DB 역할은 내부 열을 읽을 수 없으므로 returning * 금지)
  const rows = await tx.query<T>(`update ${table} set ${sets.join(", ")} where id = $1 and ($2::int is null or version = $2::int) returning id, version`, params);
  if (rows[0]) return rows[0];
  const exists = await tx.query<{ version: number }>(`select version from ${table} where id = $1`, [id]);
  if (exists[0]) throw conflict({ table, id, expectedVersion, currentVersion: exists[0].version });
  throw notFound();
}

export function toParam(v: unknown): unknown {
  if (v === undefined) return null;
  if (v instanceof Date) return v.toISOString();
  // 파일 내용(bytea)은 그대로 — Buffer도 Uint8Array (JSON 문자열로 바꾸면 저장 실패)
  if (v instanceof Uint8Array) return v;
  if (v !== null && typeof v === "object") return JSON.stringify(v);
  return v;
}

export async function insertRow(tx: Tx, table: string, row: Record<string, unknown>): Promise<void> {
  if (!IDENT.test(table)) throw new Error("bad table");
  const cols = Object.keys(row);
  for (const c of cols) if (!IDENT.test(c)) throw new Error("bad column");
  await tx.query(`insert into ${table} (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, cols.map((c) => toParam(row[c])));
}

export async function one<T>(tx: Tx, sql: string, params: unknown[] = [], what = "대상"): Promise<T> {
  const r = await tx.query<T>(sql, params);
  if (!r[0]) throw notFound(what);
  return r[0];
}

/** 회사별 일련번호 (예: 사건번호 HB-2611-0007) */
export async function nextNumber(tx: Tx, companyId: string, key: string): Promise<number> {
  const r = await tx.query<{ value: number }>(`insert into counters (company_id, key, value) values ($1, $2, 1) on conflict (company_id, key) do update set value = counters.value + 1 returning value`, [companyId, key]);
  return Number(r[0].value);
}

export function yymm(today: string): string {
  return today.slice(2, 4) + today.slice(5, 7);
}
export function yymmdd(today: string): string {
  return today.slice(2, 4) + today.slice(5, 7) + today.slice(8, 10);
}

export { newId };
