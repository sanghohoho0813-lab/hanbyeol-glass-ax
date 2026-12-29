import { josa } from "./josa";

/** 서버·클라이언트 공통 오류 (코드 → HTTP 상태) */
export type ErrorCode =
  | "VALIDATION"
  | "UNAUTHENTICATED"
  | "MUST_CHANGE_PASSWORD"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VERSION_CONFLICT"
  | "STATE"
  | "DUPLICATE"
  | "IDEMPOTENCY_MISMATCH"
  | "BLOCKED_RULE"
  | "RATE_LIMIT"
  | "MODE_MISMATCH"
  | "CONFIG"
  | "SERVER";

export const STATUS: Record<ErrorCode, number> = {
  VALIDATION: 400,
  UNAUTHENTICATED: 401,
  MUST_CHANGE_PASSWORD: 403,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VERSION_CONFLICT: 409,
  STATE: 409,
  DUPLICATE: 409,
  IDEMPOTENCY_MISMATCH: 422,
  BLOCKED_RULE: 422,
  RATE_LIMIT: 429,
  MODE_MISMATCH: 503,
  CONFIG: 503,
  SERVER: 500,
};

export class AppError extends Error {
  constructor(
    public code: ErrorCode,
    message: string,
    public details?: Record<string, unknown>,
  ) {
    super(message);
  }
  get status() {
    return STATUS[this.code];
  }
}

export const notFound = (what = "대상") => new AppError("NOT_FOUND", `${josa(what, "을")} 찾을 수 없습니다.`);
export const forbidden = (msg = "이 작업을 할 권한이 없습니다.") => new AppError("FORBIDDEN", msg);
export const stateError = (msg: string, details?: Record<string, unknown>) => new AppError("STATE", msg, details);
export const conflict = (details?: Record<string, unknown>) =>
  new AppError("VERSION_CONFLICT", "다른 사용자(또는 다른 기기)가 먼저 수정했습니다. 최신 내용을 불러온 뒤 다시 시도해주세요.", details);
