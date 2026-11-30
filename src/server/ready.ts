/** 데모 배포: 빈 DB면 첫 요청에서 데모 데이터를 만든다. 운영 배포: 아무것도 하지 않는다 (최초 설정 화면에서 시작) */
import { asSystem } from "./context";
import { ephemeralDemoDb, isDemo } from "./mode";
import { withDeterministicIds } from "./ids";
import { assertDeployment, companyCount } from "./system";

let seeding: Promise<void> | null = null;

export async function ensureReady(): Promise<void> {
  if (!isDemo()) {
    await assertDeployment();
    return;
  }
  await assertDeployment();
  const n = await asSystem((tx) => companyCount(tx));
  if (n > 0) return;
  seeding ??= (async () => {
    const { seedDemo } = await import("./seed/demo");
    try {
      // 서버 메모리 임시 DB 데모: 서버가 여러 대여도 같은 데모 id가 되도록 (공유 DB 데모·운영은 무작위 id)
      if (ephemeralDemoDb()) await withDeterministicIds("hanbyeol-demo-v1", () => seedDemo());
      else await seedDemo();
    } catch (e) {
      // 다른 인스턴스가 먼저 만든 경우
      if (!String((e as Error)?.message ?? e).includes("이미 설정")) throw e;
    }
  })().finally(() => {
    seeding = null;
  });
  await seeding;
}

/** 데모 초기화: 데모 회사 전체를 지우고 다시 만든다 (DEMO 표시가 있는 DB에서만) */
export async function resetDemo(): Promise<void> {
  if (!isDemo()) throw new Error("demo only");
  await asSystem(async (tx) => {
    const kind = (await tx.query<{ value: string }>(`select value from system_meta where key = 'deployment_kind'`))[0]?.value;
    if (kind !== "demo") throw new Error("이 DB는 데모 DB가 아닙니다.");
    const live = await tx.query(`select id from companies where data_class <> 'DEMO'`);
    if (live.length) throw new Error("데모가 아닌 회사가 있어 초기화하지 않습니다.");
    await tx.query(`delete from command_log`);
    await tx.query(`delete from sessions`);
    await tx.query(`delete from error_log`);
    await tx.query(`delete from companies`);
  });
  const { resetModeCache } = await import("./system");
  resetModeCache();
  await ensureReady();
}
