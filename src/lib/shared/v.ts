/**
 * 작은 입력 검증기 — 명령 인자를 서버에서 다시 확인한다 (화면 검증만 믿지 않음).
 * 실패 시 AppError(VALIDATION, fieldErrors: { "lines.0.qty": "..." })
 */
import { AppError } from "./errors";
import { josa } from "./josa";

export type Parser<T> = (v: unknown, path: string, errs: Record<string, string>) => T;

const fail = <T>(errs: Record<string, string>, path: string, msg: string): T => {
  errs[path || "_"] = msg;
  return undefined as T;
};

/** NUL·짝 없는 서로게이트 제거 + 앞뒤 공백 정리 */
export function cleanText(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/\u0000/g, "").replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "").trim();
}

export const v = {
  str(opts: { min?: number; max?: number; label?: string; pattern?: RegExp } = {}): Parser<string> {
    return (x, p, e) => {
      if (typeof x !== "string") return fail(e, p, `${josa(opts.label ?? "값", "을")} 입력해주세요.`);
      const s = cleanText(x);
      if (s.length < (opts.min ?? 0)) return fail(e, p, `${josa(opts.label ?? "값", "을")} ${opts.min && opts.min > 1 ? `${opts.min}자 이상 ` : ""}입력해주세요.`);
      if (s.length > (opts.max ?? 2000)) return fail(e, p, `${josa(opts.label ?? "값", "이")} 너무 깁니다 (${opts.max ?? 2000}자 이하).`);
      if (opts.pattern && !opts.pattern.test(s)) return fail(e, p, `${opts.label ?? "값"} 형식이 올바르지 않습니다.`);
      return s;
    };
  },
  int(opts: { min?: number; max?: number; label?: string } = {}): Parser<number> {
    return (x, p, e) => {
      const n = typeof x === "string" && x.trim() !== "" ? Number(x) : x;
      if (typeof n !== "number" || !Number.isFinite(n) || !Number.isInteger(n)) return fail(e, p, `${josa(opts.label ?? "값", "은")} 정수여야 합니다.`);
      if (opts.min !== undefined && n < opts.min) return fail(e, p, `${josa(opts.label ?? "값", "은")} ${opts.min} 이상이어야 합니다.`);
      if (opts.max !== undefined && n > opts.max) return fail(e, p, `${josa(opts.label ?? "값", "은")} ${opts.max} 이하여야 합니다.`);
      return n;
    };
  },
  num(opts: { min?: number; max?: number; label?: string } = {}): Parser<number> {
    return (x, p, e) => {
      const n = typeof x === "string" && x.trim() !== "" ? Number(x) : x;
      if (typeof n !== "number" || !Number.isFinite(n)) return fail(e, p, `${josa(opts.label ?? "값", "은")} 숫자여야 합니다.`);
      if (opts.min !== undefined && n < opts.min) return fail(e, p, `${josa(opts.label ?? "값", "은")} ${opts.min} 이상이어야 합니다.`);
      if (opts.max !== undefined && n > opts.max) return fail(e, p, `${josa(opts.label ?? "값", "은")} ${opts.max} 이하여야 합니다.`);
      return n;
    };
  },
  bool(): Parser<boolean> {
    return (x, p, e) => (typeof x === "boolean" ? x : fail(e, p, "참/거짓 값이어야 합니다."));
  },
  date(label = "날짜"): Parser<string> {
    return (x, p, e) => {
      if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return fail(e, p, `${label} 형식(YYYY-MM-DD)이 올바르지 않습니다.`);
      const d = new Date(x + "T00:00:00Z");
      if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== x) return fail(e, p, `${josa(label, "이")} 올바르지 않습니다.`);
      return x;
    };
  },
  oneOf<T extends string>(values: readonly T[], label = "값"): Parser<T> {
    return (x, p, e) => (typeof x === "string" && (values as readonly string[]).includes(x) ? (x as T) : fail(e, p, `${josa(label, "이")} 올바르지 않습니다.`));
  },
  id(prefix?: string): Parser<string> {
    return (x, p, e) => {
      if (typeof x !== "string" || !/^[A-Za-z0-9_\-:.]{2,80}$/.test(x) || (prefix && !x.startsWith(prefix))) return fail(e, p, "대상 번호가 올바르지 않습니다.");
      return x;
    };
  },
  arr<T>(item: Parser<T>, opts: { min?: number; max?: number; label?: string } = {}): Parser<T[]> {
    return (x, p, e) => {
      if (!Array.isArray(x)) return fail(e, p, `${opts.label ?? "목록"} 형식이 올바르지 않습니다.`);
      if (x.length < (opts.min ?? 0)) return fail(e, p, `${opts.label ?? "목록"}에 ${opts.min}개 이상 필요합니다.`);
      if (x.length > (opts.max ?? 500)) return fail(e, p, `${josa(opts.label ?? "목록", "이")} 너무 많습니다 (${opts.max ?? 500}개 이하).`);
      return x.map((it, i) => item(it, `${p}${p ? "." : ""}${i}`, e));
    };
  },
  obj<S extends Record<string, Parser<unknown>>>(shape: S): Parser<{ [K in keyof S]: ReturnType<S[K]> }> {
    return (x, p, e) => {
      if (!x || typeof x !== "object" || Array.isArray(x)) return fail(e, p, "형식이 올바르지 않습니다.");
      const o = x as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(shape)) out[k] = shape[k](o[k], `${p}${p ? "." : ""}${k}`, e);
      return out as { [K in keyof S]: ReturnType<S[K]> };
    };
  },
  opt<T>(inner: Parser<T>): Parser<T | undefined> {
    return (x, p, e) => (x === undefined || x === null || x === "" ? undefined : inner(x, p, e));
  },
  dflt<T>(inner: Parser<T>, d: NoInfer<T>): Parser<T> {
    return (x, p, e) => (x === undefined || x === null || x === "" ? d : inner(x, p, e));
  },
  record<T>(inner: Parser<T>, opts: { maxKeys?: number } = {}): Parser<Record<string, T>> {
    return (x, p, e) => {
      if (!x || typeof x !== "object" || Array.isArray(x)) return fail(e, p, "형식이 올바르지 않습니다.");
      const o = x as Record<string, unknown>;
      const keys = Object.keys(o);
      if (keys.length > (opts.maxKeys ?? 50)) return fail(e, p, "항목이 너무 많습니다.");
      const out: Record<string, T> = {};
      for (const k of keys) {
        // "묶음.항목" 한 단계까지 허용 · 객체 원형 오염 키 차단
        if (!/^[A-Za-z0-9_\-]{1,40}(\.[A-Za-z0-9_\-]{1,40})?$/.test(k) || /(^|\.)(__proto__|constructor|prototype)($|\.)/.test(k)) return fail(e, `${p}.${k}`, "키 형식이 올바르지 않습니다.");
        out[k] = inner(o[k], `${p}.${k}`, e);
      }
      return out;
    };
  },
};

export function parse<T>(parser: Parser<T>, raw: unknown): T {
  const errs: Record<string, string> = {};
  const out = parser(raw ?? {}, "", errs);
  const keys = Object.keys(errs);
  if (keys.length) throw new AppError("VALIDATION", errs[keys[0]], { fieldErrors: errs });
  return out;
}
