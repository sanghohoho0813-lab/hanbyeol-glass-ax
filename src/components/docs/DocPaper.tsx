"use client";
/**
 * 출력 문서 공통 틀 — A4 종이 모양 + 인쇄·PDF 저장 도구 막대
 * - 화면: 폭에 맞춰 축소해 전체를 보여주고(휴대폰 포함), '크게 보기'로 실제 크기(상자 안에서 좌우 스크롤)
 * - 인쇄: 메뉴·도구 막대는 빼고 종이만 (globals.css @media print) · 저장 파일 이름 = 문서 이름
 * - 데모·연습 기록과 효력 없는 문서는 종이 자체에 표시한다 (출력물만 보고 실제 거래 문서로 오해하지 않게)
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import qrcode from "qrcode-generator";
import { Maximize2, Minimize2, Printer } from "lucide-react";
import { Button, cx } from "@/components/ui/ui";

const PAPER_W = 794;

export interface Stamp {
  tone: "bad" | "warn" | "ok" | "info";
  text: string;
}

const MARK: Record<string, string> = { DEMO: "데모 · 거래 효력 없음", PRACTICE: "연습 기록", TEST: "시험 기록" };

export function DocPaper({ title, fileName, dataClass, stamp, notice, links, children, testid }: { title: string; fileName: string; dataClass: string; stamp?: Stamp | null; notice?: ReactNode; links?: ReactNode; children: ReactNode; testid: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  const [full, setFull] = useState(false);
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    const set = () => setFit(Math.min(1, el.clientWidth / PAPER_W));
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const print = useCallback(() => {
    // 브라우저가 PDF 파일 이름으로 문서 제목을 쓴다 → 인쇄하는 동안만 바꾼다
    const prev = document.title;
    document.title = fileName.replace(/[\\/:*?"<>|]/g, "_");
    const back = () => {
      document.title = prev;
      window.removeEventListener("afterprint", back);
    };
    window.addEventListener("afterprint", back);
    window.print();
  }, [fileName]);
  const mark = MARK[dataClass];
  return (
    <div className="space-y-3">
      <div className="doc-hide-print flex flex-wrap items-center gap-2" data-testid="doc-toolbar">
        {/* 돌아가기는 상단 바(AX)·상위 화면 링크(포털)에 이미 있다 — 같은 버튼을 두 번 두지 않는다 */}
        {links}
        <span className="flex-1" />
        {fit < 1 && (
          <Button variant="secondary" icon={full ? <Minimize2 size={16} /> : <Maximize2 size={16} />} onClick={() => setFull((v) => !v)} aria-pressed={full} data-testid="doc-zoom">
            {full ? "한눈에 보기" : "크게 보기"}
          </Button>
        )}
        <Button icon={<Printer size={17} />} onClick={print} data-testid="doc-print">
          인쇄 · PDF 저장
        </Button>
      </div>
      {notice && <div className="doc-hide-print">{notice}</div>}
      <div ref={frame} className="doc-frame overflow-x-auto rounded-2xl border border-line bg-white shadow-[var(--shadow-card)]" style={{ ["--doc-zoom" as string]: full ? 1 : fit }} data-testid="doc-frame">
        <article className="doc-paper relative mx-auto" aria-label={title} data-testid={testid}>
          {mark && (
            <div className="doc-watermark" aria-hidden>
              <span>{mark}</span>
            </div>
          )}
          {(stamp || mark) && (
            <p className={cx("mb-3 rounded border px-3 py-1.5 text-center text-[12px] font-bold", stamp?.tone === "bad" || !stamp ? "border-[#c9443a] text-[#a8322a]" : stamp.tone === "warn" ? "border-[#c58a1b] text-[#8a5c06]" : stamp.tone === "ok" ? "border-[#2f8f63] text-[#1f6e4a]" : "border-[#4f7fd9] text-[#2d5bb0]")} data-testid="doc-stamp">
              {[stamp?.text, mark && `${mark} (가상 데이터)`.replace("연습 기록 (가상 데이터)", "연습 기록 (실제 거래 아님)").replace("시험 기록 (가상 데이터)", "시험 기록 (실제 거래 아님)")].filter(Boolean).join(" · ")}
            </p>
          )}
          {children}
        </article>
      </div>
      <p className="doc-hide-print text-[0.76rem] text-ink-3">인쇄 창에서 대상을 &lsquo;PDF로 저장&rsquo;으로 바꾸면 파일로 저장됩니다. 카카오톡 안에서 연 화면은 인쇄가 안 될 수 있어요 — Safari·Chrome에서 열어주세요.</p>
    </div>
  );
}

/** 문서 → 화면으로 돌아오는 QR (외부 서비스 없이 화면에서 직접 그림) */
export function DocQr({ path, label, size = 84 }: { path: string; label: string; size?: number }) {
  const [url, setUrl] = useState("");
  useEffect(() => setUrl(`${window.location.origin}${path}`), [path]);
  if (!url) return <div style={{ width: size, height: size }} />;
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return (
    <figure className="m-0 flex flex-col items-center gap-0.5">
      <svg width={size} height={size} viewBox={`-2 -2 ${n + 4} ${n + 4}`} shapeRendering="crispEdges" role="img" aria-label={`${label} QR 코드`} data-testid="doc-qr" data-url={url}>
        <rect x={-2} y={-2} width={n + 4} height={n + 4} fill="#fff" />
        <path d={d} fill="#111" />
      </svg>
      <figcaption className="text-[9.5px] text-[#555d66]">{label}</figcaption>
    </figure>
  );
}
