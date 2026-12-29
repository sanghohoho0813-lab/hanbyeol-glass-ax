import { call } from "./api";

/** CSV 내보내기 (엑셀에서 한글이 깨지지 않게 BOM 포함 · 수식 주입 방지) */
export function toCsv(rows: Record<string, unknown>[], cols: [string, string][]): string {
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.map(([, h]) => esc(h)).join(","), ...rows.map((r) => cols.map(([k]) => esc(r[k])).join(","))].join("\r\n");
}

export function downloadCsv(name: string, rows: Record<string, unknown>[], cols: [string, string][]) {
  const blob = new Blob(["﻿" + toCsv(rows, cols)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name.endsWith(".csv") ? name : `${name}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type ExportKind = "quotes" | "invoices" | "payments" | "closeouts" | "proofs";
/** 목록 전체를 나눠 받아 하나로 (화면에 보이는 만큼이 아니라 전부) — 권한은 서버가 확인한다 */
export async function fetchAllRows(kind: ExportKind, filter: Record<string, string> = {}): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  const seen = new Set<unknown>();
  let offset: number | null = 0;
  while (offset !== null) {
    const r: { data: { rows: Record<string, unknown>[]; next: number | null } } = await call("/api/query", { json: kind === "proofs" ? { name: "evidence.export", args: { ...filter, offset } } : { name: "export.rows", args: { kind, offset } } });
    // 받는 동안 새 기록이 들어오면 순서가 밀릴 수 있다 → 같은 기록은 한 번만
    for (const row of r.data.rows) if (!seen.has(row.id)) out.push((seen.add(row.id), row));
    offset = r.data.next;
  }
  return out;
}
