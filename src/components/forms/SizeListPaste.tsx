"use client";
/**
 * 치수 목록 붙여넣기 — 엑셀 표·카카오톡 본문을 견적 품목으로 (정해진 규칙으로 읽음 · AI 모델 아님)
 * 읽은 결과를 넣기 전에 사람이 확인한다: 못 읽은 줄, 추측한 값, 목록 합계와의 차이를 숨기지 않는다.
 */
import { useMemo, useState } from "react";
import { ClipboardPaste } from "lucide-react";
import { EDGE_LABEL, INTERLAYER_LABEL, PRODUCT_LABEL } from "@/lib/client/labels";
import { MAX_SIZE_TEXT, mergeSame, parseSizeList, resolveSpec, sumArea, sumQty, type SizeEdge, type SizeKind, type SizeMaterial, type SizeRow } from "@/lib/shared/sizeList";
import { CloseButton, Modal } from "@/components/ui/overlay";
import { Badge, Button, Field, Notice, Select, Textarea, Toggle } from "@/components/ui/ui";

export interface PasteDefaults {
  kind: SizeKind;
  materialId: string;
  edge: SizeEdge;
}
const EXAMPLE = "투명 8T 강화\n거실 창 1200×1800 4장\n안방 900×1500 2장\n주방 1,250×1,100 = 1\n합계 7장";

const BASE: PasteDefaults = { kind: "TEMPERED", materialId: "CL8", edge: "FLAT_POLISH" };

export function SizeListPaste({ open, onClose, materials, room, onAdd }: { open: boolean; onClose: () => void; materials: SizeMaterial[]; /** 더 넣을 수 있는 품목 수 */ room: number; onAdd: (rows: SizeRow[], base: PasteDefaults) => void }) {
  const [text, setText] = useState("");
  const [base, setBase] = useState<PasteDefaults>(BASE);
  const [merge, setMerge] = useState(false);
  const read = useMemo(() => parseSizeList(text, materials), [text, materials]);
  const merged = useMemo(() => mergeSame(read.rows), [read.rows]);
  const rows = merge ? merged : read.rows;
  const over = rows.length - room;
  const noQty = rows.filter((r) => r.qty === null).length;
  const usesBase = rows.some((r) => !r.kind || !r.materialIds || !r.edge);
  const mismatch = read.declaredQty !== null && read.declaredQty !== sumQty(read.rows);
  const name = (r: SizeRow) => {
    const x = resolveSpec(r, base);
    const m = x.materialIds.map((id) => materials.find((y) => y.id === id)?.name ?? id);
    return `${PRODUCT_LABEL[x.kind]} · ${m.length > 1 && m[0] === m[1] ? `${m[0]} 2장` : m.join(" + ")} · ${EDGE_LABEL[x.edge]}${x.kind === "LAMINATED" ? ` · ${INTERLAYER_LABEL[x.interlayer]}` : ""}`;
  };
  const clear = () => (setText(""), setMerge(false));
  function add() {
    onAdd(rows, base);
    clear();
    onClose();
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      discard={() => (clear(), setBase(BASE))}
      wide
      testid="size-paste"
      title="치수 목록 붙여넣기"
      footer={
        <>
          <CloseButton>취소</CloseButton>
          <Button onClick={add} disabled={!rows.length || over > 0} data-testid="size-paste-add">
            {rows.length ? `품목 ${rows.length}개 넣기` : "품목 넣기"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <Field label="치수 목록" hint="엑셀에서 표를 복사해 붙여넣거나, 받은 문자를 그대로 붙여넣으세요. 치수는 mm로 읽습니다." htmlFor="size-paste-text">
            <Textarea id="size-paste-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_SIZE_TEXT} rows={7} className="num min-h-[9rem] text-[0.88rem]" placeholder={EXAMPLE} data-testid="size-paste-text" />
          </Field>
          {!text && (
            <button type="button" onClick={() => setText(EXAMPLE)} className="hov press mt-1 inline-flex min-h-[44px] items-center rounded-lg px-2 text-[0.8rem] font-semibold text-tink hover:bg-active-soft" data-testid="size-paste-example">
              예시로 보기
            </button>
          )}
        </div>

        {text.trim() !== "" && (
          <>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1" data-testid="size-paste-summary">
              <p className="text-[1rem] font-bold">
                품목 <span className="num">{rows.length}</span>개 · <span className="num">{sumQty(rows).toLocaleString()}</span>장
              </p>
              <p className="num text-[0.82rem] text-ink-3">{sumArea(rows).toFixed(1)}㎡</p>
              {read.declaredQty !== null && !mismatch && read.rows.length > 0 && <Badge tone="ok">목록 합계 {read.declaredQty}장과 같음</Badge>}
            </div>
            {mismatch && (
              <Notice tone="warn" title={`목록에 적힌 합계는 ${read.declaredQty!.toLocaleString()}장, 읽은 수량은 ${sumQty(read.rows).toLocaleString()}장입니다`}>
                빠졌거나 잘못 읽은 줄이 있는지 아래에서 확인해주세요.
              </Notice>
            )}
            {read.guesses.length > 0 && (
              <Notice tone="info" title="사양 줄을 이렇게 읽었습니다">
                <ul className="mt-1 space-y-1" data-testid="size-paste-guesses">
                  {read.guesses.map((s, i) => (
                    <li key={`${s.no}-${i}`}>
                      <b className="num">{s.no}번째 줄</b> “{s.raw.slice(0, 60)}” — {s.reason}. 아래 줄에 적용했습니다.
                    </li>
                  ))}
                </ul>
              </Notice>
            )}
            {read.skipped.length > 0 && (
              <Notice tone="warn" title={`읽지 못한 줄 ${read.skipped.length}개 — 품목에 들어가지 않습니다`}>
                <ul className="mt-1 space-y-1" data-testid="size-paste-skipped">
                  {read.skipped.map((s, i) => (
                    <li key={`${s.no}-${i}`}>
                      <b className="num">{s.no}번째 줄</b> “{s.raw.slice(0, 60)}” — {s.reason}
                    </li>
                  ))}
                </ul>
              </Notice>
            )}
            {over > 0 && (
              <Notice tone="bad" title={`한 번에 넣을 수 있는 품목보다 ${over}개 많습니다`}>
                {merged.length < read.rows.length && !merge ? "‘같은 규격은 한 줄로 합치기’를 켜 보세요. " : ""}남는 품목은 견적 요청을 나누어 보내주세요.
              </Notice>
            )}
            {rows.length > 0 && (
              <>
                <fieldset className="rounded-xl bg-surface-2 p-3">
                  <legend className="sr-only">목록에 사양이 없을 때 쓸 기본 사양</legend>
                  <p className="text-[0.82rem] font-semibold text-ink-2">{usesBase ? "목록에 없는 사양은 이것으로 넣습니다" : "모든 줄에 사양이 적혀 있어 기본 사양은 쓰지 않습니다"}</p>
                  <div className="mt-2 grid gap-2 sm:grid-cols-3">
                    <Select aria-label="기본 제품" value={base.kind} onChange={(e) => setBase({ ...base, kind: e.target.value as SizeKind })} disabled={!usesBase} data-testid="size-paste-kind">
                      {Object.entries(PRODUCT_LABEL).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </Select>
                    <Select aria-label="기본 유리" value={base.materialId} onChange={(e) => setBase({ ...base, materialId: e.target.value })} disabled={!usesBase} data-testid="size-paste-material">
                      {materials.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name}
                        </option>
                      ))}
                    </Select>
                    <Select aria-label="기본 가장자리 가공" value={base.edge} onChange={(e) => setBase({ ...base, edge: e.target.value as SizeEdge })} disabled={!usesBase}>
                      {Object.entries(EDGE_LABEL).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </Select>
                  </div>
                </fieldset>
                {merged.length < read.rows.length && <Toggle checked={merge} onChange={setMerge} label={`같은 규격은 한 줄로 합치기 (${read.rows.length}개 → ${merged.length}개)`} id="size-paste-merge" />}
                <ol className="divide-y divide-line rounded-xl border border-line" data-testid="size-paste-rows">
                  {rows.map((r, i) => (
                    <li key={`${r.no}-${i}`} className="flex items-start justify-between gap-3 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="text-[0.88rem] font-semibold">
                          <span className="num whitespace-nowrap">
                            {r.widthMm.toLocaleString()} × {r.heightMm.toLocaleString()}
                          </span>
                          {r.label && <span className="ml-2 font-normal text-ink-2">{r.label}</span>}
                        </p>
                        <p className="text-[0.76rem] text-ink-3">{name(r)}</p>
                        {r.memo && <p className="wrap-any text-[0.76rem] text-ink-2">메모: {r.memo}</p>}
                        {r.notes.map((n) => (
                          <p key={n} className="text-[0.76rem] font-semibold text-warn">
                            {n}
                          </p>
                        ))}
                      </div>
                      <span className="num shrink-0 text-[0.88rem] font-bold">{r.qty === null ? <Badge tone="warn">수량 필요</Badge> : `${r.qty.toLocaleString()}장`}</span>
                    </li>
                  ))}
                </ol>
                {noQty > 0 && <p className="text-[0.78rem] text-ink-3">수량이 없는 {noQty}개는 빈칸으로 들어갑니다. 넣은 뒤 채워주세요.</p>}
              </>
            )}
          </>
        )}
        <p className="text-[0.74rem] text-ink-3">정해진 규칙으로 읽습니다(AI 모델 아님). 비고와 구멍·따내기 글은 품목 메모로 옮길 뿐 견적 원가에는 들어가지 않습니다. 가공 수량과 도면은 넣은 뒤 품목에서 입력해주세요.</p>
      </div>
    </Modal>
  );
}

export function PasteButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="secondary" icon={<ClipboardPaste size={17} />} onClick={onClick} data-testid="size-paste-open">
      치수 목록 붙여넣기
    </Button>
  );
}
