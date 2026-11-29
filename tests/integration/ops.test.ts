/**
 * 운영 준비·실증 자동화 검증
 * - 재작업 종료 → 품질 Proof Event 결과 기록 / 납기 준수율 표본
 * - 제조조건 한 단계 아래 항목 수정 · 원가표 확인 출처 · AX Owner → 실증 준비 상태
 * - 백업: 무결성(sha256) · 변조 감지 · 빈 DB 복원 · 복원 후 권한(RLS) 동작 · 비어 있지 않은 DB 복원 거부
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

// 실제 Postgres로 돌릴 때: TEST_DATABASE_URL=postgres://... (테스트 파일마다 빈 DB)
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let sys: typeof import("@/server/context").asSystem;
const NOW = new Date("2026-11-30T15:00:00+09:00");

function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = <T = unknown>(key: string, name: string, args: unknown = {}) => K.executeQuery(R.queryByName(name)!, actor(key), args, NOW) as Promise<T>;
let seq = 0;
const c = <T = unknown>(key: string, name: string, args: unknown) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `ops-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now: NOW }).then((r) => r.result as T);

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  sys = (await import("@/server/context")).asSystem;
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
}, 600_000);

describe("실증 자동화", () => {
  it("데모 데이터에는 미래 시각 기록이 없다 (다른 테스트 명령 실행 전)", async () => {
    const r = await sys((tx) => tx.query<{ n: number }>(`select count(*)::int as n from domain_events where created_at > $1`, [new Date("2026-11-30T09:00:00+09:00").toISOString()]));
    expect(r[0].n).toBe(0);
  });
  it("과거 재작업이 끝난 사건의 품질 증거는 결과가 기록되어 있다", async () => {
    const rows = await sys((tx) => tx.query<{ case_no: string; status: string; result: string | null }>(`select case_no, status, result from proof_events where event_type = 'QUALITY_REWORK' order by created_at`));
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const closed = rows.filter((r) => r.status === "RESULT_CONFIRMED");
    expect(closed.length).toBeGreaterThanOrEqual(1);
    expect(closed[0].result).toMatch(/재작업 종료/);
    // 진행 중 재작업 사건은 아직 결과 대기
    expect(rows.some((r) => r.status === "OPEN")).toBe(true);
  });

  it("진행 중 재작업을 종료하면 증거 결과가 기록된다 (사건번호 포함 이벤트)", async () => {
    const rw = (await sys((tx) => tx.query<{ id: string; version: number; case_no: string }>(`select r.id, r.version, o.case_no from rework_orders r join orders o on o.id = r.order_id where r.status in ('OPEN','IN_PROGRESS') limit 1`)))[0];
    expect(rw).toBeTruthy();
    await c("production", "rework.update", { reworkId: rw.id, expectedVersion: rw.version, decision: "SCRAP", status: "CANCELLED", actualCost: 12000 });
    const ev = (await sys((tx) => tx.query<{ case_no: string; type: string }>(`select case_no, type from domain_events where entity_id = $1 order by seq desc limit 1`, [rw.id])))[0];
    expect(ev.type).toBe("REWORK_CLOSED");
    expect(ev.case_no).toBe(rw.case_no);
    await c("ceo", "evidence.sync", {});
    const p = (await sys((tx) => tx.query<{ status: string; result: string }>(`select status, result from proof_events where event_type = 'QUALITY_REWORK' and case_no = $1`, [rw.case_no])))[0];
    expect(p.status).toBe("RESULT_CONFIRMED");
    expect(p.result).toMatch(/취소 1건/);
  });

  it("납기 준수율 표본이 있고 값이 0이 아니다 (시드 시점이 약속일과 맞음)", async () => {
    const k = await q<{ values: { key: string; value: number | null; sample: number }[] }>("ceo", "evidence.kpis");
    const ot = k.values.find((x) => x.key === "KPI3B_ON_TIME")!;
    expect(ot.sample).toBeGreaterThanOrEqual(5);
    expect(ot.value).toBeGreaterThan(0);
  });

});

describe("설정 변경 · 실증 준비 상태", () => {
  it("제조조건: 한 단계 아래 항목(capacity.CUT.hoursPerDay) 수정 → 새 버전", async () => {
    const before = await q<{ config: { version: number; capacity: { CUT: { hoursPerDay: number } } } }>("ceo", "settings.get");
    const r = await c<{ version: number }>("ceo", "config.factory", { patch: { capacity: { "CUT.hoursPerDay": 12 }, cutting: { kerfMm: 4 } }, status: "HYPOTHESIS", note: "재단기 2교대 → 1.5교대 가정" });
    expect(r.version).toBe(before.config.version + 1);
    const after = await q<{ config: { capacity: { CUT: { hoursPerDay: number; m2PerHour: number } } } }>("ceo", "settings.get");
    expect(after.config.capacity.CUT.hoursPerDay).toBe(12);
    expect(after.config.capacity.CUT.m2PerHour).toBe(before.config.capacity.CUT ? (before.config.capacity.CUT as unknown as { m2PerHour: number }).m2PerHour : 22);
  });

  it("제조조건: 없는 항목은 거부", async () => {
    await expect(c("ceo", "config.factory", { patch: { capacity: { "CUT.notAField": 1 } }, status: "HYPOTHESIS", note: "잘못된 키" })).rejects.toThrow(/알 수 없는 설정/);
    await expect(c("ceo", "config.factory", { patch: { capacity: { CUT: 1 } }, status: "HYPOTHESIS", note: "묶음 덮어쓰기 시도" })).rejects.toThrow(/알 수 없는 설정/);
  });

  it("제조조건·원가 변경은 대표만", async () => {
    await expect(c("office", "config.factory", { patch: { cutting: { kerfMm: 3 } }, status: "CONFIRMED", note: "권한 없음" })).rejects.toThrow(/권한/);
    await expect(c("production", "config.cost", { patch: { cutPerPiece: 1 }, note: "권한 없음" })).rejects.toThrow(/권한/);
  });

  it("원가 수기 수정은 원가표 확인으로 보지 않는다 · 확인 체크 시에만 충족", async () => {
    await c("ceo", "config.cost", { patch: { cutPerPiece: 450 }, note: "수기 조정" });
    let ev = await q<{ readiness: { key: string; ok: boolean }[] }>("ceo", "evidence.overview");
    expect(ev.readiness.find((r) => r.key === "COST")!.ok).toBe(false);
    await c("ceo", "config.cost", { patch: {}, costTableConfirmed: true, note: "2026 원가표 대조 완료" });
    ev = await q("ceo", "evidence.overview");
    expect(ev.readiness.find((r) => r.key === "COST")!.ok).toBe(true);
    const src = await sys((tx) => tx.query<{ source: string }>(`select source from cost_params where active`));
    expect(src[0].source).toBe("COST_TABLE");
  });

  it("AX Owner 지정 → 준비 상태 충족", async () => {
    await c("ceo", "settings.update", { axOwner: "사무실 김○○" });
    const ev = await q<{ readiness: { key: string; ok: boolean }[] }>("ceo", "evidence.overview");
    expect(ev.readiness.find((r) => r.key === "OWNER")!.ok).toBe(true);
    // 데모 배포는 LIVE 데이터 조건을 절대 충족하지 않는다
    expect(ev.readiness.find((r) => r.key === "LIVE_DATA")!.ok).toBe(false);
  });
});

describe("백업 · 복원", () => {
  it("백업 → 무결성 확인 → 변조 감지 → 빈 DB 복원 → 복원 DB에서 권한·조회 동작", async () => {
    const B = await import("@/server/backup");
    const S = await import("@/server/sql");
    const M = await import("@/server/migrations");
    // 첨부(bytea)도 백업·복원에서 바이트 그대로 유지되는지
    const fileBytes = Buffer.from("%PDF-1.4\n테스트 도면\n%%EOF\n");
    await sys((tx) => K.insertRow(tx, "files", { id: "fil_backup_test1", company_id: ids.companyId, customer_id: ids.members.custA.customerId, owner_type: "RFQ", owner_id: "backup-test-key", name: "도면.pdf", mime: "application/pdf", size: fileBytes.byteLength, sha256: "x", data: fileBytes, internal_only: false, uploaded_by: ids.members.custA.id }));
    const dump = await B.dumpCompany(ids.companyId);
    const buf = B.packBackup(dump);
    const back = B.unpackBackup(new Uint8Array(buf));
    expect(back.counts.orders).toBeGreaterThanOrEqual(10);

    // 변조: 주문 1건 금액을 바꾸면 sha256 불일치
    const tampered = JSON.parse(JSON.stringify(dump));
    tampered.tables.orders[0].supply_amount = 1;
    expect(() => B.unpackBackup(new Uint8Array(B.packBackup(tampered)))).toThrow(/무결성/);

    // 비어 있지 않은 DB에는 복원 거부
    await expect(B.restoreBackup(back)).rejects.toThrow(/빈 DB/);

    // 새 빈 DB로 교체 후 복원
    const fresh = await S.open("pglite:memory");
    await M.runMigrations(fresh);
    S.setDbForTest(fresh);
    const r = await B.restoreBackup(back);
    expect(r.companyId).toBe(ids.companyId);
    const n = await sys((tx) => tx.query<{ t: string; n: number }>(`select 'orders' as t, count(*)::int as n from orders union all select 'audit_log', count(*)::int from audit_log union all select 'proof_events', count(*)::int from proof_events`));
    const by = Object.fromEntries(n.map((x) => [x.t, x.n]));
    expect(by.orders).toBe(back.counts.orders);
    expect(by.audit_log).toBe(back.counts.audit_log);
    const f = (await sys((tx) => tx.query<{ data: Uint8Array }>(`select data from files where id = 'fil_backup_test1'`)))[0];
    expect(Buffer.from(f.data).equals(fileBytes)).toBe(true);
    // 복원된 DB에서도 행 보안: 거래처는 자기 주문만
    const home = await q<{ orders: { id: string }[] }>("custA", "portal.home");
    const all = await sys((tx) => tx.query<{ n: number }>(`select count(*)::int as n from orders where customer_id = $1 and (status not in ('CLOSED','CANCELLED') or confirmed_at > now() - interval '30 days')`, [ids.members.custA.customerId]));
    expect(home.orders.length).toBeLessThanOrEqual(all[0].n);
    await expect(q("custA", "rfq.list")).rejects.toThrow(/권한/);
    // 복원 후 새 명령이 정상 동작 (일련번호·감사 기록 이어짐)
    await c("ceo", "settings.update", { followUpDays: 4 });
    const audit = await sys((tx) => tx.query<{ n: number }>(`select count(*)::int as n from audit_log`));
    expect(audit[0].n).toBe(back.counts.audit_log + 1);
  });
});

describe("거래처 인수 확인", () => {
  it("거래처가 마지막 출하를 인수하면 주문이 종료되고 원가 정산이 만들어진다 (내부 원가는 거래처에 노출되지 않음)", async () => {
    // 백업 테스트가 DB를 바꿨을 수 있으므로 새 데모 DB로
    const S = await import("@/server/sql");
    const M = await import("@/server/migrations");
    const fresh = await S.open("pglite:memory");
    await M.runMigrations(fresh);
    S.setDbForTest(fresh);
    (await import("@/server/system")).resetModeCache();
    const { seedDemo } = await import("@/server/seed/demo");
    ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
    const o = (await sys((tx) => tx.query<{ id: string; customer_id: string; case_no: string }>(`select id, customer_id, case_no from orders where status = 'READY_TO_SHIP' limit 1`)))[0];
    const custKey = Object.keys(ids.members).find((k) => ids.members[k].customerId === o.customer_id)!;
    const lines = await sys((tx) => tx.query<{ id: string; passed_qty: number; shipped_qty: number }>(`select id, passed_qty, shipped_qty from order_lines where order_id = $1`, [o.id]));
    const sh = await c<{ shipmentId: string }>("office", "shipment.create", { orderId: o.id, plannedDate: "2026-11-30", lines: lines.map((l) => ({ orderLineId: l.id, qty: l.passed_qty - l.shipped_qty })) });
    const v1 = (await sys((tx) => tx.query<{ version: number }>(`select version from shipments where id = $1`, [sh.shipmentId])))[0].version;
    await c("office", "shipment.dispatch", { shipmentId: sh.shipmentId, expectedVersion: v1, deliveryCost: 50000 });
    const v2 = (await sys((tx) => tx.query<{ version: number }>(`select version from shipments where id = $1`, [sh.shipmentId])))[0].version;
    const r = await c<Record<string, unknown>>(custKey, "shipment.deliver", { shipmentId: sh.shipmentId, expectedVersion: v2, receivedBy: "" });
    expect(JSON.stringify(r)).not.toMatch(/est_cost|actual_cost|estCost|actualCost|margin/);
    const after = (await sys((tx) => tx.query<{ status: string }>(`select status from orders where id = $1`, [o.id])))[0];
    expect(after.status).toBe("CLOSED");
    const co = await sys((tx) => tx.query<{ actual_cost: number }>(`select actual_cost from order_closeouts where order_id = $1`, [o.id]));
    expect(co.length).toBe(1);
    expect(co[0].actual_cost).toBeGreaterThan(0);
  });
});

describe("거래처 단독 명령", () => {
  it("취소 요청 · 같은 품목 재요청 · 문의가 거래처 권한으로 동작한다", async () => {
    const o = (await sys((tx) => tx.query<{ id: string; customer_id: string; version: number; status: string }>(`select id, customer_id, version, status from orders where status in ('CONFIRMED','SCHEDULED') limit 1`)))[0];
    const custKey = Object.keys(ids.members).find((k) => ids.members[k].customerId === o.customer_id)!;
    const r = await c<{ inquiryId: string }>(custKey, "order.requestCancel", { orderId: o.id, expectedVersion: o.version, reason: "현장 일정 변경으로 취소 요청" });
    expect(r.inquiryId).toMatch(/^inq_/);
    const flag = (await sys((tx) => tx.query<{ cancel_requested: boolean; status: string }>(`select cancel_requested, status from orders where id = $1`, [o.id])))[0];
    expect(flag.cancel_requested).toBe(true);
    expect(flag.status).toBe(o.status);
    const re = await c<{ rfqId: string; duplicate: boolean }>(custKey, "order.reorder", { orderId: o.id, clientKey: "reorder-test-0001" });
    expect(re.rfqId).toMatch(/^rfq_/);
    const again = await c<{ rfqId: string; duplicate: boolean }>(custKey, "order.reorder", { orderId: o.id, clientKey: "reorder-test-0001" });
    expect(again.duplicate).toBe(true);
    expect(again.rfqId).toBe(re.rfqId);
    // 다른 거래처 주문은 재요청 불가
    const other = (await sys((tx) => tx.query<{ id: string }>(`select id from orders where customer_id <> $1 limit 1`, [o.customer_id])))[0];
    await expect(c(custKey, "order.reorder", { orderId: other.id, clientKey: "reorder-test-0002" })).rejects.toThrow(/찾을 수 없|권한/);
  });
});

describe("AX 코치 — 실제 업무 이벤트로만 검증", () => {
  it("하루 최대 3개 · 본인이 처리하면 검증 완료 · 다른 사람이 처리하면 만료", async () => {
    await c("office", "coach.refresh", {});
    const t = await q<{ missions: { id: string; kind: string; target_id: string; status: string; verify_event: string }[] }>("office", "coach.today");
    expect(t.missions.length).toBeGreaterThan(0);
    expect(t.missions.length).toBeLessThanOrEqual(3);
    // 다시 불러도 3개를 넘지 않는다
    await c("office", "coach.refresh", {});
    expect((await q<{ missions: unknown[] }>("office", "coach.today")).missions.length).toBeLessThanOrEqual(3);

    // 제조 불가 견적은 '발송' 미션이 아니라 '회신' 미션 (발송할 수 없는 일을 시키지 않는다)
    for (const m of t.missions.filter((x) => x.kind === "QUOTE_BLOCKED_REPLY")) expect(m.verify_event).toBe("RFQ_DECLINED");
    // 발송 가능한 견적 미션이 나올 때까지 다른 미션을 보류하고 다시 고른다 (동시 진행은 항상 3개 이하)
    const sendable: { m: { id: string; target_id: string }; qt: { id: string; version: number } }[] = [];
    for (let round = 0; round < 5 && sendable.length < 2; round++) {
      const cur = await q<{ missions: { id: string; kind: string; target_id: string; status: string }[] }>("office", "coach.today");
      expect(cur.missions.filter((x) => ["SHOWN", "ADOPTED"].includes(x.status)).length).toBeLessThanOrEqual(3);
      for (const m of cur.missions.filter((x) => x.status === "SHOWN")) {
        if (sendable.some((s) => s.m.id === m.id)) continue;
        if (m.kind === "QUOTE_PENDING") {
          const d = await q<{ quotes: { id: string; version: number; status: string }[] }>("office", "rfq.detail", { rfqId: m.target_id });
          if (d.quotes[0]?.status === "DRAFT") {
            sendable.push({ m, qt: d.quotes[0] });
            continue;
          }
        }
        await c("office", "coach.dismiss", { missionId: m.id, reason: "테스트: 다른 미션 확인" });
      }
      await c("office", "coach.refresh", {});
    }
    expect(sendable.length).toBeGreaterThanOrEqual(2);

    // 본인(사무실)이 발송 → 검증 완료
    const a = sendable[0];
    await c("office", "quote.approve", { quoteId: a.qt.id, expectedVersion: a.qt.version, send: true });
    const after = await q<{ missions: { id: string; status: string }[] }>("office", "coach.today");
    expect(after.missions.find((x) => x.id === a.m.id)?.status).toBe("VERIFIED");

    // 화면을 연 것·'시작'을 누른 것만으로는 검증되지 않는다
    const other = after.missions.find((x) => x.status === "SHOWN" && x.id !== sendable[1]?.m.id);
    if (other) {
      await c("office", "coach.adopt", { missionId: other.id });
      expect((await q<{ missions: { id: string; status: string }[] }>("office", "coach.today")).missions.find((x) => x.id === other.id)?.status).toBe("ADOPTED");
    }

    // 다른 사람(대표)이 처리 → 사무실 미션은 만료
    {
      const b = sendable[1];
      await c("ceo", "quote.approve", { quoteId: b.qt.id, expectedVersion: b.qt.version, send: true });
      const m = (await q<{ missions: { id: string; status: string }[] }>("office", "coach.today")).missions.find((x) => x.id === b.m.id);
      expect(m?.status).toBe("EXPIRED");
    }
  });
});
