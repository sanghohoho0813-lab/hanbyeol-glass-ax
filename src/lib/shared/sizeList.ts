/**
 * 치수 목록 읽기 — 엑셀에서 복사한 표, 카카오톡·메일 본문의 치수 목록을 견적 품목으로 바꾼다 (정해진 규칙 · AI 모델 아님)
 *
 * 원칙
 * - 읽지 못한 줄은 버리지 않고 이유와 함께 돌려준다 (화면에서 반드시 보여 준다)
 * - 추측한 값은 notes에 남긴다 (예: 단위 없는 세 번째 숫자를 수량으로 읽음)
 * - 수량 후보가 둘 이상이면 고르지 않고 비워 둔다. 구멍·모따기 개수는 수량이 아니다 → 품목 메모로 옮긴다
 * - 취급하지 않는 구성(복층유리)은 다른 품목으로 바꿔 넣지 않는다
 * - 단위는 mm로만 읽는다. 1.2×0.9 처럼 m·cm로 보이는 값은 바꾸지 않고 "mm로 적어 달라"고 돌려준다
 * - 목록에 합계 줄이 있으면 읽은 수량 합과 비교할 수 있게 함께 돌려준다
 */
import { josa } from "./josa";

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
  /** 품목 메모로 옮길 말 (비고 칸 · 구멍/따내기처럼 치수로 읽지 않는 가공) */
  memo: string;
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
  /** 사양 줄을 읽으면서 추측한 점 (아래 줄에 적용됨 — '읽지 못한 줄'과 구분) */
  guesses: SkippedLine[];
  /** 목록에 적힌 합계 수량 (있을 때만) */
  declaredQty: number | null;
}

export const MAX_SIZE_TEXT = 20_000;
const MIN_MM = 100;
const MAX_MM = 10_000;
/** 견적 품목 한 줄의 최대 수량 (서버 기준과 같음) */
const MAX_QTY = 20_000;

const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const MM = String.raw`(?:\s*(?:mm|㎜|밀리|미리))?`;
const X = String.raw`[xX×✕✖*＊ⅹХх]`;
/** 유리 장수에 쓰는 단위 / 구멍·부속에도 쓰는 단위 (장수 단위가 있으면 그쪽을 믿는다) */
const SHEET_UNIT = String.raw`(?:장|매|EA|ea|Ea|조|짝|세트|SET|set|PCS|pcs|SH|sh)`;
const WEAK_UNIT = String.raw`(?:개(?!소))`;
const QTY_UNIT = String.raw`(?:${SHEET_UNIT}|${WEAK_UNIT})`;
const DIM = new RegExp(String.raw`(?<![\d,.])(${NUM})${MM}\s*${X}\s*(${NUM})${MM}`);
const DIM_W_FIRST = new RegExp(String.raw`(?:가로|폭|너비|W)\s*[:=]?\s*(${NUM})${MM}[\s,/${"xX×*"}]*(?:세로|높이|길이|H)\s*[:=]?\s*(${NUM})${MM}`, "i");
const DIM_H_FIRST = new RegExp(String.raw`(?:세로|높이|길이|H)\s*[:=]?\s*(${NUM})${MM}[\s,/${"xX×*"}]*(?:가로|폭|너비|W)\s*[:=]?\s*(${NUM})${MM}`, "i");
/** 1200W × 900H · 1200(가로)×900(세로) */
const SIDE = String.raw`\s*\(?\s*(W|H|가로|세로|폭|너비|높이|길이)\s*\)?`;
const DIM_SUFFIX = new RegExp(String.raw`(?<![\d,.])(${NUM})${MM}${SIDE}\s*${X}\s*(${NUM})${MM}${SIDE}(?![A-Za-z가-힣])`, "i");
/** 구멍·따내기 개수 — 유리 수량이 아니다 */
const DIA = String.raw`(?:[Øø∅Φφ]|파이|D)\s*\d+(?:\.\d+)?\s*(?:mm|파이)?`;
const PROC_WORD = String.raw`(?:구멍|타공|홀|노치|따내기|모따기|모서리\s*(?:가공|따기)|코너\s*(?:컷|가공|따기)?|경첩|힌지|피스|컷\s*아웃|손잡이)`;
const COUNT = String.raw`\d+\s*(?:개소|개|군데|곳|EA|ea|홀|구)`;
const PROC = new RegExp(
  [
    String.raw`${PROC_WORD}\s*(?:가공)?\s*[:=(]?\s*(?:${DIA}\s*[,x×*/-]?\s*)?(?:각\s*)?(?:${COUNT}|\d{1,2}(?![\d.,]|\s*(?:${SHEET_UNIT}|${X})))(?:\s*${DIA})?\s*\)?`,
    String.raw`${PROC_WORD}\s*(?:가공)?\s*[:=(]?\s*${DIA}\s*\)?`,
    String.raw`${DIA}\s*[x×*]?\s*(?:구멍|타공|홀)?\s*(?:${COUNT})?`,
    String.raw`\d+\s*(?:구멍|타공|홀)(?![가-힣]|\s*[:=(]?\s*\d)`,
    String.raw`\d+\s*(?:개소|군데|곳)\s*${PROC_WORD}?`,
  ].join("|"),
  "g",
);
/** 수량이 아닌 숫자: 전화번호 · 날짜 · 단가 */
const NOT_QTY = new RegExp(String.raw`\d{2,4}-\d{3,4}-\d{4}|(?<![\d/])\d{1,4}[/.-]\d{1,2}(?:[/.-]\d{1,4})?(?![\d/])(?=\s|$|\))|\d{1,2}\s*월\s*\d{1,2}\s*일?|[@＠]\s*(?:${NUM})\s*원?|(?:${NUM})\s*(?:원|만원)`, "g");
const CANCELLED = /취소|삭제|제외|빼\s*(?:주|고|기)|안\s*함/;
const CHANGED = /→|->|⇒|=>|아니고|아니라|수정|변경|정정/;
const TOTAL = /^\s*(?:총\s*)?(?:합\s*계|총\s*계|소\s*계|계|total|sum)(?![가-힣A-Za-z])/i;

const GRAND = /^\s*(?:총\s*)?(?:합\s*계|총\s*계|계|total|sum)/i;
/** 위 줄에 적용하라는 말 (이 파서는 사양을 아래 줄에만 적용한다) */
const UPWARD = /^(?:위|상기|이상|윗)|전부|모두|전체|일괄/;
/** 판 사이 공기층 = 복층유리. 6+12A+6 · 5+12+5 · 복층 · 페어 */
const IGU = /복층|페어\s*(?:유리|글라스)?|pair\s*glass|igu|\d\s*(?:T|mm)?\s*\+\s*\d{1,2}\s*A(?:r|ir)?\s*\+/i;
const TRIPLE = /(?<![\d.,])\d{1,2}\s*(?:T|t|mm)?\s*\+\s*\d{1,2}\s*(?:T|t|mm)?\s*\+\s*\d{1,2}(?![\d.])/;
/** 6+0.76+6 : 가운데는 중간막 두께 */
const LAM = /(?<![\d.,])(\d{1,2})\s*(?:T|t|mm)?\s*\+\s*(\d[.,]\d{1,2})\s*(?:mm|T|t)?\s*(?:pvb|sgp|필름)?\s*\+\s*(\d{1,2})\s*(?:T|t|mm)?(?![\d.])/i;

/** 치수 앞말과 뒷말 사이 표시 (공백 정리에 지워지지 않는 글자) */
const CUT = "\u0001";
/** 전각 숫자·기호를 반각으로, ① 같은 번호는 '1)' 로 */
const plain = (s: string) => s.replace(/[①-⑳]/g, (c) => ` ${c.charCodeAt(0) - 0x245f}) `).replace(/㎜/g, "mm").normalize("NFKC");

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
const PAIR = /(?<![\d.,])(\d{1,2})\s*(?:T|t|mm)?\s*\+\s*(\d{1,2})\s*(?:T|t|mm)?(?!\d|[.,]\d)/;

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
  const lam = LAM.exec(text);
  if (lam) {
    spec.kind = "LAMINATED";
    const film = lam[2].replace(",", ".");
    if (/sgp/i.test(text)) spec.interlayer = "SGP_152";
    else if (film === "0.76") spec.interlayer = "PVB_076";
    else if (film === "1.52") spec.interlayer = "PVB_152";
    else notes.push(`중간막 ${film}mm는 등록된 값이 없습니다 — 중간막을 확인해 주세요`);
  }
  const pair = lam ? ([lam[0], lam[1], lam[3]] as string[]) : PAIR.exec(text);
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
  if (/접합|라미/.test(text) && !spec.materialIds && /\d[.,]\d+\s*(?:T|t|mm)/.test(text) && !lam) notes.push("유리 구성(예: 4+4)이 적혀 있지 않아 기본 유리로 넣습니다");
  return { spec, notes, found: Object.keys(spec).length > 0 || notes.length > 0 };
}

/** 취급하지 않거나 이 목록으로 넣을 수 없는 구성 */
function blockedSpec(text: string): string | null {
  if (IGU.test(text)) return "복층유리는 취급 품목이 아니어서 넣지 않았습니다 (강화·배강도·접합 단품만)";
  if (TRIPLE.test(text)) return "판 3장 구성은 목록으로 넣을 수 없습니다 — 3장 접합이면 품목에서 직접 입력하고, 복층유리면 취급 품목이 아닙니다";
  return null;
}

/** 사양 단어·번호·기호를 걷어 내고 남은 말 = 품목 이름 */
function labelOf(text: string): string {
  return tidy(
    text
      .replace(/^\s*(?:[-•·*▶>]|\(?\d{1,3}[.)]|[①-⑳])\s*/, "")
      .replace(/\[[^\]]*(?:오전|오후)[^\]]*\]/g, "")
      .replace(LAM, " ")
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
/** 제목에 적힌 단위 → mm 배수 (적혀 있을 때만 바꾼다) */
const scaleOf = (c: string) => (/\(\s*(?:cm|센티(?:미터)?)\s*\)/i.test(c) ? 10 : /\(\s*(?:m|미터)\s*\)/i.test(c) ? 1000 : 1);
const headOf = (c: string): Col | null => {
  const k = c.replace(/\((?:mm|㎜|cm|m|센티|센티미터|미터|장|ea|매)\)/gi, "").replace(/[\s.]|mm|㎜/gi, "").toLowerCase();
  return HEAD.find(([, re]) => re.test(k))?.[0] ?? null;
};

/** 표의 한 줄을 칸으로 나눈다 (탭 → 엑셀, 그다음 | · ; · 쉼표 3칸 이상). 표가 아니면 null */
function cellsOf(line: string): string[] | null {
  if (line.includes("\t")) return line.split("\t").map((c) => c.trim());
  if (/\|/.test(line)) return line.replace(/^\s*\||\|\s*$/g, "").split("|").map((c) => c.trim());
  if (/;/.test(line)) return line.split(";").map((c) => c.trim());
  if (!DIM.test(line) && !DIM_SUFFIX.test(line)) {
    // 1,200 처럼 자릿수 쉼표는 칸 나눔이 아니다 (글머리나 띄어쓰기 뒤에서 시작할 때)
    const byComma = line.replace(/(?<![\d,])\d{1,3}(?:,\d{3})+(?!\d)/g, (x) => x.replace(/,/g, "")).split(",").map((c) => c.trim());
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

/** 글에서 수량 찾기. 후보가 둘 이상이면 고르지 않는다 */
function readQty(text: string): { qty: number | null; rest: string; notes: string[] } {
  const uniq = (xs: string[]) => [...new Set(xs.map(toNum))];
  const find = (re: string) => [...text.matchAll(new RegExp(re, "gi"))];
  const labelled = find(String.raw`(?:수량|매수|장수)\s*[:=]?\s*(${NUM})\s*(?:${QTY_UNIT})?`);
  const strong = find(String.raw`(?<![\d,.])(${NUM})\s*${SHEET_UNIT}(?![A-Za-z가-힣])`);
  const weak = find(String.raw`(?<![\d,.])(${NUM})\s*${WEAK_UNIT}(?![A-Za-z가-힣])`);
  const drop = (ms: RegExpMatchArray[]) => ms.reduce((t, m) => t.replace(m[0], " "), text);
  const said = (ms: RegExpMatchArray[]) => [...new Set(ms.map((m) => tidy(m[0])))].join(", ");
  for (const [ms, other] of [[labelled, []], [strong, weak], [weak, []]] as [RegExpMatchArray[], RegExpMatchArray[]][]) {
    if (!ms.length) continue;
    if (uniq(ms.map((m) => m[1])).length > 1) return { qty: null, rest: drop(ms), notes: [`수량으로 보이는 숫자가 둘 이상입니다 (${said(ms)}) — 직접 적어 주세요`] };
    return { qty: toNum(ms[0][1]), rest: drop([...ms, ...other]), notes: other.length ? [`‘${said(other)}’는 수량으로 보지 않았습니다`] : [] };
  }
  return { qty: null, rest: text, notes: [] };
}

export function parseSizeList(input: string, materials: SizeMaterial[]): SizeListResult {
  const rows: SizeRow[] = [];
  const skipped: SkippedLine[] = [];
  const guesses: SkippedLine[] = [];
  const grand: number[] = [];
  let sub = 0;
  let head: (Col | null)[] | null = null;
  /** 제목 줄에 적힌 단위 (열마다) */
  let scale: number[] = [];
  /** 제목 줄을 읽은 뒤 품목 줄이 아직 없음 (두 줄짜리 제목) */
  let freshHead = false;
  /** 표에서 위 칸과 합쳐진(빈) 사양 칸이 이어받을 값 */
  let lastSpecCell = "";
  /** "투명 8T 강화" 처럼 치수 없이 사양만 적힌 줄 — 다음 사양 줄이 나올 때까지 아래 줄에 적용 */
  let context: SizeSpec = {};
  /** 사양 줄이 취급하지 않는 구성이면 그 아래 줄도 넣지 않는다 */
  let contextBlock: string | null = null;
  /** 마지막 사양 줄 — 아래에 치수가 하나도 없으면 알린다 */
  let pending: { no: number; raw: string } | null = null;

  const push = (no: number, raw: string, w: number, h: number, qty: number | null, specText: string, label: string, notes: string[], memo = "") => {
    const p = dimProblem(w, h);
    if (p) return void skipped.push({ no, raw, reason: p });
    const blocked = blockedSpec(specText);
    const s = readSpec(specText, materials);
    if (blocked) return void skipped.push({ no, raw, reason: blocked });
    if (contextBlock && !(s.spec.materialIds || s.spec.kind)) return void skipped.push({ no, raw, reason: contextBlock });
    // 줄에 적힌 사양이 우선. 종류만 바뀌고 유리가 없으면 위 사양의 유리를 쓰되 판 수를 맞춘다
    const spec: SizeSpec = { ...context, ...s.spec };
    if (spec.kind === "LAMINATED" && spec.materialIds?.length === 1) spec.materialIds = [spec.materialIds[0], spec.materialIds[0]];
    if (spec.kind && spec.kind !== "LAMINATED" && spec.materialIds && spec.materialIds.length > 1) spec.materialIds = spec.materialIds.slice(0, 1);
    if (qty !== null && (!Number.isInteger(qty) || qty <= 0)) {
      qty = null;
      notes.push("수량을 숫자로 읽지 못했습니다");
    } else if (qty !== null && qty > MAX_QTY) {
      notes.push(`수량 ${josa(qty.toLocaleString(), "은")} 한 품목 최대 ${MAX_QTY.toLocaleString()}장보다 많아 비워 두었습니다`);
      qty = null;
    } else if (qty === null) notes.push("수량이 적혀 있지 않습니다");
    if (CHANGED.test(raw)) notes.push("바꾼 내용이 적힌 줄입니다 — 치수와 수량을 확인해 주세요");
    pending = null;
    rows.push({ no, raw, label, widthMm: w, heightMm: h, qty, ...spec, memo: tidy(memo).slice(0, 200), notes: [...new Set([...notes, ...s.notes])] });
  };

  /** 치수 하나가 들어 있는 글 조각 */
  const readText = (no: number, raw: string, part: string, extraSpec = "") => {
    const sf = DIM_SUFFIX.exec(part);
    const hf = sf ? null : DIM_H_FIRST.exec(part);
    const wf = sf || hf ? null : DIM_W_FIRST.exec(part);
    const m = sf ?? hf ?? wf ?? DIM.exec(part)!;
    const flip = hf ? true : sf ? /H|세로|높이|길이/i.test(sf[2]) : false;
    const [n1, n2] = sf ? [toNum(sf[1]), toNum(sf[3])] : [toNum(m[1]), toNum(m[2])];
    const [w, h] = flip ? [n2, n1] : [n1, n2];
    const before = part.slice(0, m.index);
    let after = part.slice(m.index + m[0].length);
    const notes: string[] = [];
    let thickness = "";
    let thirdNo: number | null = null;
    // 1200×900×8T(두께) · 1200×900×3장 · 1200×900×3
    const third = new RegExp(String.raw`^\s*${X}\s*(${NUM})\s*(T(?![A-Za-z])|t(?![A-Za-z])|티|mm|㎜)?(\s*${QTY_UNIT})?`).exec(after);
    if (third) {
      if (third[2]) thickness = `${third[1]}T`;
      else if (!third[3]) thirdNo = toNum(third[1]);
      after = `${third[3] ? ` ${third[1]}${third[3].trim()}` : " "}${after.slice(third[0].length)}`;
    }
    // 1200×900/5 : 치수 바로 뒤 '/숫자'
    const slash = thirdNo === null ? new RegExp(String.raw`^\s*[/(]\s*(${NUM})\s*(?:${QTY_UNIT})?\s*\)?(?=\s|,|$)`).exec(after) : null;
    let text = `${before}${CUT}${slash ? after.slice(slash[0].length) : after}`;
    // 구멍·따내기 개수는 메모로
    const memo = [...text.matchAll(PROC)].map((x) => tidy(x[0].replace(/^\(|\)$/g, ""))).filter(Boolean);
    text = text.replace(PROC, " ").replace(NOT_QTY, " ");
    const q = readQty(text);
    let qty = q.qty;
    notes.push(...q.notes);
    text = q.rest;
    if (slash && qty === null && !q.notes.length) qty = toNum(slash[1]);
    if (thirdNo !== null) {
      if (qty !== null || q.notes.length) {
        // 수량이 따로 적혀 있으면 세 번째 숫자는 두께
        if (Number.isInteger(thirdNo) && thirdNo >= 2 && thirdNo <= 25) {
          thickness = `${thirdNo}T`;
          notes.push(`세 번째 숫자 ${josa(thirdNo, "을")} 두께로 읽었습니다`);
        } else notes.push(`세 번째 숫자 ${josa(thirdNo, "이")} 무엇인지 알 수 없습니다`);
      } else {
        qty = thirdNo;
        notes.push(`세 번째 숫자 ${josa(qty, "을")} 수량으로 읽었습니다 — 두께라면 고쳐 주세요`);
      }
    }
    const [b, a0] = text.split(CUT);
    let a = a0 ?? "";
    if (qty === null && !q.notes.length) {
      // 단위 없이 끝에 적힌 숫자: "1200×900 - 3" · "1200×900 = 3" · "1200×900 3"
      const bare = new RegExp(String.raw`(?:^|[\s\-–—=:,(])(${NUM})\s*\)?\s*$`).exec(a.replace(/\s*$/, ""));
      if (bare) {
        qty = toNum(bare[1]);
        if (!/^[\s]*[-–—=:]?\s*$/.test(a.slice(0, bare.index))) notes.push(`단위 없는 숫자 ${josa(qty, "을")} 수량으로 읽었습니다 — 확인해 주세요`);
        a = a.slice(0, bare.index);
      }
    }
    push(no, raw, w, h, qty, `${extraSpec} ${b} ${thickness} ${a}`, labelOf(`${b} ${a}`), notes, memo.join(", "));
  };

  const lines = input.slice(0, MAX_SIZE_TEXT).split(/\r\n|\r|\n/);
  lines.forEach((src, i) => {
    const no = i + 1;
    const raw = tidy(src);
    if (!raw) return;
    const full = plain(src);
    const line = tidy(full);
    const hasDim = (t: string) => DIM.test(t) || DIM_SUFFIX.test(t) || DIM_W_FIRST.test(t) || DIM_H_FIRST.test(t);

    // 합계 줄: 품목이 아니라 확인용
    const totalText = line.replace(/^[|;,\s]+/, "");
    if (TOTAL.test(totalText) && !hasDim(line)) {
      const ns = [...totalText.matchAll(new RegExp(`(?<![\\d,.])(?:${NUM})`, "g"))].map((m) => toNum(m[0])).filter((n) => Number.isInteger(n) && n > 0);
      if (ns.length !== 1) skipped.push({ no, raw, reason: "합계 줄로 보여 품목에 넣지 않았습니다" });
      else if (GRAND.test(totalText)) grand.push(ns[0]);
      else sub += ns[0];
      return;
    }
    if (CANCELLED.test(line) && /\d/.test(line)) return void skipped.push({ no, raw, reason: "취소·제외라고 적혀 있어 넣지 않았습니다" });

    const cells = cellsOf(full);
    if (cells) {
      const cols = cells.map(headOf);
      if ((cols.includes("w") && cols.includes("h")) || (cols.includes("size") && cols.filter(Boolean).length >= 2)) {
        const sc = cells.map(scaleOf);
        if (head && freshHead) {
          // 두 줄짜리 제목(규격 아래 가로·세로): 아랫줄이 비어 있는 열은 윗줄 제목을 쓴다
          const up = head;
          head = cols.map((c, k) => c ?? (up[k] === "size" ? null : (up[k] ?? null)));
        } else head = cols;
        scale = sc;
        freshHead = true;
        lastSpecCell = "";
        return;
      }
      if (head) {
        const at = (c: Col) => {
          const k = head!.indexOf(c);
          return k >= 0 ? (cells[k] ?? "") : "";
        };
        const all = (c: Col) => head!.map((x, k) => (x === c ? (cells[k] ?? "") : "")).filter(Boolean).join(" ");
        const by = (c: Col) => scale[head!.indexOf(c)] ?? 1;
        const size = DIM.exec(at("size"));
        const mult = size ? by("size") : Math.max(by("w"), by("h"));
        const w = (size ? toNum(size[1]) : isNum(at("w")) ? numOf(at("w")) : NaN) * (size ? by("size") : by("w"));
        const h = (size ? toNum(size[2]) : isNum(at("h")) ? numOf(at("h")) : NaN) * (size ? by("size") : by("h"));
        if (Number.isFinite(w) && Number.isFinite(h)) {
          freshHead = false;
          const notes: string[] = [];
          if (mult > 1) notes.push(`제목에 적힌 ${mult === 10 ? "cm" : "m"}를 mm로 바꿨습니다`);
          const q = at("qty") ? qtyCell(at("qty")) : null;
          if (at("qty") && q === null) notes.push("수량 칸을 숫자로 읽지 못했습니다");
          // 재질 칸에 숫자만 있으면(예: 두께 열의 "8") 두께로 읽는다
          let specText = head.map((x, k) => (x === "spec" ? (/^\d{1,2}$/.test(cells[k] ?? "") ? `${cells[k]}T` : (cells[k] ?? "")) : "")).join(" ").trim();
          if (specText) lastSpecCell = specText;
          else if (lastSpecCell) {
            // 엑셀에서 합친 칸은 첫 줄에만 값이 있다
            specText = lastSpecCell;
            notes.push("사양 칸이 비어 있어 윗줄 사양을 이어받았습니다");
          }
          return push(no, raw, Math.round(w * 100) / 100, Math.round(h * 100) / 100, q, `${specText} ${all("note").replace(PROC, " ")}`, tidy(all("label")).slice(0, 80), notes, all("note"));
        }
        const s = readSpec(line, materials);
        if (s.found && !/\d{3,}/.test(line)) {
          contextBlock = blockedSpec(line);
          pending = { no, raw };
          return void (context = contextBlock ? {} : s.spec);
        }
        return void skipped.push({ no, raw, reason: "가로·세로 칸을 읽지 못했습니다" });
      }
      // 제목 줄이 없는 표: 숫자 칸 순서로 가로·세로·수량 — 열이 헷갈리면 읽지 않고 제목 줄을 부탁한다
      if (!cells.some(hasDim)) {
        const nums = cells.map((c, k) => ({ k, n: isNum(c) ? numOf(c) : NaN })).filter((x) => Number.isFinite(x.n));
        const units = cells.map((c, k) => ({ k, q: !isNum(c) && new RegExp(String.raw`${QTY_UNIT}$`).test(c) ? qtyCell(c) : null })).filter((x) => x.q !== null);
        // 맨 앞 칸의 작은 숫자는 순번
        const seq = nums.length >= 3 && nums[0].k === 0 && nums[0].n < MIN_MM ? 1 : 0;
        const [a, b, c, ...more] = nums.slice(seq);
        if (a && b) {
          const plainQty = c && !units.length ? c : null;
          const clear = a.n >= MIN_MM && b.n >= MIN_MM && units.length <= 1 && !more.length && (!c || (!units.length && c.n < MIN_MM && c.k > b.k));
          if (!clear && (nums.length >= 3 || units.length > 1)) return void skipped.push({ no, raw, reason: "어느 칸이 가로·세로·수량인지 알 수 없습니다 — 표의 제목 줄(가로·세로·수량)을 함께 복사해 주세요" });
          const used = new Set([a.k, b.k, plainQty?.k, units[0]?.k, seq ? nums[0].k : undefined]);
          const text = cells.filter((_, k) => !used.has(k)).join(" ");
          const memo = [...text.matchAll(PROC)].map((x) => tidy(x[0])).filter(Boolean).join(", ");
          const clean = text.replace(PROC, " ");
          return push(no, raw, a.n, b.n, units[0]?.q ?? plainQty?.n ?? null, clean, labelOf(clean), [], memo);
        }
      }
    }

    // 글로 적힌 줄
    if (hasDim(line)) {
      const dims = [...line.matchAll(new RegExp(DIM.source, "g"))];
      if (dims.length <= 1) return readText(no, raw, line);
      // 한 줄에 치수가 여러 개: 나눌 수 있을 때만 나눈다
      const one = (parts: string[]) => {
        const ps = parts.map((p) => p.trim()).filter(Boolean);
        return ps.length === dims.length && ps.every((p) => [...p.matchAll(new RegExp(DIM.source, "g"))].length === 1) ? ps : null;
      };
      const starts = dims.map((m) => m.index);
      const chained = dims.slice(1).some((m, k) => new RegExp(String.raw`^\s*${X}\s*$`).test(line.slice(starts[k] + dims[k][0].length, m.index)));
      const parts = chained
        ? null
        : (one(line.split(/,(?!\d{3}(?!\d))|[;·]|\s+(?:및|그리고)\s+/)) ?? one(line.split(/\s*\/\s+|\s+\/\s*/)) ?? one(line.split(/\s{2,}/)) ?? (starts[0] === 0 ? one(starts.map((st, k) => line.slice(st, starts[k + 1]).replace(/[,;/\s]+$/, ""))) : null));
      if (!parts) return void skipped.push({ no, raw, reason: `한 줄에 치수가 ${dims.length}개 있습니다 — 한 줄에 하나씩 적어 주세요` });
      const lead = parts[0].slice(0, DIM.exec(parts[0])!.index);
      const shared = readSpec(lead, materials).found ? lead : "";
      parts.forEach((p, k) => readText(no, raw, p, k > 0 && shared && !readSpec(p, materials).found ? shared : ""));
      return;
    }
    // 띄어쓰기로만 적힌 숫자: "거실 1200 900 3"
    const sp = new RegExp(String.raw`^(.*?)(?<![\d,.])(\d{3,4})\s+(\d{3,4})\s+(\d{1,2})\s*(?:${QTY_UNIT})?$`).exec(line);
    if (sp && !/\d/.test(sp[1].replace(/^\s*\d{1,2}[.)]/, "").replace(THICK, ""))) return push(no, raw, toNum(sp[2]), toNum(sp[3]), toNum(sp[4]), sp[1], labelOf(sp[1]), [`띄어 쓴 숫자를 가로 ${sp[2]} · 세로 ${sp[3]} · 수량 ${josa(sp[4], "으로")} 읽었습니다`]);

    // 치수 없이 사양만: 아래 줄에 적용
    const s = readSpec(line, materials);
    const blocked = blockedSpec(line);
    if (blocked || s.spec.kind || s.spec.materialIds || s.spec.edge) {
      if (rows.length && UPWARD.test(line)) return void skipped.push({ no, raw, reason: "위 줄에 적용하라는 말로 보입니다 — 적용하지 않았습니다. 이 줄을 목록 맨 위로 옮기거나 아래 기본 사양을 바꿔 주세요" });
      contextBlock = blocked;
      context = blocked ? {} : s.spec;
      pending = { no, raw };
      for (const n of blocked ? [] : s.notes) guesses.push({ no, raw, reason: n });
      return;
    }
    skipped.push({ no, raw, reason: "가로×세로를 찾지 못했습니다" });
  });
  const last = pending as { no: number; raw: string } | null;
  if (last && rows.length) skipped.push({ ...last, reason: "이 사양 아래에 치수가 없어 어느 품목에도 적용되지 않았습니다" });

  // 소계와 합계가 함께 있으면 합계만 쓴다 (둘을 더하지 않는다). 합계가 여러 줄이면 마지막이 앞의 합인지 본다
  const lastGrand = grand[grand.length - 1];
  const before = grand.slice(0, -1).reduce((t, n) => t + n, 0);
  const declaredQty = grand.length ? (grand.length > 1 && lastGrand !== before ? before + lastGrand : lastGrand) : sub || null;
  return { rows, skipped, guesses, declaredQty };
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
  for (const [i, r] of rows.entries()) {
    const k = r.qty === null ? `#${i}` : JSON.stringify([r.widthMm, r.heightMm, r.kind ?? "", r.materialIds ?? "", r.edge ?? "", r.interlayer ?? "", r.memo]);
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
