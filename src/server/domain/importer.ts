/**
 * 운영 자료 이관 — 미리보기(조회) · 저장(명령, 전체 성공 또는 전체 실패) · 묶음 되돌리기
 *
 * 정책
 * - 저장할 때 서버가 형식·참조·중복을 다시 검사한다 (미리보기 결과를 믿지 않음).
 * - 오류 행이 하나라도 있으면 아무것도 저장하지 않고 행별 오류 보고를 돌려준다.
 * - 이미 있는 자료와 겹치는 행(중복)은 건너뛰고 보고한다. 같은 사업자번호는 항상 중복.
 * - 운영(LIVE)에서 들어온 자료는 '이관(MIGRATED)'으로 분류 → 실증 표본·KPI에서 빠진다.
 * - 되돌리기: 이후 업무에 쓰이지 않은 묶음만. 거래처는 기록과 함께 삭제, 재고는 보정 이동(삭제 없음), 잔재는 폐기 처리.
 */
import { createHash } from "node:crypto";
import { AppError, stateError } from "@/lib/shared/errors";
import { josa } from "@/lib/shared/josa";
import { v } from "@/lib/shared/v";
import { IMPORT_KINDS, MAX_IMPORT_ROWS, customerDuplicates, validateRow, type ImportKind } from "@/lib/shared/importer";
import type { DataClass, Role } from "@/lib/shared/roles";
import { command, insertRow, newId, nextNumber, one, yymmdd, type Cx } from "../kernel";
import { elevated } from "../context";
import type { Tx } from "../sql";
import { addMove, shortReason, skuBalance, skuLabel } from "./inventory";
import { rescheduleAll } from "./reschedule";

export const KINDS = ["CUSTOMERS", "SHEET_STOCK", "REMNANTS"] as const;
export const rowsArg = v.arr(v.record(v.str({ max: 1000 }), { maxKeys: 20 }), { min: 1, max: MAX_IMPORT_ROWS, label: "행" });

export interface PreviewRow {
  index: number;
  status: "OK" | "ERROR" | "DUPLICATE";
  errors: string[];
  duplicateOf?: { id: string; name: string; reason: string } | null;
  value: Record<string, string | number | null>;
  /** 저장 대상 해석 결과 (예: 원판 규격 id) */
  resolved?: Record<string, string>;
}

export function assertRole(kind: ImportKind, role: Role) {
  if (!(IMPORT_KINDS[kind].roles as string[]).includes(role)) throw new AppError("FORBIDDEN", `${IMPORT_KINDS[kind].label} 자료는 이 역할로 이관할 수 없습니다.`);
}

async function materialIndex(tx: Tx): Promise<Map<string, string>> {
  const rows = await tx.query<{ id: string; code: string }>(`select id, code from materials where active`);
  const m = new Map<string, string>();
  for (const r of rows) {
    m.set(r.id.toUpperCase(), r.id);
    m.set(r.code.toUpperCase(), r.id);
  }
  return m;
}

/** 형식 + DB 대조 (중복·참조) */
export async function checkRows(tx: Tx, kind: ImportKind, raw: Record<string, string>[]): Promise<PreviewRow[]> {
  const out: PreviewRow[] = raw.map((r, i) => {
    const c = validateRow(kind, r);
    return { index: i + 1, status: c.errors.length ? "ERROR" : "OK", errors: c.errors, value: c.value, duplicateOf: null };
  });
  if (kind === "CUSTOMERS") {
    const existing = (await tx.query<{ id: string; name: string; biz_no: string; phone: string }>(`select id, name, biz_no, phone from customers`)).map((e) => ({ id: e.id, name: e.name, bizNo: e.biz_no, phone: e.phone }));
    const inFile: { id: string; name: string; bizNo: string; phone: string }[] = [];
    for (const r of out) {
      if (r.status === "ERROR") continue;
      const cand = { name: String(r.value.name ?? ""), bizNo: String(r.value.bizNo ?? ""), phone: String(r.value.phone ?? "") };
      const hit = customerDuplicates(cand, existing)[0];
      const fileHit = customerDuplicates(cand, inFile)[0];
      if (hit) {
        r.status = "DUPLICATE";
        r.duplicateOf = { id: hit.id, name: hit.name, reason: hit.reason };
      } else if (fileHit) {
        r.status = "DUPLICATE";
        r.duplicateOf = { id: fileHit.id, name: fileHit.name, reason: `${fileHit.reason}_IN_FILE` };
      } else inFile.push({ id: `row-${r.index}`, ...cand });
    }
  } else {
    const mats = await materialIndex(tx);
    const skus = new Set((await tx.query<{ id: string }>(`select id from sheet_skus where active`)).map((s) => s.id));
    const lots = new Set((await tx.query<{ lot_no: string }>(`select lot_no from sheet_lots where cancelled_at is null`)).map((s) => s.lot_no));
    const fileLots = new Set<string>();
    for (const r of out) {
      if (r.status === "ERROR") continue;
      const mat = mats.get(String(r.value.material ?? "").toUpperCase());
      if (!mat) {
        r.status = "ERROR";
        r.errors.push(`'${r.value.material}' 재질을 찾을 수 없습니다 (설정의 재질 목록 확인)`);
        continue;
      }
      r.resolved = { materialId: mat };
      if (kind === "SHEET_STOCK") {
        const w = Number(r.value.widthMm);
        const h = Number(r.value.heightMm);
        // 가로·세로를 바꿔 적은 경우도 같은 규격으로 본다
        const sku = [`${mat}-${w}x${h}`, `${mat}-${h}x${w}`].find((id) => skus.has(id));
        if (!sku) {
          r.status = "ERROR";
          r.errors.push(`원판 규격 ${mat} ${w}×${josa(h, "이")} 등록되어 있지 않습니다 (설정 → 원판 규격에서 먼저 등록)`);
          continue;
        }
        r.resolved.skuId = sku;
        const lot = r.value.lotNo ? String(r.value.lotNo) : "";
        if (lot && (lots.has(lot) || fileLots.has(lot))) {
          r.status = "DUPLICATE";
          r.duplicateOf = { id: lot, name: `LOT ${lot}`, reason: lots.has(lot) ? "LOT_NO" : "LOT_NO_IN_FILE" };
          continue;
        }
        if (lot) fileLots.add(lot);
      }
    }
  }
  return out;
}

export function summary(rows: PreviewRow[]) {
  return { total: rows.length, ok: rows.filter((r) => r.status === "OK").length, error: rows.filter((r) => r.status === "ERROR").length, duplicate: rows.filter((r) => r.status === "DUPLICATE").length };
}

const migratedClass = (c: DataClass): DataClass => (c === "LIVE" ? "MIGRATED" : c);

export const importCommit = command({
  name: "import.commit",
  planning: "RESCHEDULE",
  roles: ["ceo", "office"],
  args: v.obj({ kind: v.oneOf(KINDS, "자료 종류"), fileName: v.dflt(v.str({ max: 120 }), ""), rows: rowsArg, confirmDuplicate: v.dflt(v.bool(), false) }),
}).run(async (cx, a) => {
  assertRole(a.kind, cx.actor.role);
  // 같은 내용을 다시 올리면(새로고침 뒤 재전송 등) 재고·거래처가 두 번 들어간다 → 확인을 받는다
  const contentHash = createHash("sha256").update(JSON.stringify({ k: a.kind, r: a.rows })).digest("hex");
  const same = (await cx.tx.query<{ id: string; created_at: Date | string }>(`select id, created_at from import_batches where kind = $1 and content_hash = $2 and status = 'DONE' limit 1`, [a.kind, contentHash]))[0];
  if (same && !a.confirmDuplicate) throw new AppError("DUPLICATE", "같은 내용의 자료를 이미 이관했습니다. 그래도 한 번 더 넣으려면 확인을 눌러주세요.", { matches: [{ name: `이관 묶음 ${same.id}`, reason: "같은 파일 내용" }], confirmArg: "confirmDuplicate" });
  const rows = await checkRows(cx.tx, a.kind, a.rows);
  const s = summary(rows);
  if (s.error > 0) {
    // 전체 실패: 아무것도 저장하지 않고 고칠 행을 알려준다
    throw new AppError("VALIDATION", `오류가 있는 행 ${s.error}건을 고친 뒤 다시 저장해주세요. (전체 ${s.total}행 중 아무것도 저장하지 않았습니다)`, {
      report: rows.filter((r) => r.status === "ERROR").slice(0, 100).map((r) => ({ index: r.index, errors: r.errors })),
      summary: s,
    });
  }
  const dc = migratedClass(cx.dataClass);
  const batchId = newId("imp");
  const ids: string[] = [];
  const lotSeqBase = yymmdd(cx.today);
  for (const r of rows.filter((x) => x.status === "OK")) {
    const val = r.value;
    if (a.kind === "CUSTOMERS") {
      const n = await nextNumber(cx.tx, cx.actor.companyId, "customer");
      const id = newId("cus");
      await insertRow(cx.tx, "customers", {
        id,
        company_id: cx.actor.companyId,
        code: `C${String(n).padStart(4, "0")}`,
        name: val.name,
        segment: val.segment ?? "ETC",
        biz_no: val.bizNo ?? "",
        phone: val.phone ?? "",
        email: val.email ?? "",
        address: val.address ?? "",
        region: val.region ?? "",
        payment_terms_days: val.paymentTermsDays ?? 30,
        owner_member_id: cx.actor.role === "office" ? cx.actor.memberId : null,
        note: val.note ?? "",
        status: "ACTIVE",
        data_class: dc,
        created_at: cx.now,
        updated_at: cx.now,
      });
      if (val.contactName) await insertRow(cx.tx, "customer_contacts", { id: newId("cct"), company_id: cx.actor.companyId, customer_id: id, name: val.contactName, phone: val.contactPhone ?? "", created_at: cx.now });
      ids.push(id);
    } else if (a.kind === "SHEET_STOCK") {
      const id = newId("lot");
      const lotNo = val.lotNo ? String(val.lotNo) : `MIG-${lotSeqBase}-${batchId.slice(-4)}-${String(r.index).padStart(4, "0")}`;
      const skuId = r.resolved!.skuId;
      // 매입 단가는 대표만 넣는다 (입고와 같은 규칙) — 사무실 이관은 원판 규격의 기준 단가로 기록하고 출처를 남긴다
      const ceoPrice = cx.actor.role === "ceo" && val.unitCost !== undefined && val.unitCost !== null && val.unitCost !== "";
      const unitCost = ceoPrice ? Number(val.unitCost) : (await elevated(cx.tx, () => cx.tx.query<{ unit_cost: number }>(`select unit_cost from sheet_skus where id = $1`, [skuId])))[0]?.unit_cost ?? 0;
      await insertRow(cx.tx, "sheet_lots", { id, company_id: cx.actor.companyId, sku_id: skuId, lot_no: lotNo, supplier: val.supplier ?? "", received_on: val.receivedOn ?? cx.today, qty_received: val.qty, unit_cost: unitCost, price_source: ceoPrice ? "IMPORT" : "SKU_DEFAULT", data_class: dc, created_by: cx.actor.memberId, created_at: cx.now });
      await addMove({ ...cx, dataClass: dc }, { skuId, kind: "RECEIPT", dOnHand: Number(val.qty), dReserved: 0, refType: "import", refId: batchId, lotId: id, note: "기초 재고 이관" });
      ids.push(id);
    } else {
      const id = newId("rem");
      await insertRow(cx.tx, "remnants", { id, company_id: cx.actor.companyId, material_id: r.resolved!.materialId, width_mm: val.widthMm, height_mm: val.heightMm, status: "AVAILABLE", location: val.location ?? "", data_class: dc, created_at: cx.now, updated_at: cx.now });
      ids.push(id);
    }
  }
  const report = { summary: s, duplicates: rows.filter((r) => r.status === "DUPLICATE").slice(0, 200).map((r) => ({ index: r.index, duplicateOf: r.duplicateOf })) };
  await insertRow(cx.tx, "import_batches", { id: batchId, company_id: cx.actor.companyId, kind: a.kind, file_name: a.fileName, status: "DONE", content_hash: contentHash, rows_total: s.total, rows_created: ids.length, rows_skipped: s.duplicate, entity_ids: ids, report, data_class: dc, created_by: cx.actor.memberId, created_at: cx.now });
  await cx.audit("import_batch", batchId, null, { kind: a.kind, fileName: a.fileName, created: ids.length, skipped: s.duplicate, dataClass: dc });
  await cx.emit({ type: "IMPORT_COMMITTED", entityType: "import_batch", entityId: batchId, payload: { kind: a.kind, created: ids.length, skipped: s.duplicate, dataClass: dc } });
  // 원판·잔재가 늘면 기다리던 주문의 출하 예정일이 당겨진다. 이관은 발주와 잇지 않으므로, 같은 규격의 들어올 발주가 있으면 알려준다
  const again = a.kind === "CUSTOMERS" ? null : await rescheduleAll(cx, "재고 이관");
  const openPurchases = a.kind === "SHEET_STOCK" ? Number((await cx.tx.query<{ n: number }>(`select count(*)::int as n from sheet_orders where status = 'ORDERED' and qty > received_qty and sku_id = any($1)`, [[...new Set(rows.filter((x) => x.status === "OK").map((x) => x.resolved!.skuId))]]))[0].n) : 0;
  return { batchId, created: ids.length, skipped: s.duplicate, dataClass: dc, moved: again?.impacts.length ?? 0, openPurchases };
});

/** 묶음 되돌리기 — 이후 업무에 쓰인 자료가 하나라도 있으면 전부 거부 (부분 되돌리기 없음) */
export const importRevert = command({
  name: "import.revert",
  planning: "RESCHEDULE",
  roles: ["ceo", "office"],
  args: v.obj({ batchId: v.id("imp_"), expectedVersion: v.int({ min: 1 }), reason: v.str({ min: 2, max: 300, label: "되돌리는 사유" }) }),
}).run(async (cx, a) => {
  const b = await one<{ kind: ImportKind; status: string; version: number; entity_ids: string[] }>(cx.tx, `select kind, status, version, entity_ids from import_batches where id = $1 for update`, [a.batchId], "이관 묶음");
  assertRole(b.kind, cx.actor.role);
  if (b.status !== "DONE") throw stateError("이미 되돌린 묶음입니다.");
  if (b.version !== a.expectedVersion) throw new AppError("VERSION_CONFLICT", "다른 사용자가 먼저 처리했습니다. 새로고침 후 다시 확인해주세요.");
  const ids = b.entity_ids ?? [];
  const used: string[] = [];
  if (b.kind === "CUSTOMERS") {
    for (const t of ["rfqs", "orders", "inquiries", "members", "crm_activities"]) {
      const r = await cx.tx.query<{ customer_id: string }>(`select distinct customer_id from ${t} where customer_id = any($1)`, [ids]);
      used.push(...r.map((x) => `${t}:${x.customer_id}`));
    }
    if (used.length) throw stateError(`이관 뒤 업무 기록이 생긴 거래처가 있어 되돌릴 수 없습니다 (${used.length}건). 해당 거래처는 개별로 '거래 중지' 처리하세요.`, { used: used.slice(0, 50) });
    const before = await cx.tx.query(`select id, code, name, biz_no, phone from customers where id = any($1)`, [ids]);
    await cx.tx.query(`delete from customer_contacts where customer_id = any($1)`, [ids]);
    await cx.tx.query(`delete from customers where id = any($1)`, [ids]);
    await cx.audit("import_batch", a.batchId, { customers: before }, { reverted: true, reason: a.reason });
  } else if (b.kind === "SHEET_STOCK") {
    const all = await cx.tx.query<{ id: string; sku_id: string; lot_no: string; qty_received: number; cancelled_at: Date | string | null; moved: number }>(
      `select l.id, l.sku_id, l.lot_no, l.qty_received, l.cancelled_at, coalesce((select sum(m.d_on_hand) from inventory_moves m where m.lot_id = l.id and m.kind <> 'RECEIPT'),0)::int as moved from sheet_lots l where l.id = any($1)`,
      [ids],
    );
    // 이미 하나씩 취소한 LOT는 재고가 돌아와 있다 → 남은 것만 되돌린다
    const lots = all.filter((l) => !l.cancelled_at);
    for (const l of lots) if (Number(l.moved) !== 0) used.push(`LOT ${l.lot_no}`);
    if (used.length) throw stateError(`이미 사용된 LOT가 있어 되돌릴 수 없습니다: ${used.slice(0, 5).join(", ")}${used.length > 5 ? " 외" : ""}. 재고 조정으로 처리하세요.`, { used });
    for (const l of lots) {
      const bal = await skuBalance(cx.tx, l.sku_id);
      if (bal.available < l.qty_received) throw stateError(`${await skuLabel(cx.tx, l.sku_id)}: ${shortReason(bal, l.qty_received)} 그래서 이 묶음은 되돌릴 수 없습니다.`);
      // 삭제하지 않고 보정 이동으로 0으로 만든다 (원장 추적 유지)
      await addMove(cx, { skuId: l.sku_id, kind: "ADJUST", dOnHand: -l.qty_received, dReserved: 0, refType: "import-revert", refId: a.batchId, lotId: l.id, note: `이관 취소: ${a.reason}` });
    }
    // 취소한 LOT로 표시해야 같은 LOT 번호로 바로잡아 다시 넣을 수 있다
    await cx.tx.query(`update sheet_lots set cancelled_at = $2, cancel_reason = $3 where id = any($1)`, [lots.map((l) => l.id), cx.now, `이관 취소: ${a.reason}`.slice(0, 300)]);
    await cx.audit("import_batch", a.batchId, { lots: lots.map((l) => ({ id: l.id, lotNo: l.lot_no, qty: l.qty_received })) }, { reverted: true, reason: a.reason });
  } else {
    const rems = await cx.tx.query<{ id: string; status: string }>(`select id, status from remnants where id = any($1)`, [ids]);
    if (rems.some((r) => r.status !== "AVAILABLE")) throw stateError("이미 계획에 예약되었거나 사용된 잔재가 있어 되돌릴 수 없습니다.");
    await cx.tx.query(`update remnants set status = 'SCRAPPED', location = $2, version = version + 1, updated_at = now() where id = any($1)`, [ids, `이관 취소: ${a.reason}`.slice(0, 60)]);
    await cx.audit("import_batch", a.batchId, { remnants: ids.length }, { reverted: true, reason: a.reason });
  }
  await cx.tx.query(`update import_batches set status = 'REVERTED', reverted_by = $2, reverted_at = $3, revert_reason = $4, version = version + 1 where id = $1`, [a.batchId, cx.actor.memberId, cx.now.toISOString(), a.reason]);
  await cx.emit({ type: "IMPORT_REVERTED", entityType: "import_batch", entityId: a.batchId, payload: { kind: b.kind, count: ids.length } });
  if (b.kind !== "CUSTOMERS") await rescheduleAll(cx, "재고 이관 취소");
  return { ok: true, count: ids.length };
});

