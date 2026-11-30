/**
 * API 단일 진입점 (설정 없는 Vercel 데모 전용 — next.config의 rewrite가 켤 때만 쓰인다)
 *
 * 왜: Vercel은 API 경로를 여러 서버 함수로 나눠 배포한다. 공유 DB 없이 서버 메모리 임시 DB로 도는 데모에서는
 * 함수마다 DB가 따로 생겨, 로그인(/api/demo/login)한 세션을 조회(/api/query)가 모르는 문제가 생긴다.
 * 모든 /api/* 요청을 이 함수 하나로 모아 같은 서버·같은 DB에서 처리한다.
 * 각 경로의 처리 코드는 원래 route.ts를 그대로 부른다 (권한·검증·응답 동일 — 새 로직 없음).
 * 공유 DB를 쓰는 배포(DATABASE_URL 있음)·운영에서는 rewrite가 꺼져 있어 원래 경로가 그대로 쓰인다.
 */
import type { NextRequest } from "next/server";
import { assertSameOrigin, errorResponse, json } from "@/server/http";
import { ephemeralDemoDb } from "@/server/mode";
import * as authLogin from "../../auth/login/route";
import * as authLogout from "../../auth/logout/route";
import * as authMe from "../../auth/me/route";
import * as authPassword from "../../auth/password/route";
import * as authPrefs from "../../auth/prefs/route";
import * as backup from "../../backup/route";
import * as commands from "../../commands/route";
import * as cronDaily from "../../cron/daily/route";
import * as demoAccounts from "../../demo/accounts/route";
import * as demoCourse from "../../demo/course/route";
import * as demoLogin from "../../demo/login/route";
import * as demoReset from "../../demo/reset/route";
import * as fileOne from "../../files/[id]/route";
import * as files from "../../files/route";
import * as health from "../../health/route";
import * as ops from "../../ops/route";
import * as publicCapabilities from "../../public/capabilities/route";
import * as publicLead from "../../public/lead/route";
import * as query from "../../query/route";
import * as setupRestore from "../../setup/restore/route";
import * as setup from "../../setup/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, string>> }) => Promise<Response> | Response;
type Mod = { GET?: Handler; POST?: Handler };

const ROUTES: Record<string, Mod> = {
  "auth/login": authLogin as unknown as Mod,
  "auth/logout": authLogout as unknown as Mod,
  "auth/me": authMe as unknown as Mod,
  "auth/password": authPassword as unknown as Mod,
  "auth/prefs": authPrefs as unknown as Mod,
  backup: backup as unknown as Mod,
  commands: commands as unknown as Mod,
  "cron/daily": cronDaily as unknown as Mod,
  "demo/accounts": demoAccounts as unknown as Mod,
  "demo/course": demoCourse as unknown as Mod,
  "demo/login": demoLogin as unknown as Mod,
  "demo/reset": demoReset as unknown as Mod,
  files: files as unknown as Mod,
  health: health as unknown as Mod,
  ops: ops as unknown as Mod,
  "public/capabilities": publicCapabilities as unknown as Mod,
  "public/lead": publicLead as unknown as Mod,
  query: query as unknown as Mod,
  "setup/restore": setupRestore as unknown as Mod,
  setup: setup as unknown as Mod,
};

/** 경로 → 처리 모듈 + 동적 값 (files/<id>만 동적) */
function resolveRoute(path: string[]): { mod: Mod; params: Record<string, string> } | null {
  const key = path.join("/");
  if (Object.hasOwn(ROUTES, key)) return { mod: ROUTES[key], params: {} };
  if (path.length === 2 && path[0] === "files") return { mod: fileOne as unknown as Mod, params: { id: path[1] } };
  return null;
}

async function dispatch(method: "GET" | "POST", req: NextRequest, ctx: { params: Promise<{ path?: string[] }> }) {
  // 단일 진입점은 설정 없는 임시 DB 데모에서만 쓴다 — 공유 DB·운영에서는 원래 경로만 (방화벽 경로 규칙 우회 방지)
  if (!(process.env.HB_SINGLE_API === "1" || safeEphemeral())) return json({ error: "not found" }, 404);
  const { path = [] } = await ctx.params;
  const r = resolveRoute(path);
  if (!r) return json({ error: "not found" }, 404);
  // 쓰기 요청은 원래 경로와 같은 출처 확인을 여기서도 한 번 더 (조회 /api/query 제외 — 원래 경로 규칙과 같음)
  if (method === "POST" && path.join("/") !== "query") {
    try {
      assertSameOrigin(req);
    } catch (e) {
      return errorResponse(e);
    }
  }
  const h = r.mod[method];
  if (!h) return json({ error: "method not allowed" }, 405, { Allow: Object.keys(r.mod).filter((k) => k === "GET" || k === "POST").join(", ") });
  return h(req, { params: Promise.resolve(r.params) });
}

function safeEphemeral(): boolean {
  try {
    return ephemeralDemoDb();
  } catch {
    return false;
  }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ path?: string[] }> }) {
  return dispatch("GET", req, ctx);
}
export async function POST(req: NextRequest, ctx: { params: Promise<{ path?: string[] }> }) {
  return dispatch("POST", req, ctx);
}
