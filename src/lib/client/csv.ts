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
