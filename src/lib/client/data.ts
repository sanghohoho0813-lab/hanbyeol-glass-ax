"use client";
/**
 * 화면 데이터 — 서버 조회 캐시 + 명령 실행
 * - 명령 성공 → 모든 조회 무효화 + 같은 주소의 다른 창/모바일 미리보기에도 알림 (BroadcastChannel)
 * - 네트워크 오류 → 같은 요청 번호(멱등키)로 최대 3회 재시도 (중복 저장 없음)
 * - 다른 기기 변경을 반영하려고 화면이 보이는 동안 30초마다 다시 조회
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ApiError, call, newKey } from "./api";

type Entry = { data?: unknown; error?: ApiError; at: number; loading: boolean; promise?: Promise<void>; gen: number };
const cache = new Map<string, Entry>();
const subs = new Set<() => void>();
let gen = 1;
let ch: BroadcastChannel | null = null;
let preview: string | null = null;

function notify() {
  subs.forEach((f) => f());
}

function channel() {
  if (ch || typeof window === "undefined") return ch;
  try {
    ch = new BroadcastChannel("hb-sync");
    ch.onmessage = () => invalidateAll(false);
  } catch {
    ch = null;
  }
  return ch;
}

/** 거래처 화면 미리보기 (내부 직원 · 읽기 전용) */
export function setPreviewCustomer(id: string | null) {
  if (preview === id) return;
  preview = id;
  cache.clear();
  notify();
}

export function invalidateAll(broadcast = true) {
  gen++;
  for (const [k, e] of cache) cache.set(k, { ...e, gen: 0 });
  if (broadcast) channel()?.postMessage({ at: Date.now() });
  notify();
}

async function fetchQuery(key: string, name: string, args: unknown) {
  const cur = cache.get(key);
  if (cur?.promise) return cur.promise;
  const myGen = gen;
  const p = (async () => {
    try {
      const r = await call<{ data: unknown }>("/api/query", { json: { name, args, ...(preview && name.startsWith("portal.") ? { previewCustomerId: preview } : {}) } });
      cache.set(key, { data: r.data, at: Date.now(), loading: false, gen: myGen });
    } catch (e) {
      const prev = cache.get(key);
      cache.set(key, { data: prev?.data, error: e as ApiError, at: Date.now(), loading: false, gen: myGen });
      if ((e as ApiError).code === "UNAUTHENTICATED") window.dispatchEvent(new Event("hb:unauth"));
    }
    notify();
  })();
  cache.set(key, { ...(cur ?? { at: 0, gen: 0 }), loading: true, promise: p });
  notify();
  return p;
}

/** keep: 검색어·'더 보기'처럼 조건만 바뀔 때, 새 결과가 올 때까지 앞 결과를 그대로 보여 준다 (빈 화면으로 깜빡이지 않게 · 미리보기 거래처가 바뀌면 버린다) */
export function useQuery<T>(name: string | null, args: unknown = {}, opts: { poll?: number; keep?: boolean } = {}) {
  channel();
  // 미리보기 대상도 구독한다 — 대상이 바뀐 순간 조회 결과가 아직 없으면(값이 그대로 '없음') 다시 그려지지 않아 옛 주소로 계속 기다리던 결함 방지
  const target = useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => preview,
    () => null,
  );
  const key = name ? `${target ?? ""}|${name}|${JSON.stringify(args)}` : "";
  const entry = useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => (key ? cache.get(key) : undefined),
    () => undefined,
  );
  useEffect(() => {
    if (!name) return;
    const e = cache.get(key);
    if (!e || (!e.loading && e.gen !== gen)) void fetchQuery(key, name, args);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, entry?.gen, name]);
  useEffect(() => {
    if (!name) return;
    const every = opts.poll ?? 30_000;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void fetchQuery(key, name, args).catch(() => {});
    }, every);
    const vis = () => document.visibilityState === "visible" && void fetchQuery(key, name, args);
    document.addEventListener("visibilitychange", vis);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const refetch = useCallback(() => (name ? fetchQuery(key, name, args) : Promise.resolve()), [key, name, args]);
  const scope = `${target ?? ""}|${name ?? ""}`;
  const [last, setLast] = useState<{ scope: string; data: unknown } | null>(null);
  if (opts.keep && entry?.data !== undefined && last?.data !== entry.data) setLast({ scope, data: entry.data });
  const kept = opts.keep && entry?.data === undefined && !entry?.error && last?.scope === scope ? last.data : undefined;
  return { data: (entry?.data ?? kept) as T | undefined, error: entry?.error, loading: kept === undefined && (!entry || (entry.loading && entry.data === undefined)), refreshing: !!entry?.loading || kept !== undefined, at: entry?.at ?? 0, refetch };
}

export interface CommandOpts {
  /** 같은 화면에서 재시도할 때 같은 키를 쓰도록 호출자가 넘길 수 있다 */
  idemKey?: string;
  silent?: boolean;
}

export async function runCommand<T = unknown>(name: string, args: unknown, opts: CommandOpts = {}): Promise<{ result: T; replayed: boolean }> {
  if (preview) throw new ApiError("거래처 화면 미리보기에서는 저장할 수 없습니다 (읽기 전용).", "FORBIDDEN", 403);
  const key = opts.idemKey ?? newKey();
  let lastErr: ApiError | null = null;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await call<{ result: T; replayed: boolean }>("/api/commands", { json: { name, args }, headers: { "Idempotency-Key": key } });
      invalidateAll();
      return r;
    } catch (e) {
      lastErr = e as ApiError;
      if (!lastErr.network) break;
      await new Promise((res) => setTimeout(res, 600 * 2 ** i));
    }
  }
  if (lastErr?.code === "VERSION_CONFLICT") invalidateAll();
  throw lastErr;
}

/** 명령 버튼용: 실행 중 상태 · 오류 · 필드 오류 · 같은 시도 재시도 키 */
export function useCommand() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const keyRef = useRef<string | null>(null);
  const run = useCallback(async <T = unknown,>(name: string, args: unknown, onError?: (e: ApiError) => void): Promise<T | null> => {
    setBusy(true);
    setError(null);
    keyRef.current ??= newKey();
    try {
      const r = await runCommand<T>(name, args, { idemKey: keyRef.current });
      keyRef.current = null;
      return r.result;
    } catch (e) {
      const err = e as ApiError;
      setError(err);
      // 화면에 오류 자리가 없는 버튼은 여기서 바로 알린다 (run 뒤에 error를 읽으면 아직 이전 값이라 첫 실패가 보이지 않는다)
      onError?.(err);
      // 네트워크가 아닌 오류(검증·충돌 등)는 다음 시도에 새 키 사용
      if (!err.network) keyRef.current = null;
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  return { run, busy, error, setError };
}

/** 사용 지표처럼 화면 데이터를 바꾸지 않는 기록: 조회를 다시 부르지 않고, 실패해도 사용자의 일을 막지 않는다 · 미리보기(읽기 전용)에서는 기록하지 않는다 */
export function recordUsage(name: "ai.choose", args: { runId: string; choice: string }) {
  if (preview) return;
  void call("/api/commands", { json: { name, args }, headers: { "Idempotency-Key": newKey() } }).catch((e: Error) => console.warn("[usage]", name, e.message));
}
