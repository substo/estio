/**
 * Studio Trends phase 3: provider and adapter errors, mapped to what `studio_trends_fail_run` expects.
 *
 * `fail_run(p_code, p_retryable, p_retry_after_seconds, p_calls, p_pause_reason)` (migration 20261219297000):
 * - `rate_limited`: SQL backs the monitor off for `retry_after` clamped to 60 s .. 24 h (default 900 s).
 * - any other retryable code: SQL waits `retry_after` (1 s .. 24 h) or 5 min x 2^failures (6 h cap).
 * - `auth` and `permission`: SQL pauses an active monitor, with `p_pause_reason` or `connection_needs_reconnect` /
 *   `permission_denied`.
 * - `not_found` pauses a monitor whose entire target is gone. An `invalid` response is recorded without a pause.
 *
 * A failure never carries provider text, URLs, tokens, ids or response bodies: only fixed codes and numbers.
 */
import { TrendsConnectorError } from "../connectors";
import { TrendsFetchError } from "../http/read-only-fetch";
import type { TrendsPlatform } from "../contract";

export type MonitorErrorCode = "rate_limited" | "transient" | "auth" | "permission" | "not_found" | "invalid";
/**
 * Codes the worker (not an adapter) records when it stops a run itself. None of them pauses a monitor in SQL (only auth, permission and
 * not_found pause), none is retried by the job, and the monitor's next scheduled run is a new run.
 */
export type WorkerStopCode = "authority_changed" | "authority_lost" | "consent_changed" | "budget_exhausted";

/** The arguments `studio_trends_fail_run` takes for a failed run (the worker adds location, run, job, worker, lease). */
export interface MonitorFailure {
  code: MonitorErrorCode | WorkerStopCode;
  retryable: boolean;
  /** Seconds SQL should wait, or null to let SQL choose. */
  retryAfterSeconds: number | null;
  /** `p_pause_reason` (`^[a-z][a-z0-9_]{0,63}$`) for `auth` and `permission`; null otherwise. */
  pauseReason: string | null;
  /** Provider calls made before the failure, for `p_calls`. */
  calls: number;
  /** Fixed short reason for logs. Never provider text. */
  reason: string;
}

export const PAUSE_REASONS = {
  connection: "connection_needs_reconnect",
  apiKey: "credential_invalid",
  credentialMissing: "credential_missing",
  permission: "permission_denied",
  scope: "scope_not_permitted",
} as const;

export type AdapterErrorCode =
  | "scope_refused"      // the monitor asks for something the platform does not allow (TikTok rival, Facebook profile, ...)
  | "grant_mismatch"     // the grant is not for this monitor's platform, scope, operation, connection or provenance
  | "missing_input"      // a required id, credential or companion grant is missing
  | "invalid_page";      // the provider answered 200 with a body that cannot be turned into a page

/** An error the adapters raise themselves. Its message is fixed per code. */
export class MonitorAdapterError extends Error {
  readonly code: AdapterErrorCode;
  constructor(code: AdapterErrorCode) {
    super(`The monitor adapter stopped: ${code}.`);
    this.name = "MonitorAdapterError";
    this.code = code;
  }
}

/** What an adapter throws: the classified failure. `cause` is never kept, so nothing from the provider can leak. */
export class MonitorRunError extends Error {
  readonly failure: MonitorFailure;
  constructor(failure: MonitorFailure) {
    super(`The monitor run failed: ${failure.code}.`);
    this.name = "MonitorRunError";
    this.failure = failure;
  }
}

export interface ClassifyContext {
  platform?: TrendsPlatform;
  /** Which credential failed an `auth` check: a user connection (default) or the app's API key. */
  credential?: "connection" | "api_key";
  /** Provider calls made so far. */
  calls?: number;
  now?: Date;
}

const MIN_RETRY = 60;
const MAX_RETRY = 86_400;

/**
 * Seconds to wait when a provider rate-limits without `Retry-After`.
 * - Meta app, user and page limits (codes 4, 17, 32, 613) reset on a rolling hour: wait 3600 s.
 * - TikTok `rate_limit_exceeded` counts per minute: wait 60 s.
 * - YouTube `quotaExceeded` and `dailyLimitExceeded` reset at midnight Pacific time: wait until then (at most a day).
 *   Per-second and per-minute reasons wait 60 s.
 */
export function defaultRateLimitWait(platform: TrendsPlatform | undefined, error: TrendsFetchError, now: Date = new Date()): number {
  if (platform === "instagram" || platform === "facebook") return 3600;
  if (platform === "tiktok") return 60;
  if (platform === "youtube") {
    if (error.providerCode === "quotaExceeded" || error.providerCode === "dailyLimitExceeded") return secondsToPacificMidnight(now);
    return 60;
  }
  return 900;
}

/** Whole seconds until the next midnight in America/Los_Angeles, in 60 .. 86400. */
export function secondsToPacificMidnight(now: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(now);
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value ?? 0);
  const elapsed = (get("hour") % 24) * 3600 + get("minute") * 60 + get("second");
  return Math.min(MAX_RETRY, Math.max(MIN_RETRY, MAX_RETRY - elapsed));
}

const failure = (code: MonitorErrorCode, calls: number, reason: string, extra: Partial<MonitorFailure> = {}): MonitorFailure => ({
  code, retryable: code === "rate_limited" || code === "transient", retryAfterSeconds: null, pauseReason: null, calls, reason, ...extra,
});

/**
 * Map anything an adapter step can throw to a `MonitorFailure`.
 *
 * | Source | Code | Retry | Pause reason |
 * | --- | --- | --- | --- |
 * | `TrendsFetchError` rate_limited | rate_limited | yes, `Retry-After` else a provider default | none |
 * | `unavailable` with no status or status >= 500 | transient | yes, `Retry-After` if sent | none |
 * | `auth_invalid` | auth | no | connection_needs_reconnect (user connection) or credential_invalid (API key) |
 * | `permission_denied` | permission | no | permission_denied |
 * | `not_found` | not_found | no | target_not_found (SQL default) |
 * | `invalid_response` below 500, `blocked_request`, `unavailable` on 4xx | invalid | no | none |
 * | `invalid_response` on 5xx | transient | yes | none |
 * | `TrendsConnectorError` grant_invalid, unsupported_operation, invalid_input | invalid | no | none |
 * | `TrendsConnectorError` missing_credential | auth | no | credential_missing |
 * | `MonitorAdapterError` scope_refused | permission | no | scope_not_permitted |
 * | `MonitorAdapterError` grant_mismatch, missing_input, invalid_page | invalid | no | none |
 * | anything else | invalid | no | none |
 */
export function classifyMonitorError(error: unknown, context: ClassifyContext = {}): MonitorFailure {
  const calls = Math.max(0, Math.floor(context.calls ?? 0));
  if (error instanceof MonitorRunError) return { ...error.failure, calls: Math.max(error.failure.calls, calls) };
  if (error instanceof TrendsFetchError) {
    const wait = error.retryAfterSeconds;
    const clamp = (n: number, lo: number) => Math.min(MAX_RETRY, Math.max(lo, Math.floor(n)));
    switch (error.code) {
      case "rate_limited":
        return failure("rate_limited", calls, "provider_rate_limit", {
          retryAfterSeconds: clamp(wait ?? defaultRateLimitWait(context.platform, error, context.now), MIN_RETRY),
        });
      case "auth_invalid":
        return failure("auth", calls, "credential_rejected", { pauseReason: context.credential === "api_key" ? PAUSE_REASONS.apiKey : PAUSE_REASONS.connection });
      case "permission_denied":
        return failure("permission", calls, "permission_denied", { pauseReason: PAUSE_REASONS.permission });
      case "not_found":
        return failure("not_found", calls, "target_not_found");
      case "unavailable":
      case "invalid_response": {
        // A 200 with an unusable body, or a 4xx answer, will not change on a retry; a missing status or a 5xx will.
        if (error.code === "invalid_response" && (error.status === null || error.status < 500)) return failure("invalid", calls, "malformed_response");
        if (error.status !== null && error.status >= 400 && error.status < 500) return failure("invalid", calls, "request_rejected");
        return failure("transient", calls, "provider_unavailable", { retryAfterSeconds: wait === null ? null : clamp(wait, 1) });
      }
      case "blocked_request":
        return failure("invalid", calls, "request_blocked");
    }
  }
  if (error instanceof TrendsConnectorError) {
    if (error.code === "missing_credential") return failure("auth", calls, "credential_missing", { pauseReason: PAUSE_REASONS.credentialMissing });
    return failure("invalid", calls, error.code);
  }
  if (error instanceof MonitorAdapterError) {
    if (error.code === "scope_refused") return failure("permission", calls, "scope_refused", { pauseReason: PAUSE_REASONS.scope });
    return failure("invalid", calls, error.code);
  }
  return failure("invalid", calls, "unexpected");
}

/** The named arguments for `studio_trends_fail_run`, ready for the worker to add location, run, job, worker and lease. */
export function failRunArgs(f: MonitorFailure): {
  p_code: MonitorErrorCode | WorkerStopCode; p_retryable: boolean; p_retry_after_seconds: number | null; p_calls: number; p_pause_reason: string | null;
} {
  return { p_code: f.code, p_retryable: f.retryable, p_retry_after_seconds: f.retryAfterSeconds, p_calls: f.calls, p_pause_reason: f.pauseReason };
}
