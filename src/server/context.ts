/**
 * 요청별 DB 실행 문맥
 * - withActor: 비특권 역할 hb_app + 회사·역할·거래처·사용자를 트랜잭션 설정으로 고정 → RLS가 행을 거른다
 * - asSystem: 소유자 권한 (로그인·최초 설정·마이그레이션·백업/복원·일일 점검 전용)
 */
import type { DataClass, Role } from "@/lib/shared/roles";
import { getDb, type Tx } from "./sql";

export interface Actor {
  memberId: string;
  companyId: string;
  role: Role;
  customerId: string | null;
  name: string;
  email: string;
  title: string;
  /** 이 회사에서 새로 만드는 기록의 분류 (데모 배포 → DEMO, 연습 모드 → PRACTICE, 운영 → LIVE) */
  dataClass: DataClass;
  mustChangePassword: boolean;
}

export async function bindActor(tx: Tx, a: Pick<Actor, "companyId" | "role" | "customerId" | "memberId">) {
  await tx.query(`set local role hb_app`);
  await tx.query(
    `select set_config('app.company_id', $1, true), set_config('app.role', $2, true), set_config('app.customer_id', $3, true), set_config('app.member_id', $4, true)`,
    [a.companyId, a.role, a.customerId ?? "", a.memberId],
  );
}

export async function withActor<R>(actor: Actor, fn: (tx: Tx) => Promise<R>): Promise<R> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    await bindActor(tx, actor);
    return fn(tx);
  });
}

export async function asSystem<R>(fn: (tx: Tx) => Promise<R>): Promise<R> {
  const db = await getDb();
  return db.transaction(fn);
}
