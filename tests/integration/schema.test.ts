import { describe, expect, it } from "vitest";
import { open } from "@/server/sql";
import { runMigrations, migrationSqlFile } from "@/server/migrations";
import { bindActor } from "@/server/context";

describe("DB 스키마·RLS", () => {
  it("빈 DB에 마이그레이션 적용 (2번 실행해도 안전)", async () => {
    const db = await open("pglite:memory");
    await runMigrations(db);
    await runMigrations(db);
    const t = await db.query<{ n: number }>(`select count(*)::int as n from information_schema.tables where table_schema = 'public'`);
    expect(t[0].n).toBeGreaterThan(40);
    expect(migrationSqlFile()).toContain("create policy hb_tenant on quotes");
    await db.close();
  });

  it("거래처 역할: 다른 거래처 행·발송 전 견적은 0행, 내부 원가 표는 DB 권한 자체가 없다", async () => {
    const db = await open("pglite:memory");
    await runMigrations(db);
    await db.query(`insert into companies (id, name) values ('co1', '한별'), ('co2', '타사')`);
    await db.query(`insert into customers (id, company_id, code, name) values ('cA', 'co1', 'A', '거래처A'), ('cB', 'co1', 'B', '거래처B'), ('cX', 'co2', 'X', '타사거래처')`);
    await db.query(`insert into rfqs (id, company_id, case_no, customer_id, channel, status) values ('r1','co1','HB-1','cA','PORTAL','QUOTED'), ('r2','co1','HB-2','cB','PORTAL','QUOTED'), ('r3','co2','X-1','cX','PORTAL','QUOTED')`);
    await db.query(`insert into quotes (id, company_id, rfq_id, case_no, customer_id, revision, status) values ('q1','co1','r1','HB-1','cA',1,'SENT'), ('q1b','co1','r1','HB-1','cA',2,'DRAFT'), ('q2','co1','r2','HB-2','cB',1,'SENT')`);
    await db.query(`insert into quote_costings (id, company_id, quote_id, engine_version, input_digest, factory_config_version, cost_params_version, input, result, verdict, est_cost, est_margin_rate, recommended_price, floor_price) values ('qc1','co1','q1','e','d',1,1,'{}','{}','RECOMMEND',100,0.2,125,110)`);
    const as = async <T = { id: string }>(role: string, customerId: string | null, company: string, sql: string) =>
      db.transaction(async (tx) => {
        await bindActor(tx, { companyId: company, role: role as never, customerId, memberId: "m1" });
        return tx.query<T>(sql);
      });
    // 거래처 A
    expect((await as("customer", "cA", "co1", "select id from rfqs")).map((r) => r.id)).toEqual(["r1"]);
    expect((await as("customer", "cA", "co1", "select id from quotes")).map((r) => r.id)).toEqual(["q1"]);
    // 거래처 DB 역할(hb_customer)은 내부 원가 표에 권한이 없다 (0행보다 강한 차단)
    await expect(as("customer", "cA", "co1", "select * from quote_costings")).rejects.toThrow(/permission denied/i);
    expect((await as("customer", "cA", "co1", "select id from customers")).map((r) => r.id)).toEqual(["cA"]);
    // 내부 직원: 같은 회사 전체, 다른 회사 0
    expect((await as("office", null, "co1", "select id from rfqs order by id")).length).toBe(2);
    expect((await as("office", null, "co1", "select id from quote_costings")).length).toBe(1);
    // 생산 담당: 원가 스냅샷 0행 · 영업·생산 DB 역할(hb_staff)은 원가 상세 열 자체를 읽을 수 없다
    expect(await as("production", null, "co1", "select id from quote_costings")).toEqual([]);
    await expect(as("production", null, "co1", "select * from quote_costings")).rejects.toThrow(/permission denied/i);
    await expect(as("office", null, "co1", "select est_cost from quote_costings")).rejects.toThrow(/permission denied/i);
    await expect(as("office", null, "co1", "select result from quote_costings")).rejects.toThrow(/permission denied/i);
    expect((await as<{ verdict: string }>("office", null, "co1", "select verdict, recommended_price, floor_price from quote_costings")).map((r) => r.verdict)).toEqual(["RECOMMEND"]);
    await expect(as("office", null, "co1", "select count(*) from cost_params")).rejects.toThrow(/permission denied/i);
    expect((await as<{ verdict: string }>("ceo", null, "co1", "select est_cost from quote_costings")).length).toBe(1);
    // 거래처가 다른 거래처 id로 쓰기 시도 → 거부
    await expect(
      db.transaction(async (tx) => {
        await bindActor(tx, { companyId: "co1", role: "customer", customerId: "cA", memberId: "m1" });
        await tx.query(`insert into rfqs (id, company_id, case_no, customer_id, channel, status) values ('r9','co1','HB-9','cB','PORTAL','SUBMITTED')`);
      }),
    ).rejects.toThrow();
    // 감사기록은 앱 역할로 수정·삭제 불가
    await db.query(`insert into audit_log (company_id, command, entity_type, entity_id) values ('co1','x','t','1')`);
    await expect(
      db.transaction(async (tx) => {
        await bindActor(tx, { companyId: "co1", role: "ceo", customerId: null, memberId: "m1" });
        await tx.query(`delete from audit_log`);
      }),
    ).rejects.toThrow();
    await db.close();
  });
});
