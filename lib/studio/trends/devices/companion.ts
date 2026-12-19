/**
 * Studio Trends phase 5 (subtask 2): the Mac companion's Trends browser capability. Pure. Shared by the companion (what it reports) and
 * the server (what it accepts), so the two cannot drift.
 *
 * The companion reports, in each heartbeat:
 *   trendsBrowser: { protocolVersion, operations, profile, profileId }
 * `protocolVersion` is an integer the companion and the server agree on. The server refuses local browser work for a Mac whose version is
 * missing or below MIN_TRENDS_BROWSER_PROTOCOL (`companion_update_required`). Raise the minimum only when the server needs behavior an older
 * companion cannot provide. Older companions keep working for every other job.
 */
export const TRENDS_BROWSER_PROTOCOL_VERSION = 1;
/** The oldest protocol the server accepts for `local_browser_*`. Passed to every lease open, renewal and Send to Trends. */
export const MIN_TRENDS_BROWSER_PROTOCOL = 1;
export const TRENDS_BROWSER_OPERATIONS = ["local_browser_share", "local_browser_read"] as const;
export type TrendsBrowserOperation = typeof TRENDS_BROWSER_OPERATIONS[number];
export const isTrendsBrowserOperation = (value: unknown): value is TrendsBrowserOperation =>
  typeof value === "string" && (TRENDS_BROWSER_OPERATIONS as readonly string[]).includes(value);

/** `ready`: the dedicated profile exists and has an identity. `missing`: the user has not opened it yet, or deleted it. */
export type TrendsBrowserProfileState = "ready" | "missing";
export interface TrendsBrowserCapability {
  protocolVersion: number;
  operations: TrendsBrowserOperation[];
  profile: TrendsBrowserProfileState;
  /** Random id kept inside the profile folder. Null when the profile is missing. */
  profileId: string | null;
}

const PROFILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isProfileId = (value: unknown): value is string => typeof value === "string" && PROFILE_ID.test(value);

/** What a companion reports for itself. Send to Trends needs no profile (it can send a URL). Reads need a ready profile. */
export function trendsBrowserCapability(profile: { state: TrendsBrowserProfileState; id: string | null }): TrendsBrowserCapability {
  const ready = profile.state === "ready" && isProfileId(profile.id);
  return {
    protocolVersion: TRENDS_BROWSER_PROTOCOL_VERSION,
    operations: ready ? ["local_browser_share", "local_browser_read"] : ["local_browser_share"],
    profile: ready ? "ready" : "missing",
    profileId: ready ? profile.id : null,
  };
}

/** The whitelist the server stores from a heartbeat. Anything unexpected is dropped, and a bad shape gives null. */
export function readTrendsBrowserCapability(value: unknown): TrendsBrowserCapability | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (!Number.isSafeInteger(v.protocolVersion) || (v.protocolVersion as number) < 1 || (v.protocolVersion as number) > 1000) return null;
  const operations = Array.isArray(v.operations) ? [...new Set(v.operations.filter(isTrendsBrowserOperation))] : [];
  const profile: TrendsBrowserProfileState = v.profile === "ready" && isProfileId(v.profileId) ? "ready" : "missing";
  return { protocolVersion: v.protocolVersion as number, operations, profile, profileId: profile === "ready" ? (v.profileId as string) : null };
}

/**
 * Whether a stored (already whitelisted) device report may do `operation` at `minimum`. The same rule as the SQL function
 * studio_trends_device_companion_denial: fail closed on a missing report, a low or missing version, or an operation the companion does not list.
 */
export function companionAllows(report: unknown, operation: TrendsBrowserOperation, minimum: number = MIN_TRENDS_BROWSER_PROTOCOL): boolean {
  const capability = readTrendsBrowserCapability(report && typeof report === "object" ? (report as Record<string, unknown>).trendsBrowser : null);
  return capability !== null && capability.protocolVersion >= minimum && capability.operations.includes(operation);
}
