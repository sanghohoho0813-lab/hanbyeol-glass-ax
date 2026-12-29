/**
 * 치수 목록 읽기 — 엑셀에서 복사한 표, 카카오톡·메일 본문의 치수 목록을 견적 품목으로 바꾼다 (정해진 규칙 · AI 모델 아님)
 *
 * 원칙
 * - 읽지 못한 줄은 버리지 않고 이유와 함께 돌려준다 (화면에서 반드시 보여 준다)
 * - 추측한 값은 notes에 남긴다 (예: 단위 없는 세 번째 숫자를 수량으로 읽음)
 * - 단위는 mm로만 읽는다. 1.2×0.9 처럼 m·cm로 보이는 값은 바꾸지 않고 "mm로 적어 달라"고 돌려준다
 * - 목록에 합계 줄이 있으면 읽은 수량 합과 비교할 수 있게 함께 돌려준다
 */

export type SizeKind = "TEMPERED" | "HEAT_STRENGTHENED" | "LAMINATED";
export type SizeEdge = "SEAMED" | "FLAT_POLISH" | "PENCIL_POLISH";
export type SizeInterlayer = "PVB_076" | "PVB_152" | "SGP_152";

export interface SizeMaterial {
  id: string;
  name: string;
  thicknessMm: number;
  base: string;
}
/** 목록에 적힌 사양 (없으면 undefined — 화면에서 고른 기본 사양을 쓴다) */
export interface SizeSpec {
  kind?: SizeKind;
  /** 접합이면 판 2장, 단판이면 1장 */
  materialIds?: string[];
  edge?: SizeEdge;
  interlayer?: SizeInterlayer;
}
export interface SizeRow extends SizeSpec {
  /** 붙여넣은 글의 줄 번호 (1부터) */
  no: number;
  raw: string;
  label: string;
  widthMm: number;
  heightMm: number;
  /** null = 수량이 적혀 있지 않음 (사람이 채워야 함) */
  qty: number | null;
  /** 추측했거나 확인이 필요한 점 */
  notes: string[];
}
export interface SkippedLine {
  no: number;
  raw: string;
  reason: string;
}
export interface SizeListResult {
  rows: SizeRow[];
  skipped: SkippedLine[];
  /** 목록에 적힌 합계 수량 (있을 때만) */
  declaredQty: number | null;
}

export const MAX_SIZE_TEXT = 20_000;
const MIN_MM = 100;
const MAX_MM = 10_000;

const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const MM = String.raw`(?:\s*(?:mm|㎜|밀리))?`;
const X = String.raw`[xX×✕✖*＊ⅹХх]`;
const QTY_UNIT = String.raw`(?:장|매|EA|ea|Ea|개소|개|조|짝|세트|SET|set|PCS|pcs|SH|sh)`;
const DIM = new RegExp(String.raw`(?<![\d,.])(${NUM})${MM}\s*${X}\s*(${NUM})${MM}`);
const DIM_W_FIRST = new RegExp(String.raw`(?:가로|폭|너비|W)\s*[:=]?\s*(${NUM})${MM}[\s,/${"xX×*"}]*(?:세로|높이|길이|H)\s*[:=]?\s*(${NUM})${MM}`, "i");
const DIM_H_FIRST = new RegExp(String.raw`(?:세로|높이|길이|H)\s*[:=]?\s*(${NUM})${MM}[\s,/${"xX×*"}]*(?:가로|폭|너비|W)\s*[:=]?\s*(${NUM})${MM}`, "i");
const TOTAL = /^\s*(?:총\s*)?(?:합\s*계|총\s*계|소\s*계|계|total|sum)(?![가-힣A-Za-z])/i;

const toNum = (s: string) => Number(s.replace(/,/g, ""));
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

/** 가로·세로로 쓸 수 있는 mm 값인지. 아니면 이유 */
function dimProblem(w: number, h: number): string | null {
  if (!Number.isFinite(w) || !Number.isFinite(h)) return "가로·세로 숫자를 읽지 못했습니다";
  if (w < MIN_MM || h < MIN_MM) return `치수가 ${MIN_MM}mm보다 작습니다 — m·cm로 적혀 있다면 mm로 바꿔 주세요`;
  if (!Number.isInteger(w) || !Number.isInteger(h)) return "치수에 소수점이 있습니다 — mm 단위 정수로 적어 주세요";
  if (w > MAX_MM || h > MAX_MM) return `치수가 ${MAX_MM.toLocaleString()}mm보다 큽니다`;
  return null;
}

const BASE_WORDS: [string, RegExp][] = [
  ["LOW_IRON", /저철분|백유리|화이트\s*유리/],
  ["LOW_E", /로이|low[-\s]?e/i],
  ["BRONZE", /브론즈|갈색/],
  ["GRAY", /그레이|회색/],
  ["CLEAR", /투명|맑은/],
];
/** 두께 뒤에 T·mm가 붙은 값, 또는 재질 코드(CL8) */
const THICK = /(?<![\d.,])(\d{1,2})\s*(?:T(?![A-Za-z])|t(?![A-Za-z])|티|mm|㎜|밀리)/g;
const PAIR = /(?<![\d.,])(\d{1,2})\s*(?:T|t|mm)?\s*\+\s*(\d{1,2})\s*(?:T|t|mm)?(?!\d)/;

/** 글에서 유리 사양을 찾는다. 등록된 재질과 두께가 맞을 때만 재질을 정한다 */
export function readSpec(text: string, materials: SizeMaterial[]): { spec: SizeSpec; notes: string[]; found: boolean } {
  const spec: SizeSpec = {};
  const notes: string[] = [];
  if (/접합|라미/.test(text)) spec.kind = "LAMINATED";
  else if (/배강도|반강화/.test(text)) spec.kind = "HEAT_STRENGTHENED";
  else if (/강화/.test(text)) spec.kind = "TEMPERED";
  if (/면취|심\s*가공/.test(text)) spec.edge = "SEAMED";
  else if (/둥근\s*연마|환\s*연마/.test(text)) spec.edge = "PENCIL_POLISH";
  else if (/평\s*연마|광택\s*연마/.test(text)) spec.edge = "FLAT_POLISH";
  if (/sgp/i.test(text)) spec.interlayer = "SGP_152";
  else if (/pvb/i.test(text)) spec.interlayer = /1[.,]52/.test(text) ? "PVB_152" : "PVB_076";

  const codes = materials.filter((m) => new RegExp(String.raw`(?<![A-Za-z0-9])${m.id}(?![A-Za-z0-9])`, "i").test(text));
  const base = BASE_WORDS.find(([, re]) => re.test(text))?.[0];
  const pair = PAIR.exec(text);
  const thick = [...text.matchAll(THICK)].map((m) => Number(m[1])).filter((t) => t >= 2 && t <= 25);
  if (codes.length) spec.materialIds = codes.slice(0, 2).map((m) => m.id);
  else {
    const ts = pair ? [Number(pair[1]), Number(pair[2])] : thick.slice(0, 1);
    if (ts.length) {
      const ids = ts.map((t) => materials.find((m) => m.thicknessMm === t && m.base === (base ?? "CLEAR"))?.id);
      if (ids.every(Boolean)) {
        spec.materialIds = ids as string[];
        if (!base) notes.push(`${ts.join("+")}mm만 적혀 있어 투명으로 읽었습니다`);
      } else notes.push(`${base ? "" : "투명 "}${ts.join("+")}mm 유리는 등록된 재질에 없어 기본 유리로 넣습니다`);
      if (pair && !spec.kind) spec.kind = "LAMINATED";
    } else if (base) notes.push("두께가 적혀 있지 않아 기본 유리로 넣습니다");
  }
  // 판이 2장인데 접합이라고 적지 않은 경우만 접합으로 본다. 접합인데 한 장만 적혀 있으면 두 판이 같은 유리
  if (spec.kind === "LAMINATED" && spec.materialIds?.length === 1) spec.materialIds = [spec.materialIds[0], spec.materialIds[0]];
  if (spec.kind && spec.kind !== "LAMINATED" && spec.materialIds && spec.materialIds.length > 1) spec.materialIds = spec.materialIds.slice(0, 1);
  if (!spec.kind && spec.materialIds && spec.materialIds.length > 1) spec.kind = "LAMINATED";
  return { spec, notes, found: Object.keys(spec).length > 0 || notes.length > 0 };
}

/** 사양 단어·번호·기호를 걷어 내고 남은 말 = 품목 이름 */
function labelOf(text: string): string {
  return tidy(
    text
      .replace(/^\s*(?:[-•·*▶>]|\(?\d{1,3}[.)]|[①-⑳])\s*/, "")
      .replace(/\[[^\]]*(?:오전|오후)[^\]]*\]/g, "")
      .replace(PAIR, " ")
      .replace(THICK, " ")
      .replace(/접합|라미(?:네이트)?|배강도|반강화|강화|유리|투명|맑은|저철분|백유리|로이|low[-\s]?e|브론즈|그레이|평\s*연마|둥근\s*연마|환\s*연마|광택\s*연마|면취|pvb|sgp|0[.,]76|1[.,]52/gi, " ")
      .replace(/(?:규격|사이즈|치수|size)\s*[:=]?/gi, " ")
      .replace(/[()[\]{}:=|;,/]+/g, " ")
      .replace(/\s[-–—]+(?=\s|$)|^[-–—]+/g, " "),
  ).slice(0, 80);
}

type Col = "w" | "h" | "size" | "qty" | "label" | "spec" | "note" | "no";
const HEAD: [Col, RegExp][] = [
  ["w", /^(가로|폭|너비|w|width)$/],
  ["h", /^(세로|높이|길이|h|height)$/],
  ["size", /^(규격|사이즈|치수|size|가로[x×*]세로|w[x×*]h)$/],
  ["qty", /^(수량|매수|장수|개수|수량장|매|장|ea|qty|quantity)$/],
  ["label", /^(위치|품명|품목|품목명|이름|호수|부호|기호|창호번호|실명|구분|부위|설치위치|name)$/],
  ["spec", /^(재질|유리|사양|유리사양|두께|종류|유리종류|품종|가공|material|glass)$/],
  ["note", /^(비고|메모|특이사항|note|remark)$/],
  ["no", /^(no|번호|순번|연번|#)$/],
];
const headOf = (c: string): Col | null => {
  const k = c.replace(/\((?:mm|㎜|장|ea|매)\)/gi, "").replace(/[\s.]|mm|㎜/gi, "").toLowerCase();
  return HEAD.find(([, re]) => re.test(k))?.[0] ?? null;
};

/** 표의 한 줄을 칸으로 나눈다 (탭 → 엑셀, 그다음 | · ; · 쉼표 3칸 이상). 표가 아니면 null */
function cellsOf(line: string): string[] | null {
  if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
  if (/\|/.test(line)) return line.replace(/^\s*\||\|\s*$/g, "").split("|").map((c) => c.trim());
  if (/;/.test(line)) return line.split(";").map((c) => c.trim());
  if (!DIM.test(line)) {
    const byComma = line.split(",").map((c) => c.trim());
    if (byComma.length >= 3) return byComma;
  }
  return null;
}
const isNum = (c: string) => new RegExp(`^(?:${NUM})${MM}$`).test(c);
const numOf = (c: string) => toNum(c.replace(/\s*(?:mm|㎜|밀리)$/, ""));
const qtyCell = (c: string): number | null => {
  const m = new RegExp(String.raw`^(${NUM})\s*${QTY_UNIT}?$`).exec(c.trim());
  const q = m ? toNum(m[1]) : NaN;
  return Number.isInteger(q) && q > 0 ? q : null;
};

export function parseSizeList(input: string, materials: SizeMaterial[]): SizeListResult {
  const rows: SizeRow[] = [];
  const skipped: SkippedLine[] = [];
  let declaredQty: number | null = null;
  let head: (Col | null)[] | null = null;
  /** "투명 8T 강화" 처럼 치수 없이 사양만 적힌 줄 — 다음 사양 줄이 나올 때까지 아래 줄에 적용 */
  let context: SizeSpec = {};

  const push = (no: number, raw: string, w: number, h: number, qty: number | null, specText: string, label: string, notes: string[]) => {
    const p = dimProblem(w, h);
    if (p) return void skipped.push({ no, raw, reason: p });
    const s = readSpec(specText, materials);
    // 줄에 적힌 사양이 우선. 종류만 바뀌고 유리가 없으면 위 사양의 유리를 쓰되 판 수를 맞춘다
    const spec: SizeSpec = { ...context, ...s.spec };
    if (spec.kind === "LAMINATED" && spec.materialIds?.length === 1) spec.materialIds = [spec.materialIds[0], spec.materialIds[0]];
    if (spec.kind && spec.kind !== "LAMINATED" && spec.materialIds && spec.materialIds.length > 1) spec.materialIds = spec.materialIds.slice(0, 1);
    if (qty === null) notes.push("수량이 적혀 있지 않습니다");
    rows.push({ no, raw, label, widthMm: w, heightMm: h, qty, ...spec, notes: [...notes, ...s.notes] });
  };

  const lines = input.slice(0, MAX_SIZE_TEXT).split(/\r\n|\r|\n/);
  lines.forEach((full, i) => {
    const no = i + 1;
    const raw = tidy(full);
    if (!raw) return;

    // 합계 줄: 품목이 아니라 확인용
    const totalText = raw.replace(/^[|;,\s]+/, "");
    if (TOTAL.test(totalText) && !DIM.test(raw)) {
      const ns = [...totalText.matchAll(new RegExp(`(?<![\\d,.])(?:${NUM})`, "g"))].map((m) => toNum(m[0])).filter((n) => Number.isInteger(n) && n > 0);
      if (ns.length === 1) declaredQty = (declaredQty ?? 0) + ns[0];
      else skipped.push({ no, raw, reason: "합계 줄로 보여 품목에 넣지 않았습니다" });
      return;
    }

    const cells = cellsOf(full);
    if (cells) {
      const cols = cells.map(headOf);
      if ((cols.includes("w") && cols.includes("h")) || (cols.includes("size") && cols.filter(Boolean).length >= 2)) {
        head = cols;
        return;
      }
      if (head) {
        const at = (c: Col) => {
          const k = head!.indexOf(c);
          return k >= 0 ? (cells[k] ?? "") : "";
        };
        const all = (c: Col) => head!.map((x, k) => (x === c ? (cells[k] ?? "") : "")).filter(Boolean).join(" ");
        const size = DIM.exec(at("size"));
        const w = size ? toNum(size[1]) : isNum(at("w")) ? numOf(at("w")) : NaN;
        const h = size ? toNum(size[2]) : isNum(at("h")) ? numOf(at("h")) : NaN;
        if (Number.isFinite(w) && Number.isFinite(h)) {
          const q = at("qty") ? qtyCell(at("qty")) : null;
          // 재질 칸에 숫자만 있으면(예: 두께 열의 "8") 두께로 읽는다
          const specText = head.map((x, k) => (x === "spec" ? (/^\d{1,2}$/.test(cells[k] ?? "") ? `${cells[k]}T` : (cells[k] ?? "")) : "")).join(" ");
          return push(no, raw, w, h, q, `${specText} ${all("note")}`, tidy(all("label")).slice(0, 80), at("qty") && q === null ? ["수량 칸을 숫자로 읽지 못했습니다"] : []);
        }
        const s = readSpec(raw, materials);
        if (s.found && !/\d{3,}/.test(raw)) return void (context = s.spec);
        return void skipped.push({ no, raw, reason: "가로·세로 칸을 읽지 못했습니다" });
      }
      // 제목 줄이 없는 표: 숫자 칸 순서로 가로·세로·수량
      const dimCell = cells.findIndex((c) => DIM.test(c));
      if (dimCell < 0) {
        const nums = cells.map((c, k) => ({ k, n: isNum(c) ? numOf(c) : NaN })).filter((x) => Number.isFinite(x.n));
        const seq = nums.length >= 3 && nums[0].n < MIN_MM && nums[1].n >= MIN_MM && nums[2].n >= MIN_MM ? 1 : 0;
        const [a, b] = nums.slice(seq);
        if (a && b) {
          const rest = cells.map((c, k) => ({ c, k })).filter((x) => x.k > b.k);
          const qc = rest.find((x) => qtyCell(x.c) !== null);
          const text = cells.filter((_, k) => k !== a.k && k !== b.k && k !== qc?.k && !(seq && k === nums[0].k)).join(" ");
          return push(no, raw, a.n, b.n, qc ? qtyCell(qc.c) : null, text, labelOf(text), []);
        }
      }
    }

    // 글로 적힌 줄
    const hf = DIM_H_FIRST.exec(raw);
    const wf = hf ? null : DIM_W_FIRST.exec(raw);
    const m = hf ?? wf ?? DIM.exec(raw);
    if (m) {
      const w = toNum(hf ? m[2] : m[1]);
      const h = toNum(hf ? m[1] : m[2]);
      let before = raw.slice(0, m.index);
      let after = raw.slice(m.index + m[0].length);
      const notes: string[] = [];
      let qty: number | null = null;
      // 1200×900×8T(두께) · 1200×900×3장 · 1200×900×3
      const third = new RegExp(String.raw`^\s*${X}\s*(${NUM})\s*(T(?![A-Za-z])|t(?![A-Za-z])|티|mm|㎜)?`).exec(after);
      if (third && !third[2]) {
        const unit = new RegExp(String.raw`^\s*${X}\s*(?:${NUM})\s*${QTY_UNIT}`).exec(after);
        qty = toNum(third[1]);
        after = after.slice((unit ?? third)[0].length);
        if (!unit) notes.push(`세 번째 숫자 ${qty}을(를) 수량으로 읽었습니다 — 두께라면 고쳐 주세요`);
      }
      const withUnit = new RegExp(String.raw`(?<![\d,.])(${NUM})\s*${QTY_UNIT}(?![A-Za-z가-힣])`);
      if (qty === null) {
        const qa = withUnit.exec(after);
        const qb = qa ? null : withUnit.exec(before);
        if (qa) {
          qty = toNum(qa[1]);
          after = after.replace(qa[0], " ");
        } else if (qb) {
          qty = toNum(qb[1]);
          before = before.replace(qb[0], " ");
        } else {
          // 단위 없이 끝에 적힌 숫자: "1200×900 - 3" · "1200×900 = 3" · "1200×900 3"
          const bare = new RegExp(String.raw`(?:^|[\s\-–—=:,/(@])(${NUM})\s*\)?\s*$`).exec(after.replace(/\s*$/, ""));
          if (bare) {
            qty = toNum(bare[1]);
            after = after.slice(0, bare.index);
          }
        }
      }
      if (qty !== null && (!Number.isInteger(qty) || qty <= 0)) {
        qty = null;
        notes.push("수량을 숫자로 읽지 못했습니다");
      }
      const text = `${before} ${third?.[2] ? after.replace(X, " ") : after}`;
      return push(no, raw, w, h, qty, text, labelOf(`${before} ${after.replace(new RegExp(String.raw`^\s*${X}`), " ")}`), notes);
    }

    // 치수 없이 사양만: 아래 줄에 적용
    const s = readSpec(raw, materials);
    if (s.spec.kind || s.spec.materialIds || s.spec.edge) {
      context = s.spec;
      for (const n of s.notes) skipped.push({ no, raw, reason: n });
      return;
    }
    skipped.push({ no, raw, reason: "가로×세로를 찾지 못했습니다" });
  });

  return { rows, skipped, declaredQty };
}

/** 줄에 적힌 사양 + 화면에서 고른 기본 사양 = 품목에 넣을 사양 (화면 표시와 실제 입력이 같은 함수를 쓴다) */
export function resolveSpec(r: SizeSpec, base: { kind: SizeKind; materialId: string; edge: SizeEdge }): { kind: SizeKind; materialIds: string[]; edge: SizeEdge; interlayer: SizeInterlayer } {
  const kind = r.kind ?? base.kind;
  const ids = r.materialIds?.length ? r.materialIds : [base.materialId];
  return { kind, materialIds: kind === "LAMINATED" ? [ids[0], ids[1] ?? ids[0]] : [ids[0]], edge: r.edge ?? base.edge, interlayer: r.interlayer ?? "PVB_076" };
}

/** 사양·치수가 똑같은 줄을 한 줄로 (이름은 이어 붙이고 수량은 더한다). 수량이 비어 있는 줄은 합치지 않는다 */
export function mergeSame(rows: SizeRow[]): SizeRow[] {
  const out: SizeRow[] = [];
  const at = new Map<string, SizeRow>();
  for (const r of rows) {
    const k = r.qty === null ? `#${r.no}` : JSON.stringify([r.widthMm, r.heightMm, r.kind ?? "", r.materialIds ?? "", r.edge ?? "", r.interlayer ?? ""]);
    const hit = at.get(k);
    if (!hit) {
      const c = { ...r, notes: [...r.notes] };
      at.set(k, c);
      out.push(c);
      continue;
    }
    hit.qty = (hit.qty ?? 0) + (r.qty ?? 0);
    if (r.label && !hit.label.split(", ").includes(r.label)) hit.label = [hit.label, r.label].filter(Boolean).join(", ").slice(0, 80);
    for (const n of r.notes) if (!hit.notes.includes(n)) hit.notes.push(n);
  }
  return out;
}

export const sumQty = (rows: SizeRow[]) => rows.reduce((t, r) => t + (r.qty ?? 0), 0);
export const sumArea = (rows: SizeRow[]) => rows.reduce((t, r) => t + ((r.widthMm * r.heightMm) / 1e6) * (r.qty ?? 0), 0);
