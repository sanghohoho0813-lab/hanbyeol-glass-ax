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

/** 거래처는 열 단위 권한이 좁은 hb_customer, 내부 직원은 hb_app (둘 다 같은 행 정책) */
/** DB 역할: 대표 = hb_app(내부 전체) · 사무실(영업)·생산 = hb_staff(원가 정보 차단) · 거래처 = hb_customer(자기 거래처·열 제한) */
export const dbRoleOf = (role: string) => (role === "customer" ? "hb_customer" : role === "ceo" ? "hb_app" : "hb_staff");

export async function bindActor(tx: Tx, a: Pick<Actor, "companyId" | "role" | "customerId" | "memberId">) {
  await tx.query(`set local role ${dbRoleOf(a.role)}`);
  // jit: 짧은 조회가 대부분인 업무 화면에서는 즉석 컴파일이 실행보다 오래 걸린다 (3년 치 측정: 출하·매출 1.4초 → 0.1초). 이 요청 안에서만 끈다
  await tx.query(
    `select set_config('jit', 'off', true), set_config('app.company_id', $1, true), set_config('app.role', $2, true), set_config('app.customer_id', $3, true), set_config('app.member_id', $4, true)`,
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

/**
 * 같은 트랜잭션 안에서 잠시 소유자 권한으로 실행 (행 보안 미적용)
 * 서버가 정한 파생 계산 전용 — 예: 거래처가 인수 확인을 누른 뒤 주문 진행 수량 재계산·원가 정산.
 * 거래처 역할은 검사·실적·원가 표를 읽을 수 없어 재계산 결과가 틀려지기 때문이다.
 * 사용자 입력으로 대상 범위를 넓히는 데 쓰지 말 것 (대상 id는 이미 행 보안 아래에서 확인된 것만).
 * 오류가 나면 트랜잭션 전체가 되돌려지므로 권한 복구는 성공 경로에서만 한다.
 */
export async function elevated<R>(tx: Tx, fn: () => Promise<R>): Promise<R> {
  const cur = (await tx.query<{ r: string }>(`select current_user as r`))[0]?.r;
  if (cur !== "hb_app" && cur !== "hb_staff" && cur !== "hb_customer") return fn(); // 이미 시스템 경로
  await tx.query(`reset role`);
  const r = await fn();
  await tx.query(`set local role ${cur}`);
  return r;
}
