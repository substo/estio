/**
 * Studio Trends phase 1: read-only HTTP layer for platform connectors.
 *
 * Every platform call goes through `createReadOnlyFetch`. It enforces, in one place:
 * - an exact host allowlist per platform, https only, no credentials or port in the URL;
 * - GET only, except two TikTok read endpoints that take a POST body;
 * - `redirect: "error"`, `cache: "no-store"`, a request timeout;
 * - tokens only in the `Authorization: Bearer` header. The one exception is the
 *   YouTube API key, which Google accepts only as the `key` query parameter;
 * - safe errors: a fixed message per code. An error never carries the token, the URL,
 *   the query, the body or the provider's message text (it can echo identifiers).
 *
 * No `server-only` import: the probe CLI runs under tsx. No network call happens here
 * unless the injected `fetcher` makes one.
 */
import type { TrendsPlatform } from "../contract";

/** Exact host per platform. Nothing else is reachable through this layer. */
export const ALLOWED_HOSTS: Readonly<Record<TrendsPlatform, string>> = Object.freeze({
  instagram: "graph.facebook.com",
  facebook: "graph.facebook.com",
  tiktok: "open.tiktokapis.com",
  youtube: "www.googleapis.com",
});

/** TikTok read endpoints that use a POST body. No other POST is allowed anywhere. */
export const TIKTOK_POST_PATHS: readonly string[] = Object.freeze(["/v2/video/list/", "/v2/video/query/"]);

/**
 * Meta Graph API version used when a caller gives none. The operator MUST confirm
 * the current supported version in Meta's changelog before a probe run, and pass
 * `--graph-version` (or `metaGraphVersion`) when it differs.
 */
export const DEFAULT_META_GRAPH_VERSION = "v24.0";

export type TrendsFetchErrorCode =
  | "auth_invalid"
  | "permission_denied"
  | "rate_limited"
  | "not_found"
  | "unavailable"
  | "invalid_response"
  | "blocked_request";

const SAFE_MESSAGES: Readonly<Record<TrendsFetchErrorCode, string>> = Object.freeze({
  auth_invalid: "The platform rejected the credential.",
  permission_denied: "The platform denied permission for this request.",
  rate_limited: "The platform rate limit or quota was reached.",
  not_found: "The platform could not find the requested item.",
  unavailable: "The platform could not be reached or returned an error.",
  invalid_response: "The platform returned a response that could not be used.",
  blocked_request: "The request was blocked before it was sent.",
});

/**
 * A failed platform call. `message` is a fixed string per `code`. `providerCode` is a
 * numeric Meta/Google code, a TikTok `error.code` slug or an allowlisted Google reason;
 * never free text.
 */
export class TrendsFetchError extends Error {
  readonly code: TrendsFetchErrorCode;
  readonly status: number | null;
  readonly providerCode: number | string | null;
  readonly providerSubcode: number | null;
  /** Seconds the provider asked the caller to wait (`Retry-After` header), clamped to 0..86400, or null. */
  readonly retryAfterSeconds: number | null;

  constructor(
    code: TrendsFetchErrorCode,
    status: number | null = null,
    providerCode: number | string | null = null,
    providerSubcode: number | null = null,
    retryAfterSeconds: number | null = null,
  ) {
    super(SAFE_MESSAGES[code]);
    this.name = "TrendsFetchError";
    this.code = code;
    this.status = status;
    this.providerCode = providerCode;
    this.providerSubcode = providerSubcode;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/** The fetch shape the layer needs. Global `fetch` is assignable to it. */
export type TrendsFetcher = (input: string, init: RequestInit) => Promise<Response>;

export interface ReadOnlyRequest {
  platform: TrendsPlatform;
  /** Absolute https URL on the platform host. Must not contain credentials in the query. */
  url: string;
  method?: "GET" | "POST";
  /** JSON body. Only for the allowed TikTok POST paths. */
  body?: Record<string, unknown>;
  /** OAuth access token. Sent only in the Authorization header. */
  token?: string;
  /** YouTube API key. Added as the `key` query parameter; scrubbed from every error. */
  apiKey?: string;
}

export interface ReadOnlyFetch {
  request(args: ReadOnlyRequest): Promise<Record<string, unknown>>;
}

const FORBIDDEN_QUERY_KEYS: ReadonlySet<string> = new Set([
  "access_token", "key", "client_secret", "refresh_token", "app_secret", "appsecret_proof",
]);
const TOKEN_PATTERN = /^[\x21-\x7e]{1,4096}$/;
const API_KEY_PATTERN = /^[A-Za-z0-9_-]{8,256}$/;
const MAX_RESPONSE_CHARS = 2_000_000;
const MAX_BODY_CHARS = 4096;

const block = (): TrendsFetchError => new TrendsFetchError("blocked_request");

// ---- Shared input validators (used by the platform clients) -----------------

/** `v24.0` style. Throws blocked_request otherwise. */
export function assertGraphVersion(version: string): string {
  if (typeof version !== "string" || !/^v\d{1,2}\.\d$/.test(version)) throw block();
  return version;
}

/** Numeric platform id (Meta user, media and page ids). */
export function assertNumericId(value: unknown): string {
  if (typeof value !== "string" || !/^\d{1,30}$/.test(value)) throw block();
  return value;
}

export function assertLimit(value: unknown, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) throw block();
  return value;
}

/** Cursor or page token received from a provider. Opaque, but limited to safe characters. */
export function assertOpaqueCursor(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_\-=+/.:]{1,512}$/.test(value)) throw block();
  return value;
}

// ---- Secret scrubbing -------------------------------------------------------

const SECRET_KEYS: ReadonlySet<string> = new Set(["access_token", "refresh_token", "client_secret"]);

/** Deep copy of provider JSON without token/secret properties. Call it before any value leaves a client. */
export function stripSecretKeys<T>(value: T, depth = 0): T {
  if (depth > 12 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(item => stripSecretKeys(item, depth + 1)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (SECRET_KEYS.has(key)) continue;
    out[key] = stripSecretKeys(item, depth + 1);
  }
  return out as T;
}

// ---- Provider error mapping --------------------------------------------------

interface ProviderFailure {
  code: number | string | null;
  subcode: number | null;
}

const YOUTUBE_REASONS: Readonly<Record<string, TrendsFetchErrorCode>> = Object.freeze({
  quotaExceeded: "rate_limited",
  rateLimitExceeded: "rate_limited",
  dailyLimitExceeded: "rate_limited",
  userRateLimitExceeded: "rate_limited",
  keyInvalid: "auth_invalid",
  authError: "auth_invalid",
  forbidden: "permission_denied",
  insufficientPermissions: "permission_denied",
  accessNotConfigured: "permission_denied",
  videoNotFound: "not_found",
  channelNotFound: "not_found",
  playlistNotFound: "not_found",
});

const TIKTOK_CODES: Readonly<Record<string, TrendsFetchErrorCode>> = Object.freeze({
  access_token_invalid: "auth_invalid",
  token_expired: "auth_invalid",
  scope_not_authorized: "permission_denied",
  scope_permission_missed: "permission_denied",
  permission_denied: "permission_denied",
  rate_limit_exceeded: "rate_limited",
  resource_not_found: "not_found",
  internal_error: "unavailable",
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Pull only numeric codes, a TikTok code slug or an allowlisted Google reason out of an error body. */
function extractProviderFailure(platform: TrendsPlatform, body: unknown): ProviderFailure {
  const none: ProviderFailure = { code: null, subcode: null };
  if (!isRecord(body) || !isRecord(body.error)) return none;
  const error = body.error;
  if (platform === "tiktok") {
    const code = error.code;
    return { code: typeof code === "string" && /^[a-z0-9_]{1,64}$/.test(code) ? code : null, subcode: null };
  }
  if (platform === "youtube") {
    const errors = error.errors;
    const reason = Array.isArray(errors) && isRecord(errors[0]) ? errors[0].reason : null;
    if (typeof reason === "string" && Object.hasOwn(YOUTUBE_REASONS, reason)) return { code: reason, subcode: null };
    return { code: Number.isInteger(error.code) ? (error.code as number) : null, subcode: null };
  }
  const code = Number.isInteger(error.code) ? (error.code as number) : null;
  const subcode = Number.isInteger(error.error_subcode) ? (error.error_subcode as number) : null;
  return { code, subcode };
}

function classifyByStatus(status: number): TrendsFetchErrorCode {
  if (status === 401) return "auth_invalid";
  if (status === 403) return "permission_denied";
  if (status === 429) return "rate_limited";
  if (status === 404) return "not_found";
  return "unavailable";
}

function classifyFailure(platform: TrendsPlatform, status: number, failure: ProviderFailure): TrendsFetchErrorCode {
  const { code, subcode } = failure;
  if (platform === "instagram" || platform === "facebook") {
    if (typeof code === "number") {
      if (code === 190) return "auth_invalid";
      if (code === 10 || (code >= 200 && code <= 299)) return "permission_denied";
      if (code === 4 || code === 17 || code === 32 || code === 613) return "rate_limited";
      if (code === 100 && subcode === 33) return "not_found";
    }
  } else if (platform === "tiktok") {
    if (typeof code === "string" && Object.hasOwn(TIKTOK_CODES, code)) return TIKTOK_CODES[code];
  } else if (typeof code === "string" && Object.hasOwn(YOUTUBE_REASONS, code)) {
    return YOUTUBE_REASONS[code];
  }
  return classifyByStatus(status);
}

// ---- Request validation -------------------------------------------------------

interface ValidatedTarget {
  url: URL;
  method: "GET" | "POST";
  bodyText: string | undefined;
  token: string | undefined;
}

function validateRequest(args: ReadOnlyRequest): ValidatedTarget {
  if (!args || typeof args !== "object") throw block();
  const host = Object.hasOwn(ALLOWED_HOSTS, args.platform) ? ALLOWED_HOSTS[args.platform] : null;
  if (!host || typeof args.url !== "string") throw block();

  let url: URL;
  try { url = new URL(args.url); } catch { throw block(); }
  if (url.protocol !== "https:" || url.hostname !== host) throw block();
  if (url.port !== "" || url.username !== "" || url.password !== "" || url.hash !== "") throw block();
  for (const key of url.searchParams.keys()) {
    if (FORBIDDEN_QUERY_KEYS.has(key.toLowerCase())) throw block();
  }

  const method = args.method ?? "GET";
  if (method !== "GET" && method !== "POST") throw block();
  let bodyText: string | undefined;
  if (method === "POST") {
    if (args.platform !== "tiktok" || !TIKTOK_POST_PATHS.includes(url.pathname)) throw block();
    if (!isRecord(args.body)) throw block();
    bodyText = JSON.stringify(args.body);
    if (bodyText.length > MAX_BODY_CHARS) throw block();
  } else if (args.body !== undefined) {
    throw block();
  }

  if (args.token !== undefined && (typeof args.token !== "string" || !TOKEN_PATTERN.test(args.token))) throw block();

  if (args.apiKey !== undefined) {
    if (args.platform !== "youtube" || typeof args.apiKey !== "string" || !API_KEY_PATTERN.test(args.apiKey)) throw block();
    if (args.token !== undefined) throw block();
    url.searchParams.set("key", args.apiKey);
  }

  return { url, method, bodyText, token: args.token };
}

/**
 * `Retry-After` as whole seconds: a delta in seconds or an HTTP date. Anything else, or a negative value, is null.
 * Clamped to one day. Only the number leaves this function, never the header text.
 */
export function parseRetryAfter(header: string | null | undefined, nowMs: number = Date.now()): number | null {
  if (typeof header !== "string") return null;
  const text = header.trim();
  if (/^\d{1,9}$/.test(text)) return Math.min(86_400, Number(text));
  if (text.length > 64 || !/[A-Za-z]/.test(text)) return null;
  const at = Date.parse(text);
  if (!Number.isFinite(at)) return null;
  return Math.min(86_400, Math.max(0, Math.ceil((at - nowMs) / 1000)));
}

async function readJson(response: Response): Promise<unknown> {
  let text: string;
  try { text = await response.text(); } catch { return null; }
  if (text.length > MAX_RESPONSE_CHARS) return null;
  try { return JSON.parse(text); } catch { return null; }
}

/**
 * Build a read-only requester around an injected fetcher. `timeoutMs` applies to each
 * request. The fetcher is the only way out; tests pass fakes, production passes `fetch`.
 */
export function createReadOnlyFetch(options: { fetcher: TrendsFetcher; timeoutMs?: number }): ReadOnlyFetch {
  const { fetcher } = options;
  const timeoutMs = options.timeoutMs ?? 15_000;
  if (typeof fetcher !== "function" || !Number.isFinite(timeoutMs) || timeoutMs < 1) {
    throw new TypeError("createReadOnlyFetch needs a fetcher and a positive timeout.");
  }

  return {
    async request(args: ReadOnlyRequest): Promise<Record<string, unknown>> {
      const target = validateRequest(args);
      const headers: Record<string, string> = { Accept: "application/json" };
      if (target.token) headers.Authorization = `Bearer ${target.token}`;
      if (target.bodyText !== undefined) headers["Content-Type"] = "application/json; charset=UTF-8";

      const init: RequestInit = {
        method: target.method,
        headers,
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
        ...(target.bodyText !== undefined ? { body: target.bodyText } : {}),
      };

      let response: Response;
      try {
        response = await fetcher(target.url.href, init);
      } catch {
        // Never keep the original error: it can carry the URL (and with it the API key).
        throw new TrendsFetchError("unavailable");
      }

      const body = await readJson(response);
      if (!response.ok) {
        const failure = extractProviderFailure(args.platform, body);
        const retryAfter = parseRetryAfter(response.headers?.get?.("retry-after"));
        throw new TrendsFetchError(classifyFailure(args.platform, response.status, failure), response.status, failure.code, failure.subcode, retryAfter);
      }
      if (!isRecord(body)) throw new TrendsFetchError("invalid_response", response.status);

      if (args.platform === "tiktok") {
        // TikTok reports failures in the envelope; only `error.code === "ok"` is success.
        const error = body.error;
        const code = isRecord(error) ? error.code : undefined;
        if (code !== "ok") {
          const failure = extractProviderFailure("tiktok", body);
          if (failure.code === null) throw new TrendsFetchError("invalid_response", response.status);
          throw new TrendsFetchError(classifyFailure("tiktok", response.status, failure), response.status, failure.code);
        }
      }
      return body;
    },
  };
}
