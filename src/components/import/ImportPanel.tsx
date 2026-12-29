"use client";
/**
 * 운영 자료 이관 — ① 파일 선택(UTF-8·EUC-KR 자동) ② 열 맞추기 ③ 검사(서버 미리보기) ④ 저장(오류 0건일 때만, 전체 저장) ⑤ 기록·되돌리기
 * 서버가 저장할 때 같은 검사를 다시 한다. 이 화면의 검사 결과는 안내용이다.
 */
import { useMemo, useState } from "react";
import { FileUp, RotateCcw, Upload } from "lucide-react";
import { ApiError, call } from "@/lib/client/api";
import { useCommand, useQuery } from "@/lib/client/data";
import { dt } from "@/lib/client/format";
import { downloadCsv } from "@/lib/client/csv";
import { IMPORT_KINDS, MAX_IMPORT_ROWS, applyMapping, guessMapping, parseCsv, type ImportKind } from "@/lib/shared/importer";
import { Q, Section, TableWrap } from "@/components/common";
import { ReasonButton } from "@/components/actions";
import { useToast } from "@/components/ui/overlay";
import { Badge, Button, Empty, ErrorBox, Notice, Select, Tabs, cx } from "@/components/ui/ui";

interface PreviewRow {
  index: number;
  status: "OK" | "ERROR" | "DUPLICATE";
  errors: string[];
  duplicateOf?: { id: string; name: string; reason: string } | null;
  value: Record<string, string | number | null>;
}
interface Preview {
  rows: PreviewRow[];
  summary: { total: number; ok: number; error: number; duplicate: number };
}
interface Batch {
  id: string;
  kind: ImportKind;
  file_name: string;
  status: string;
  rows_total: number;
  rows_created: number;
  rows_skipped: number;
  data_class: string;
  created_at: string;
  reverted_at: string | null;
  revert_reason: string;
  version: number;
  created_by_name: string | null;
}

const DUP_LABEL: Record<string, string> = { BIZ_NO: "같은 사업자번호", NAME: "같은 거래처명", PHONE: "같은 전화번호", LOT_NO: "이미 있는 LOT 번호" };
const dupLabel = (r: string) => (r.endsWith("_IN_FILE") ? `${DUP_LABEL[r.replace("_IN_FILE", "")] ?? r} (파일 안)` : (DUP_LABEL[r] ?? r));

/** UTF-8로 읽고, 깨지면 EUC-KR(엑셀 한글 CSV 기본)로 다시 읽는다 */
async function readText(file: File): Promise<{ text: string; encoding: string }> {
  const buf = await file.arrayBuffer();
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(buf), encoding: "UTF-8" };
  } catch {
    return { text: new TextDecoder("euc-kr").decode(buf), encoding: "EUC-KR" };
  }
}

export function ImportPanel() {
  const [kind, setKind] = useState<ImportKind>("CUSTOMERS");
  const def = IMPORT_KINDS[kind];
  const [file, setFile] = useState<{ name: string; encoding: string; header: string[]; body: string[][] } | null>(null);
  const [mapping, setMapping] = useState<Record<string, number | null>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<ApiError | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const cmd = useCommand();
  const toast = useToast();
  const batches = useQuery<Batch[]>("import.list", {});
  const rows = useMemo(() => (file ? applyMapping(file.body, mapping) : []), [file, mapping]);

  function reset(k: ImportKind = kind) {
    setKind(k);
    setFile(null);
    setMapping({});
    setPreview(null);
    setErr(null);
    setReadErr(null);
  }

  async function onFile(f: File | undefined) {
    setPreview(null);
    setErr(null);
    setReadErr(null);
    if (!f) return;
    if (f.size > 3_000_000) return setReadErr("파일이 너무 큽니다 (3MB 이하). 나눠서 올려주세요.");
    const { text, encoding } = await readText(f);
    const all = parseCsv(text);
    if (all.length < 2) return setReadErr("첫 줄(머리글)과 자료가 한 줄 이상 있어야 합니다.");
    const [header, ...body] = all;
    if (body.length > MAX_IMPORT_ROWS) return setReadErr(`한 번에 ${MAX_IMPORT_ROWS}행까지 올릴 수 있습니다 (지금 ${body.length}행). 나눠서 올려주세요.`);
    setFile({ name: f.name, encoding, header, body });
    setMapping(guessMapping(header, kind));
  }

  async function check() {
    setChecking(true);
    setErr(null);
    try {
      const r = await call<{ data: Preview }>("/api/query", { json: { name: "import.preview", args: { kind, rows } } });
      setPreview(r.data);
    } catch (e) {
      setErr(e as ApiError);
    } finally {
      setChecking(false);
    }
  }

  async function commit() {
    const r = await cmd.run<{ created: number; skipped: number; dataClass: string; moved: number; openPurchases: number }>("import.commit", { kind, fileName: file?.name ?? "", rows });
    if (r) {
      toast("ok", `${r.created}건 저장 · 중복 ${r.skipped}건 건너뜀${r.moved ? ` · 주문 ${r.moved}건의 출하 예정일을 다시 계산했습니다` : ""}`);
      // 이관한 원판이 이미 발주로 기다리던 것이면 두 번 잡힌다 — 고를 수 없으니 확인하라고 말한다
      if (r.openPurchases) toast("warn", `이관한 규격에 아직 '들어올 발주'가 ${r.openPurchases}건 있습니다. 같은 원판이면 원판 소요·발주에서 그 발주를 취소해주세요.`);
      reset();
    }
  }

  const missingRequired = def.fields.filter((f) => f.required && (mapping[f.key] === null || mapping[f.key] === undefined));
  const report = (cmd.error?.details as { report?: { index: number; errors: string[] }[] } | undefined)?.report;

  return (
    <div className="space-y-5">
      <Section primary title="운영 자료 이관" sub="엑셀에서 'CSV(쉼표로 분리)'로 저장한 파일을 올립니다. 저장 전에 미리 검사하고, 오류가 1건이라도 있으면 아무것도 저장하지 않습니다.">
        <Tabs className="mb-3" value={kind} onChange={(k) => reset(k)} items={(Object.keys(IMPORT_KINDS) as ImportKind[]).map((k) => ({ id: k, label: IMPORT_KINDS[k].label }))} />
        <p className="text-[0.84rem] text-ink-2">{def.desc}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <label className="hov press inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border border-line-strong bg-surface px-4 text-[0.88rem] font-semibold">
            <FileUp size={17} aria-hidden /> CSV 파일 선택
            <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => onFile(e.target.files?.[0])} data-testid="import-file" aria-label="CSV 파일 선택" />
          </label>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              downloadCsv(
                `이관양식_${def.label}`,
                [],
                def.fields.map((f) => [f.key, f.label] as [string, string]),
              )
            }
          >
            빈 양식 받기
          </Button>
          {file && (
            <span className="text-[0.78rem] text-ink-3">
              {file.name} · {file.body.length}행 · {file.encoding}
            </span>
          )}
        </div>
        {readErr && (
          <div className="mt-3">
            <Notice tone="bad">{readErr}</Notice>
          </div>
        )}
      </Section>

      {file && (
        <Section title="열 맞추기" sub="파일의 어느 열이 어떤 항목인지 확인하세요. 머리글 이름으로 자동 추정했습니다.">
          <div className="grid gap-2 @3xl/main:grid-cols-2">
            {def.fields.map((f) => (
              <label key={f.key} className="flex min-w-0 items-center gap-2 text-[0.84rem]">
                <span className="w-32 shrink-0 font-semibold">
                  {f.label}
                  {f.required && <span className="text-bad"> *</span>}
                </span>
                <Select
                  value={mapping[f.key] ?? ""}
                  onChange={(e) => {
                    setPreview(null);
                    setMapping({ ...mapping, [f.key]: e.target.value === "" ? null : Number(e.target.value) });
                  }}
                  aria-label={`${f.label} 열`}
                  data-testid={`map-${f.key}`}
                >
                  <option value="">— 없음 —</option>
                  {file.header.map((h, i) => (
                    <option key={i} value={i}>
                      {h || `${i + 1}번째 열`} {file.body[0]?.[i] ? `(예: ${file.body[0][i].slice(0, 14)})` : ""}
                    </option>
                  ))}
                </Select>
              </label>
            ))}
          </div>
          {missingRequired.length > 0 && <p className="mt-2 text-[0.8rem] font-semibold text-bad">필수 항목 열을 골라주세요: {missingRequired.map((f) => f.label).join(", ")}</p>}
          <div className="mt-3 flex justify-end">
            <Button busy={checking} disabled={missingRequired.length > 0} onClick={check} data-testid="import-check">
              검사하기
            </Button>
          </div>
          <ErrorBox error={err} />
        </Section>
      )}

      {preview && (
        <Section
          title="검사 결과"
          right={
            <span className="flex flex-wrap gap-1.5" data-testid="import-summary">
              <Badge tone="ok">저장 가능 {preview.summary.ok}</Badge>
              <Badge tone={preview.summary.duplicate ? "warn" : "neutral"}>중복(건너뜀) {preview.summary.duplicate}</Badge>
              <Badge tone={preview.summary.error ? "bad" : "neutral"}>오류 {preview.summary.error}</Badge>
            </span>
          }
        >
          {preview.summary.error > 0 && (
            <Notice tone="bad" title="오류를 고쳐야 저장할 수 있습니다">
              파일을 고친 뒤 다시 올리세요. 일부만 저장하지 않습니다 (전체 저장 또는 전체 취소).
            </Notice>
          )}
          <TableWrap>
            <table className="tbl mt-2 min-w-[640px]" data-testid="import-rows">
              <thead>
                <tr>
                  <th>행</th>
                  <th>결과</th>
                  {def.fields.slice(0, 4).map((f) => (
                    <th key={f.key}>{f.label}</th>
                  ))}
                  <th>설명</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows
                  .slice()
                  .sort((a, b) => (a.status === b.status ? a.index - b.index : a.status === "ERROR" ? -1 : b.status === "ERROR" ? 1 : a.status === "DUPLICATE" ? -1 : 1))
                  .slice(0, 200)
                  .map((r) => (
                    <tr key={r.index} className={cx(r.status === "ERROR" && "bg-bad-soft/40")}>
                      <td className="num">{r.index + 1}</td>
                      <td>
                        <Badge tone={r.status === "OK" ? "ok" : r.status === "ERROR" ? "bad" : "warn"}>{r.status === "OK" ? "저장" : r.status === "ERROR" ? "오류" : "중복"}</Badge>
                      </td>
                      {def.fields.slice(0, 4).map((f) => (
                        <td key={f.key} className="max-w-[12rem] truncate">
                          {r.value[f.key] ?? "—"}
                        </td>
                      ))}
                      <td className="text-[0.78rem]">{r.status === "ERROR" ? r.errors.join(" · ") : r.duplicateOf ? `${dupLabel(r.duplicateOf.reason)}: ${r.duplicateOf.name}` : ""}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </TableWrap>
          <p className="mt-1 text-[0.72rem] text-ink-3">행 번호는 머리글을 1행으로 센 파일의 줄 번호입니다. 운영 배포에서 저장한 자료는 &lsquo;이관(MIGRATED)&rsquo;으로 분류되어 실증 표본·KPI에서 빠집니다.</p>
          {report && (
            <div className="mt-2">
              <Notice tone="bad" title="서버 검사에서 오류가 나와 아무것도 저장하지 않았습니다">
                {report.slice(0, 5).map((x) => `${x.index + 1}행: ${x.errors.join(", ")}`).join(" / ")}
              </Notice>
            </div>
          )}
          <ErrorBox error={report ? null : cmd.error} />
          <div className="mt-3 flex justify-end">
            <Button icon={<Upload size={16} />} busy={cmd.busy} disabled={preview.summary.error > 0 || preview.summary.ok === 0} onClick={commit} data-testid="import-commit">
              {preview.summary.ok}건 저장
            </Button>
          </div>
        </Section>
      )}

      <Section title="이관 기록" sub="이후 업무에 쓰이지 않은 묶음만 되돌릴 수 있습니다 (거래처는 삭제, 재고는 보정 기록, 잔재는 폐기 처리).">
        <Q q={batches} rows={3}>
          {(list) =>
            list.length === 0 ? (
              <Empty title="아직 이관한 자료가 없습니다." />
            ) : (
              <ul className="divide-y divide-line" data-testid="import-batches">
                {list.map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[0.84rem]">
                    <span className="min-w-0">
                      <b>{IMPORT_KINDS[b.kind]?.label ?? b.kind}</b> {b.file_name && <span className="text-ink-3">· {b.file_name}</span>}
                      <span className="block text-[0.74rem] text-ink-3">
                        {dt(b.created_at)} · {b.created_by_name ?? "—"} · 저장 {b.rows_created} · 중복 {b.rows_skipped} · 분류 {b.data_class}
                        {b.reverted_at && ` · 되돌림 ${dt(b.reverted_at)} (${b.revert_reason})`}
                      </span>
                    </span>
                    {b.status === "DONE" ? (
                      <ReasonButton name="import.revert" args={{ batchId: b.id, expectedVersion: b.version }} title="이관 되돌리기" label="되돌리는 사유" icon={<RotateCcw size={14} />} done="되돌렸습니다." size="sm" variant="ghost" testid="import-revert">
                        되돌리기
                      </ReasonButton>
                    ) : (
                      <Badge>되돌림</Badge>
                    )}
                  </li>
                ))}
              </ul>
            )
          }
        </Q>
      </Section>
    </div>
  );
}
