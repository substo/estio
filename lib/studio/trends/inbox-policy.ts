/**
 * Studio Trends phase 2: inbox policy. Pure: filters, cursor, limit and error mapping.
 *
 * Database codes (SQLSTATE) and the phase 1 link reasons become one plain `TrendsFailure`
 * with a status, a stable code and a message a person can act on.
 */
import { TRENDS_PLATFORMS, type TrendsPlatform } from "./contract";

export const INBOX_STATE_FILTERS = ["new", "shortlisted", "dismissed", "imported", "all"] as const;
export type InboxStateFilter = typeof INBOX_STATE_FILTERS[number];
export const INBOX_SINCE = ["24h", "7d", "30d"] as const;
export type InboxSince = typeof INBOX_SINCE[number];
export const INBOX_SINCE_HOURS: Record<InboxSince, number> = { "24h": 24, "7d": 24 * 7, "30d": 24 * 30 };

export const DEFAULT_INBOX_LIMIT = 24;
export const MAX_INBOX_LIMIT = 50;
const TEXT_MAX = 80;
const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface InboxFilters {
  state: InboxStateFilter;
  platform: TrendsPlatform | null;
  /** Creator search, at most 80 characters. */
  q: string | null;
  since: InboxSince | null;
  topic: string | null;
  language: string | null;
  market: string | null;
}

export const DEFAULT_INBOX_FILTERS: InboxFilters = { state: "new", platform: null, q: null, since: null, topic: null, language: null, market: null };

type RawValue = string | string[] | null | undefined;
export type RawFilters = Record<string, RawValue> | URLSearchParams;

const pick = (raw: RawFilters, key: string): string => {
  const value = raw instanceof URLSearchParams ? raw.get(key) : raw[key];
  const one = Array.isArray(value) ? value[0] : value;
  return typeof one === "string" ? one : "";
};
// Control characters never belong in a filter. Whitespace runs collapse to one space.
const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();

/** Unknown or invalid values fall back to the default (no filter). They never throw. */
export function parseInboxFilters(raw: RawFilters): InboxFilters {
  const state = pick(raw, "state").trim().toLowerCase();
  const platform = pick(raw, "platform").trim().toLowerCase();
  const since = pick(raw, "since").trim().toLowerCase();
  const q = clean(pick(raw, "q")).slice(0, TEXT_MAX).trim();
  const text = (key: string) => { const value = clean(pick(raw, key)); return value && value.length <= TEXT_MAX ? value : null; };
  const language = pick(raw, "language").trim();
  return {
    state: (INBOX_STATE_FILTERS as readonly string[]).includes(state) ? (state as InboxStateFilter) : "new",
    platform: (TRENDS_PLATFORMS as readonly string[]).includes(platform) ? (platform as TrendsPlatform) : null,
    q: q || null,
    since: (INBOX_SINCE as readonly string[]).includes(since) ? (since as InboxSince) : null,
    topic: text("topic"),
    language: LANGUAGE.test(language) ? language : null,
    market: text("market"),
  };
}

/** The filters as query parameters, leaving defaults out. */
export function inboxFilterParams(filters: InboxFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.state !== "new") params.set("state", filters.state);
  if (filters.platform) params.set("platform", filters.platform);
  if (filters.q) params.set("q", filters.q);
  if (filters.since) params.set("since", filters.since);
  if (filters.topic) params.set("topic", filters.topic);
  if (filters.language) params.set("language", filters.language);
  if (filters.market) params.set("market", filters.market);
  return params;
}

export function clampInboxLimit(raw: unknown): number {
  const value = typeof raw === "number" ? raw : typeof raw === "string" && /^\d{1,6}$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(value)) return DEFAULT_INBOX_LIMIT;
  return Math.min(MAX_INBOX_LIMIT, Math.max(1, Math.trunc(value)));
}

/**
 * Keyset position. `t` is the contender's created_at exactly as PostgreSQL printed it (`created_at::text`),
 * so microseconds survive. SQL compares it with `::timestamptz`.
 */
export interface InboxCursor { t: string; id: string }
const CURSOR_TIME = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;
const CURSOR_MAX = 256;

export function encodeInboxCursor(cursor: InboxCursor): string {
  return Buffer.from(JSON.stringify({ t: cursor.t, id: cursor.id }), "utf8").toString("base64url");
}

/** Anything invalid is null: the caller then serves the first page. */
export function decodeInboxCursor(raw: unknown): InboxCursor | null {
  if (typeof raw !== "string" || !raw || raw.length > CURSOR_MAX || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    const value: unknown = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const { t, id, ...rest } = value as Record<string, unknown>;
    if (Object.keys(rest).length || typeof t !== "string" || typeof id !== "string") return null;
    return CURSOR_TIME.test(t) && UUID.test(id) ? { t, id: id.toLowerCase() } : null;
  } catch { return null; }
}

export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

// ---- Errors -------------------------------------------------------------------------------------------------

export type TrendsFailureCode =
  | "not_member" | "admin_required" | "trends_disabled" | "trends_unavailable" | "conflict" | "not_found" | "request_key_reused"
  | "invalid_request" | "invalid_link" | "confirm_destination" | "not_permitted" | "forbidden" | "unavailable";

export interface TrendsFailure {
  status: number;
  code: TrendsFailureCode;
  message: string;
  /** For `invalid_link`: the phase 1 reason. */
  linkReason?: string;
  /** For `conflict`: the current state, so a client can show it without another request. */
  current?: { version: number; state?: string; enabled?: boolean };
}

export type TrendsStoreOperation = "settings" | "submit" | "decide" | "import" | "seen" | "read";

export const CONFLICT_MESSAGE = "A teammate changed this. The latest state is shown.";

export const failure = (status: number, code: TrendsFailureCode, message: string, linkReason?: string): TrendsFailure =>
  linkReason ? { status, code, message, linkReason } : { status, code, message };

const sqlState = (error: unknown): string | null => {
  const direct = (error as { code?: unknown } | null)?.code;
  const meta = (error as { meta?: { code?: unknown } } | null)?.meta?.code;
  const value = typeof direct === "string" ? direct : typeof meta === "string" ? meta : null;
  return value && /^[0-9A-Z]{5}$/.test(value) ? value : null;
};

/** Map a database error (SQLSTATE from the Trends functions) to a failure. Unknown errors are 503, with no database text. */
export function mapTrendsStoreError(error: unknown, operation: TrendsStoreOperation): TrendsFailure {
  switch (sqlState(error)) {
    case "42501":
      return operation === "settings"
        ? failure(403, "admin_required", "Only a Location admin can turn Trends on or off.")
        : failure(403, "not_member", "You are not a member of this Location.");
    case "55000": return failure(403, "trends_disabled", "Trends is turned off for this Location.");
    case "40001": return failure(409, "conflict", CONFLICT_MESSAGE);
    case "23505": return failure(409, "request_key_reused", "This request was already used for a different link. Reload and try again.");
    case "P0002": return failure(404, "not_found", "This link is not in the Trends inbox.");
    case "22023": return failure(400, "invalid_request", "Check the details and try again.");
    default: return failure(503, "unavailable", "Trends could not finish this request. Try again later.");
  }
}

export const LINK_MESSAGES: Record<string, string> = {
  invalid_url: "Paste a full https link. Links with a password or a port are not accepted.",
  unsupported_platform: "Trends accepts links from Instagram, TikTok, Facebook and YouTube.",
  not_a_post_or_profile: "This link is not a post or a profile. Paste the link to one post or one profile.",
};

/** Map the phase 1 manual-link refusal (a link reason or a policy deny reason) to a failure. */
export function mapLinkRefusal(reason: string): TrendsFailure {
  if (Object.hasOwn(LINK_MESSAGES, reason)) return failure(400, "invalid_link", LINK_MESSAGES[reason], reason);
  switch (reason) {
    case "feature_disabled": return failure(403, "trends_disabled", "Trends is turned off for this Location.");
    case "not_member": case "role_required": case "cross_app":
      return failure(403, "not_member", "You are not a member of this Location.");
    case "invalid_request": return failure(503, "unavailable", "Trends could not check your access. Try again later.");
    default: return failure(403, "not_permitted", "Trends cannot add this link.");
  }
}
