/**
 * 제조가능성 · 주문정보 사전 검증 (RULE)
 * - BLOCK: 안전·필수 제조조건 위반 또는 주문정보 오류 → 견적 승인 불가 (일반 승인으로 우회 불가, 사양 변경만 가능)
 * - WARN : 생산은 가능하나 검토가 필요한 조건 → 조건부 수주 / 담당자 확인
 * 모든 위반은 "어떤 규칙의 어떤 한계와 비교했는지" 근거를 함께 남긴다.
 * ⚠️ 한계값은 데모 설정값(가설). 실제 승인 제조조건으로 교체 전에는 "안전 보장" 표현을 쓰지 않는다.
 */
import { PROCESS_LABEL, type FactoryConfig, type SizeLimit } from "./config";
import type { LineSpec, Material, Violation } from "./types";
import { areaM2 } from "./types";

/** "두께의 2배 이상" — 계산식 대신 말로 */
const times = (f: number) => (f === 1 ? "유리 두께 이상" : `유리 두께의 ${f}배`);

export function checkLine(line: LineSpec, cfg: FactoryConfig, materials: Map<string, Material>): Violation[] {
  const v: Violation[] = [];
  const add = (code: string, severity: "BLOCK" | "WARN", message: string, rule: string, value?: number | string, limit?: number | string) =>
    v.push({ code, severity, lineKey: line.key, message, rule, value, limit });

  // ── 주문정보 오류 ──
  if (!Number.isInteger(line.widthMm) || !Number.isInteger(line.heightMm) || line.widthMm <= 0 || line.heightMm <= 0)
    add("INPUT_SIZE", "BLOCK", "가로·세로는 1mm 이상의 정수여야 합니다", "주문정보 검증", `${line.widthMm}×${line.heightMm}`);
  if (!Number.isInteger(line.qty) || line.qty <= 0) add("INPUT_QTY", "BLOCK", "수량은 1 이상의 정수여야 합니다", "주문정보 검증", line.qty);
  if (line.qty > 5000) add("INPUT_QTY_LARGE", "WARN", "수량이 매우 큽니다 — 분할 생산·분할 출하 검토", "대량 주문 확인", line.qty, 5000);
  if (!line.plies.length) add("INPUT_PLY", "BLOCK", "유리 구성(판)이 없습니다", "주문정보 검증");
  if (line.kind === "LAMINATED") {
    if (line.plies.length < 2) add("LAM_PLIES", "BLOCK", "접합유리는 2장 이상의 판이 필요합니다", "접합 구성", line.plies.length, 2);
    if (line.plies.length > cfg.laminating.maxLayers) add("LAM_LAYERS", "BLOCK", `접합 판 수가 설비 한계(${cfg.laminating.maxLayers}장)를 넘습니다`, "오토클레이브 적재 한계", line.plies.length, cfg.laminating.maxLayers);
    if (!line.interlayer) add("LAM_INTERLAYER", "BLOCK", "접합 중간막(PVB/SGP)을 선택해야 합니다", "접합 구성");
  } else {
    if (line.plies.length !== 1) add("MONO_PLIES", "BLOCK", "단판 제품은 판 1장이어야 합니다", "주문정보 검증", line.plies.length, 1);
    const want = line.kind === "TEMPERED" ? "TEMPER" : "HS";
    if (line.plies[0] && line.plies[0].process !== want) add("MONO_PROCESS", "BLOCK", "제품 종류와 판 공정이 맞지 않습니다", "주문정보 검증", line.plies[0].process, want);
  }
  if (v.some((x) => x.severity === "BLOCK" && x.code.startsWith("INPUT"))) return v;

  const short = Math.min(line.widthMm, line.heightMm);
  const long = Math.max(line.widthMm, line.heightMm);
  const ratio = long / short;
  const area = areaM2(line.widthMm, line.heightMm);

  // ── 판별 조건 ──
  line.plies.forEach((ply, i) => {
    const m = materials.get(ply.materialId);
    const tag = line.plies.length > 1 ? `${i + 1}번 판 ` : "";
    if (!m) {
      add("MATERIAL_UNKNOWN", "BLOCK", `${tag}등록되지 않은 원판 재질입니다`, "원판 재질 마스터", ply.materialId);
      return;
    }
    const t = m.thicknessMm;
    const list = line.kind === "LAMINATED" ? cfg.thickness.LAMINATE_PLY : cfg.thickness[ply.process];
    if (!list.includes(t))
      add("THICKNESS_UNAVAILABLE", "BLOCK", `${tag}${t}mm는 이 공정(${PROCESS_LABEL[ply.process] ?? ply.process})에서 생산 가능한 두께가 아닙니다`, "공정별 생산 가능 두께", t, list.join("/"));
    const lim: SizeLimit = line.kind === "LAMINATED" ? cfg.sizeLimits.LAMINATED : cfg.sizeLimits[ply.process];
    if (short < lim.minShortMm || long < lim.minLongMm)
      add("SIZE_MIN", "BLOCK", `${tag}최소 치수보다 작습니다 — 짧은 변 ${lim.minShortMm}mm · 긴 변 ${lim.minLongMm}mm 이상이어야 합니다`, `${PROCESS_LABEL[ply.process] ?? ply.process} 최소 치수`, `${short}×${long}`, `${lim.minShortMm}×${lim.minLongMm}`);
    if (short > lim.maxShortMm || long > lim.maxLongMm)
      add("SIZE_MAX", "BLOCK", `${tag}최대 치수보다 큽니다 — 짧은 변 ${lim.maxShortMm}mm · 긴 변 ${lim.maxLongMm}mm 이하여야 합니다`, `${line.kind === "LAMINATED" ? "접합" : (PROCESS_LABEL[ply.process] ?? ply.process)} 최대 치수(설비·원판)`, `${short}×${long}`, `${lim.maxShortMm}×${lim.maxLongMm}`);
    else if (short > lim.maxShortMm * cfg.sizeLimits.nearLimitRatio || long > lim.maxLongMm * cfg.sizeLimits.nearLimitRatio)
      add("SIZE_NEAR_LIMIT", "WARN", `${tag}설비 한계에 가까운 대형판 — 휨·왜곡 위험 검토`, "대형판 경고", `${short}×${long}`, `${Math.round(lim.maxShortMm * cfg.sizeLimits.nearLimitRatio)}×${Math.round(lim.maxLongMm * cfg.sizeLimits.nearLimitRatio)}`);
    if (ply.process !== "ANNEALED" && t <= cfg.sizeLimits.thinMaxMm && area > cfg.sizeLimits.thinLargeAreaM2)
      add("THIN_LARGE", "WARN", `${tag}${t}mm 얇은 판에 ${area.toFixed(2)}m² 대면적 — 왜곡·파손 위험 검토`, "박판 대면적 경고", area.toFixed(2), cfg.sizeLimits.thinLargeAreaM2);

    // 구멍 (강화·배강도 판은 열처리 전에 가공해야 하며, 열처리 후 추가 가공 불가)
    const h = cfg.holes;
    if (line.holes.length > h.maxPerPiece) add("HOLE_COUNT", "BLOCK", `${tag}구멍 ${line.holes.length}개 — 판당 ${h.maxPerPiece}개 이하여야 합니다`, "구멍 수 한계", line.holes.length, h.maxPerPiece);
    line.holes.forEach((hole, k) => {
      const r = hole.diameterMm / 2;
      const name = `${tag}구멍 ${k + 1}`;
      if (hole.diameterMm < t * h.minDiameterFactor)
        add("HOLE_DIAMETER", "BLOCK", `${name} 지름 ${hole.diameterMm}mm — ${t * h.minDiameterFactor}mm 이상이어야 합니다 (${times(h.minDiameterFactor)})`, "구멍 지름 ≥ 두께", hole.diameterMm, t * h.minDiameterFactor);
      const edge = Math.min(hole.xMm - r, hole.yMm - r, line.widthMm - hole.xMm - r, line.heightMm - hole.yMm - r);
      if (edge < 0) add("HOLE_OUTSIDE", "BLOCK", `${name} 위치가 판 밖입니다`, "주문정보 검증", `(${hole.xMm},${hole.yMm})`);
      else if (ply.process !== "ANNEALED" && edge < t * h.minEdgeFactor)
        add("HOLE_EDGE", "BLOCK", `${name}에서 판 모서리까지 ${Math.round(edge)}mm — ${t * h.minEdgeFactor}mm 이상 떨어져야 합니다 (${times(h.minEdgeFactor)})`, "구멍-모서리 거리", Math.round(edge), t * h.minEdgeFactor);
      const corners = [
        [0, 0],
        [line.widthMm, 0],
        [0, line.heightMm],
        [line.widthMm, line.heightMm],
      ];
      const nearCorner = Math.min(...corners.map(([cx, cy]) => Math.hypot(hole.xMm - cx, hole.yMm - cy)));
      if (ply.process !== "ANNEALED" && edge >= 0 && nearCorner < t * h.warnCornerFactor)
        add("HOLE_CORNER", "WARN", `${name}: 꼭짓점과 가까움 (${Math.round(nearCorner)}mm) — 강화 파손 위험 검토`, "구멍-꼭짓점 경고", Math.round(nearCorner), t * h.warnCornerFactor);
      for (let j = k + 1; j < line.holes.length; j++) {
        const o = line.holes[j];
        const gap = Math.hypot(hole.xMm - o.xMm, hole.yMm - o.yMm) - r - o.diameterMm / 2;
        if (gap < t * h.minSpacingFactor)
          add("HOLE_SPACING", "BLOCK", `${tag}구멍 ${k + 1}·${j + 1} 사이 ${Math.max(0, Math.round(gap))}mm — ${t * h.minSpacingFactor}mm 이상 떨어져야 합니다 (${times(h.minSpacingFactor)})`, "구멍 간격", Math.max(0, Math.round(gap)), t * h.minSpacingFactor);
      }
    });
    if (ply.process === "HS" && (line.holes.length || line.cutouts))
      add("HS_PROCESSING", "WARN", `${tag}배강도 판의 구멍·따내기 가공 — 공정 담당 확인 필요`, "배강도 가공 경고");
  });

  // ── 판 전체 ──
  if (ratio > cfg.sizeLimits.maxAspectRatio)
    add("ASPECT_MAX", "BLOCK", `긴 변이 짧은 변의 ${ratio.toFixed(1)}배 — ${cfg.sizeLimits.maxAspectRatio}배 이하여야 합니다 (열처리할 때 휨)`, "가로세로 비 한계", ratio.toFixed(1), cfg.sizeLimits.maxAspectRatio);
  else if (ratio > cfg.sizeLimits.warnAspectRatio)
    add("ASPECT_WARN", "WARN", `긴 변이 짧은 변의 ${ratio.toFixed(1)}배 — 휨 검토`, "가로세로 비 경고", ratio.toFixed(1), cfg.sizeLimits.warnAspectRatio);
  if (line.kind === "LAMINATED") {
    const ts = line.plies.map((p) => materials.get(p.materialId)?.thicknessMm ?? 0);
    if (Math.max(...ts) - Math.min(...ts) > 4) add("LAM_THICKNESS_MIX", "WARN", "접합 판 두께 차이가 큼 — 접합 품질 검토", "접합 구성 경고", ts.join("+"));
    const coatedInside = line.plies.some((p) => materials.get(p.materialId)?.coated);
    if (coatedInside) add("LAM_COATED", "WARN", "코팅판 접합 — 코팅면 방향·호환성 확인", "접합 코팅 경고");
  }
  if (line.cutouts > 0) add("CUTOUT", "WARN", `따내기 ${line.cutouts}곳 — 모서리 R 가공·파손 위험 검토`, "따내기 경고", line.cutouts);
  if (line.notches > 4) add("NOTCH_MANY", "WARN", `모서리 따내기(노치) ${line.notches}곳`, "노치 경고", line.notches, 4);
  return v;
}

export function checkLines(lines: LineSpec[], cfg: FactoryConfig, materials: Map<string, Material>): Violation[] {
  const v = lines.flatMap((l) => checkLine(l, cfg, materials));
  const keys = new Set<string>();
  for (const l of lines) {
    if (keys.has(l.key)) v.push({ code: "INPUT_DUP_LINE", severity: "BLOCK", lineKey: l.key, message: "같은 줄 번호가 두 번 있습니다", rule: "주문정보 검증" });
    keys.add(l.key);
  }
  if (!lines.length) v.push({ code: "INPUT_EMPTY", severity: "BLOCK", lineKey: "-", message: "견적할 품목이 없습니다", rule: "주문정보 검증" });
  return v;
}
