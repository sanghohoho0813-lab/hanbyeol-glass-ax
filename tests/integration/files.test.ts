/**
 * 첨부 권한 구조 — 공개 범위(거래처 공유·내부 전용·대표 전용) × 역할 × 거래처 · 만료 링크 · 내려받기 기록 · 관리 명령
 * DB 행 보안이 강제하는지(직접 SQL), 서버 함수가 같은 결과를 내는지 둘 다 확인한다.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "@/server/context";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "pglite:memory";
process.env.APP_MODE = "demo";

let ids: Awaited<ReturnType<typeof import("@/server/seed/demo").seedDemo>>;
let K: typeof import("@/server/kernel");
let R: typeof import("@/server/registry");
let C: typeof import("@/server/context");
let F: typeof import("@/server/files");
const NOW = new Date("2026-11-30T15:00:00+09:00");
function actor(key: string): Actor {
  const m = ids.members[key];
  return { memberId: m.id, companyId: ids.companyId, role: m.role as Actor["role"], customerId: m.customerId ?? null, name: m.name, email: "", title: "", dataClass: "DEMO", mustChangePassword: false };
}
const q = <T = unknown>(key: string, name: string, args: unknown = {}) => K.executeQuery(R.queryByName(name)!, actor(key), args, NOW) as Promise<T>;
let seq = 0;
const c = <T = unknown>(key: string, name: string, args: unknown) => K.executeCommand(R.commandByName(name)!, actor(key), args, { idemKey: `fl-${++seq}-${Math.random().toString(36).slice(2)}`, requestId: "t", isDemo: true, now: NOW }).then((r) => r.result as T);
const sys = <T>(sql: string, p: unknown[] = []) => C.asSystem((tx) => tx.query<T>(sql, p));

let orderA = "";
const file: Record<string, string> = {};
async function put(key: string, visibility: string, by: string, owner = orderA, ownerType = "ORDER") {
  const id = `fil_test_${key}_${Math.random().toString(36).slice(2, 8)}`;
  const bytes = Buffer.from(`%PDF-1.4 ${key}`);
  await C.asSystem((tx) => K.insertRow(tx, "files", { id, company_id: ids.companyId, customer_id: ids.members.custA.customerId, owner_type: ownerType, owner_id: owner, name: `${key}.pdf`, mime: "application/pdf", size: bytes.byteLength, sha256: "x", data: bytes, visibility, internal_only: visibility !== "CUSTOMER", uploaded_by: ids.members[by].id }));
  file[key] = id;
  return id;
}

beforeAll(async () => {
  const { seedDemo } = await import("@/server/seed/demo");
  K = await import("@/server/kernel");
  R = await import("@/server/registry");
  C = await import("@/server/context");
  F = await import("@/server/files");
  ids = await seedDemo(new Date("2026-11-30T09:00:00+09:00"));
  orderA = (await sys<{ id: string }>(`select id from orders where customer_id = $1 order by confirmed_at desc limit 1`, [ids.members.custA.customerId]))[0].id;
  await put("shared", "CUSTOMER", "office");
  await put("internal", "INTERNAL", "production");
  await put("ceo", "CEO", "ceo");
  await put("custup", "CUSTOMER", "custA");
}, 600_000);

describe("공개 범위 × 역할 (DB 행 보안 + 서버 내려받기)", () => {
  const matrix: [string, string[]][] = [
    ["ceo", ["shared", "internal", "ceo", "custup"]],
    ["office", ["shared", "internal", "custup"]],
    ["production", ["shared", "internal", "custup"]],
    ["custA", ["shared", "custup"]],
    ["custB", []],
  ];
  for (const [who, sees] of matrix) {
    it(`${who}: ${sees.join(", ") || "없음"}`, async () => {
      const rows = await C.withActor(actor(who), (tx) => tx.query<{ id: string }>(`select id from files where id = any($1)`, [Object.values(file)]));
      expect(rows.map((r) => r.id).sort()).toEqual(sees.map((k) => file[k]).sort());
      for (const k of Object.keys(file)) {
        const f = await F.readFileForActor(actor(who), file[k]);
        expect(!!f, `${who} → ${k}`).toBe(sees.includes(k));
      }
    });
  }
  it("규칙 함수가 DB 정책과 같다", () => {
    for (const role of ["ceo", "office", "production", "customer"] as const)
      for (const v of ["CUSTOMER", "INTERNAL", "CEO"] as const) {
        const expected = role === "ceo" || (role === "customer" ? v === "CUSTOMER" : v !== "CEO");
        expect(F.canSee(role, v)).toBe(expected);
      }
  });
  it("거래처는 공개 범위를 넓혀 쓰거나 다른 거래처 파일을 만들 수 없다 (DB가 거부)", async () => {
    await expect(C.withActor(actor("custA"), (tx) => tx.query(`update files set visibility = 'INTERNAL', internal_only = true where id = $1`, [file.custup]))).rejects.toThrow();
    await expect(
      C.withActor(actor("custA"), (tx) => tx.query(`insert into files (id, company_id, customer_id, owner_type, owner_id, name, mime, size, sha256, data, visibility) values ('fil_x_bad1', $1, $2, 'ORDER', 'x', 'a.pdf', 'application/pdf', 1, 'x', '\\x00', 'CUSTOMER')`, [ids.companyId, ids.members.custB.customerId])),
    ).rejects.toThrow();
    // 영업·생산 DB 역할은 대표 전용 파일을 0행으로
    expect(await C.withActor(actor("office"), (tx) => tx.query(`select id from files where id = $1`, [file.ceo]))).toEqual([]);
  });
});

describe("업로드 규칙", () => {
  it("거래처는 항상 거래처 공유 · 대표 전용은 대표만 · 생산은 주문·검사·출하만", () => {
    expect(F.uploadRule("customer", "ORDER", "INTERNAL")).toBe("CUSTOMER");
    expect(() => F.uploadRule("customer", "INSPECTION", null)).toThrow();
    expect(() => F.uploadRule("office", "ORDER", "CEO")).toThrow();
    expect(F.uploadRule("ceo", "ORDER", "CEO")).toBe("CEO");
    expect(F.uploadRule("production", "INSPECTION", null)).toBe("INTERNAL");
    expect(() => F.uploadRule("production", "RFQ", null)).toThrow();
    expect(F.uploadRule("office", "SHIPMENT", null)).toBe("CUSTOMER");
  });
});

describe("주문 첨부 목록", () => {
  it("같은 조회라도 역할마다 보이는 파일이 다르다 · 다른 거래처 주문은 열 수 없다", async () => {
    const ceo = await q<{ files: { id: string }[] }>("ceo", "file.forOrder", { orderId: orderA });
    const office = await q<{ files: { id: string }[] }>("office", "file.forOrder", { orderId: orderA });
    const cust = await q<{ files: { id: string; uploader_name: string }[] }>("custA", "portal.orderFiles", { orderId: orderA });
    expect(ceo.files.map((f) => f.id)).toContain(file.ceo);
    expect(office.files.map((f) => f.id)).not.toContain(file.ceo);
    expect(cust.files.map((f) => f.id).sort()).toEqual([file.custup, file.shared].sort());
    expect(cust.files.find((f) => f.id === file.shared)!.uploader_name).toBe("한별강화");
    await expect(q("custB", "portal.orderFiles", { orderId: orderA })).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
  it("검사 사진을 거래처와 공유하면 거래처 목록에 나타난다 (검사 표는 거래처 권한 밖이지만 파일은 공개 범위로)", async () => {
    const ins = (await sys<{ id: string; order_id: string }>(`select i.id, i.order_id from inspections i join orders o on o.id = i.order_id where o.customer_id = $1 limit 1`, [ids.members.custA.customerId]))[0];
    expect(ins, "데모 데이터에 거래처 A의 검사 기록이 있어야 함").toBeTruthy();
    const id = await put("inspPhoto", "INTERNAL", "production", ins.id, "INSPECTION");
    expect((await q<{ files: { id: string }[] }>("custA", "portal.orderFiles", { orderId: ins.order_id })).files.map((f) => f.id)).not.toContain(id);
    expect((await q<{ files: { id: string }[] }>("production", "file.forOrder", { orderId: ins.order_id })).files.map((f) => f.id)).toContain(id);
    await c("office", "file.setVisibility", { fileId: id, visibility: "CUSTOMER" });
    expect((await q<{ files: { id: string }[] }>("custA", "portal.orderFiles", { orderId: ins.order_id })).files.map((f) => f.id)).toContain(id);
  });
});

describe("만료 링크", () => {
  const parse = (url: string) => {
    const u = new URL(url, "http://x");
    return { id: u.pathname.split("/").pop()!, m: u.searchParams.get("m")!, e: Number(u.searchParams.get("e")), s: u.searchParams.get("s")! };
  };
  it("발급자가 볼 수 있는 거래처 공유 파일만 · 서명·만료 확인 · 내부 전용으로 바뀌면 막힘 · 발급자 사용 중지되면 막힘", async () => {
    const t = Date.now();
    const l = await F.issueFileLink(actor("custA"), file.shared, t);
    const p = parse(l.url);
    expect(await F.readFileByLink(p.id, p.m, p.e, p.s, t + 1000)).not.toBeNull();
    expect(await F.readFileByLink(p.id, p.m, p.e, p.s.slice(0, -2) + "xx", t)).toBeNull();
    expect(await F.readFileByLink(p.id, p.m, p.e + 1, p.s, t)).toBeNull();
    expect(await F.readFileByLink(p.id, p.m, p.e, p.s, p.e + 1)).toBeNull();
    expect(await F.readFileByLink(file.internal, p.m, p.e, p.s, t)).toBeNull();
    // 내부 전용·대표 전용 파일은 링크 발급 불가
    await expect(F.issueFileLink(actor("office"), file.internal)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(F.issueFileLink(actor("custA"), file.internal)).rejects.toMatchObject({ code: "NOT_FOUND" });
    // 발급 뒤 내부 전용으로 → 링크 차단
    const l2 = parse((await F.issueFileLink(actor("office"), file.custup, t)).url);
    expect(await F.readFileByLink(l2.id, l2.m, l2.e, l2.s, t)).not.toBeNull();
    await c("office", "file.setVisibility", { fileId: file.custup, visibility: "INTERNAL" });
    expect(await F.readFileByLink(l2.id, l2.m, l2.e, l2.s, t)).toBeNull();
    await c("office", "file.setVisibility", { fileId: file.custup, visibility: "CUSTOMER" });
    // 발급자 계정 사용 중지 → 링크 차단
    await sys(`update members set active = false where id = $1`, [ids.members.custA.id]);
    expect(await F.readFileByLink(p.id, p.m, p.e, p.s, t)).toBeNull();
    await sys(`update members set active = true where id = $1`, [ids.members.custA.id]);
  });
  it("내려받기·링크 발급·링크 사용이 모두 기록되고, 기록은 대표만 읽는다", async () => {
    const logs = await sys<{ via: string; n: number }>(`select via, count(*)::int as n from file_access_log group by via`);
    const by = Object.fromEntries(logs.map((l) => [l.via, l.n]));
    expect(by.SESSION).toBeGreaterThan(0);
    expect(by.LINK).toBeGreaterThan(0);
    expect(by.LINK_ISSUED).toBeGreaterThan(0);
    await expect(C.withActor(actor("office"), (tx) => tx.query(`select count(*) from file_access_log`))).rejects.toThrow(/permission denied/i);
    await expect(C.withActor(actor("custA"), (tx) => tx.query(`select count(*) from file_access_log`))).rejects.toThrow(/permission denied/i);
    expect((await C.withActor(actor("ceo"), (tx) => tx.query<{ n: number }>(`select count(*)::int as n from file_access_log`)))[0].n).toBeGreaterThan(0);
  });
});

describe("관리 명령", () => {
  it("대표 전용 지정·해제는 대표만 · 거래처는 공개 범위를 못 바꾼다", async () => {
    await expect(c("office", "file.setVisibility", { fileId: file.shared, visibility: "CEO" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c("custA", "file.setVisibility", { fileId: file.shared, visibility: "INTERNAL" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await c("ceo", "file.setVisibility", { fileId: file.shared, visibility: "CEO" });
    expect(await F.readFileForActor(actor("office"), file.shared)).toBeNull();
    await c("ceo", "file.setVisibility", { fileId: file.shared, visibility: "CUSTOMER" });
  });
  it("삭제: 거래처는 자기가 올린 것만 · 생산은 남이 올린 것 불가 · 삭제는 숨김(기록 남음)", async () => {
    await expect(c("custA", "file.delete", { fileId: file.shared, reason: "필요 없음" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(c("production", "file.delete", { fileId: file.shared, reason: "필요 없음" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    await c("custA", "file.delete", { fileId: file.custup, reason: "잘못 올림" });
    expect(await F.readFileForActor(actor("ceo"), file.custup)).toBeNull();
    const row = (await sys<{ deleted_at: unknown; deleted_by: string }>(`select deleted_at, deleted_by from files where id = $1`, [file.custup]))[0];
    expect(row.deleted_at).not.toBeNull();
    expect(row.deleted_by).toBe(ids.members.custA.id);
    expect((await sys(`select 1 from audit_log where command = 'file.delete' and entity_id = $1`, [file.custup])).length).toBe(1);
  });
});
