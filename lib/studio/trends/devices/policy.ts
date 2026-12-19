/**
 * Studio Trends phase 5 (device consent): pure policy. No database, no environment, no network.
 *
 * Vocabulary, limits, destination rules, command parsing, typed denials and the summary the UI reads. The SQL functions in migration
 * 20261219303000_studio_trends_device_grants enforce the same rules again; this module gives them names and plain messages.
 */
import { z } from "zod";
import { TRENDS_PLATFORMS, type TrendsPlatform } from "../contract";

export const DEVICE_OPERATIONS = ["local_browser_share", "local_browser_read", "device_relay", "cloud_browser"] as const;
export type DeviceOperation = typeof DEVICE_OPERATIONS[number];
/** `ios` is deliberately absent: iPhone support is interactive sharing only and cannot carry routed traffic. */
export const DEVICE_KINDS = ["mac_companion", "android_relay"] as const;
export type DeviceKind = typeof DEVICE_KINDS[number];

/** Operations that move traffic or run a remote browser. They need the separate remote-execution verification. */
export const REMOTE_OPERATIONS: readonly DeviceOperation[] = ["device_relay", "cloud_browser"];
export const isRemoteOperation = (operation: DeviceOperation) => REMOTE_OPERATIONS.includes(operation);
export const isLocalOperation = (operation: DeviceOperation) => !isRemoteOperation(operation);
/** Which device kinds can carry an operation. */
export const operationKinds = (operation: DeviceOperation): readonly DeviceKind[] =>
  isRemoteOperation(operation) ? ["mac_companion", "android_relay"] : ["mac_companion"];

const MiB = 1024 * 1024;
export const GRANT_HARD_MAX = { bytes: 1024 * MiB, seconds: 7200, requests: 100_000 } as const;
/** Default per-lease ceilings by operation. A grant may lower them or raise them up to the hard maximum. */
export const OPERATION_LIMITS: Record<DeviceOperation, { bytes: number; seconds: number; requests: number }> = {
  local_browser_share: { bytes: 256 * 1024, seconds: 600, requests: 20 },
  local_browser_read: { bytes: 10 * MiB, seconds: 1800, requests: 300 },
  device_relay: { bytes: 50 * MiB, seconds: 1800, requests: 2000 },
  cloud_browser: { bytes: 100 * MiB, seconds: 3600, requests: 4000 },
};
export const LEASE_TTL = { default: 600, min: 60, max: 1800 } as const;
export const GRANT_DAYS = { default: 7, max: 30 } as const;
export const MAX_ACTIVE_LEASES = { perGrant: 3, perAccount: 6 } as const;

/**
 * Destination suffixes a routed operation may reach, by platform. A destination matches itself and its subdomains. This is the ceiling a
 * grant can name and the final list the relay enforces (subtask 3), together with the granted subset, at every stream. The Android app
 * embeds the same lists (TrendsRelayPolicy.kt); a test compares the two files. No private network, link-local, loopback or metadata
 * name can appear here or pass `destinationIssue`. Port 443 only. Nothing generic (no `google.com`, no `googlevideo.com`).
 *
 * Why each entry:
 *   instagram  instagram.com (pages, login)  cdninstagram.com (images)  fbcdn.net (Instagram media is also served from fbcdn hosts)
 *   facebook   facebook.com (pages, login)  fbcdn.net (static files and images)
 *   tiktok     tiktok.com (pages, login)  tiktokcdn.com and tiktokcdn-us.com (static files, images)  ttwstatic.com (login and page assets)
 *   youtube    youtube.com (pages)  ytimg.com (thumbnails)  accounts.google.com (the Google sign-in page, one exact host, not google.com)
 *              gstatic.com (sign-in page assets)  ggpht.com and yt3.googleusercontent.com (channel pictures)
 *              Left out on purpose: googlevideo.com. The relay carries pages and sign-in, never video downloads (YouTube's developer policies).
 * A page that needs another host fails closed. Add a host only after a real-device check shows it is required and safe.
 */
export const PLATFORM_DESTINATIONS: Record<TrendsPlatform, readonly string[]> = {
  instagram: ["instagram.com", "cdninstagram.com", "fbcdn.net"],
  facebook: ["facebook.com", "fbcdn.net"],
  tiktok: ["tiktok.com", "tiktokcdn.com", "tiktokcdn-us.com", "ttwstatic.com"],
  youtube: ["youtube.com", "ytimg.com", "accounts.google.com", "gstatic.com", "ggpht.com", "yt3.googleusercontent.com"],
};

const HOST = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const RESERVED_SUFFIX = /\.(local|localhost|internal|lan|home|corp|test|invalid|example|onion|arpa)$/;
const RESERVED_HOSTS = new Set(["metadata.google.internal", "metadata.goog"]);

/** Null when `value` is a registrable host suffix a grant may name. Mirrors the SQL check. */
export function destinationIssue(value: string): "malformed" | "reserved" | null {
  if (typeof value !== "string" || value.length > 253 || !HOST.test(value)) return "malformed";
  if (RESERVED_SUFFIX.test(value) || RESERVED_HOSTS.has(value)) return "reserved";
  return null;
}
const within = (host: string, suffix: string) => host === suffix || host.endsWith(`.${suffix}`);
export const allowedDestinations = (platforms: readonly TrendsPlatform[]): string[] => [...new Set(platforms.flatMap(p => PLATFORM_DESTINATIONS[p]))];
/** Every requested destination must sit inside a suffix of a selected platform. */
export function destinationsOutsidePlatforms(destinations: readonly string[], platforms: readonly TrendsPlatform[]): string[] {
  const allowed = allowedDestinations(platforms);
  return destinations.filter(d => !allowed.some(a => within(d, a)));
}

// ---- Denials ---------------------------------------------------------------------------------------------------------------

export type DeviceDenialCode =
  | "devices_disabled" | "operation_disabled" | "trends_disabled" | "remote_execution_unverified"
  | "not_member" | "role_required" | "impersonating" | "wrong_realm" | "not_owner" | "device_not_owned"
  | "device_unsupported" | "device_offline" | "grant_not_found" | "grant_exists" | "grant_expired" | "grant_revoked"
  | "version_stale" | "limit_reached" | "platform_not_granted" | "destination_not_allowed" | "session_in_use"
  | "lease_not_found" | "lease_stopped" | "lease_expired" | "connection_unavailable" | "device_unauthorized" | "companion_update_required"
  | "invalid_link" | "not_permitted" | "browser_access_required" | "invalid_request" | "unavailable";

const DENIALS: Record<DeviceDenialCode, { status: number; message: string }> = {
  devices_disabled: { status: 403, message: "Device access is not turned on for this Location. Ask the Studio operator to enable it." },
  operation_disabled: { status: 403, message: "This kind of device work is not turned on yet." },
  trends_disabled: { status: 403, message: "Turn on Trends for this Location first." },
  remote_execution_unverified: { status: 409, message: "Remote browsing and routing are not verified yet. Use Send to Trends or the local browser on your Mac." },
  not_member: { status: 403, message: "You need to be a member of this Location." },
  role_required: { status: 403, message: "Only a Location admin can do this." },
  impersonating: { status: 403, message: "Device access cannot be changed while you view as another person." },
  wrong_realm: { status: 403, message: "This Location belongs to the other app. Switch to the right Location." },
  not_owner: { status: 403, message: "Only the person who gave this permission can use it. A Location admin can stop or revoke it." },
  device_not_owned: { status: 403, message: "This device was paired by someone else. Only that person can use it here." },
  device_unsupported: { status: 409, message: "This device cannot do this work. Choose a paired Mac or a paired Android phone." },
  device_offline: { status: 409, message: "The device is offline. Open Studio on the Mac or reconnect the phone, then try again." },
  grant_not_found: { status: 404, message: "This permission no longer exists. Reload and try again." },
  grant_exists: { status: 409, message: "A permission for this device and work already exists. Revoke it first to change it." },
  grant_expired: { status: 409, message: "This permission has expired. Give it again." },
  grant_revoked: { status: 409, message: "This permission was revoked. Give it again to continue." },
  version_stale: { status: 409, message: "This permission changed. Reload and try again." },
  limit_reached: { status: 429, message: "A usage limit was reached. Start new work to continue." },
  platform_not_granted: { status: 403, message: "This permission does not cover that platform." },
  destination_not_allowed: { status: 400, message: "A destination is outside the platforms you selected." },
  session_in_use: { status: 409, message: "This work already runs under another permission." },
  lease_not_found: { status: 404, message: "This session no longer exists." },
  lease_stopped: { status: 409, message: "This session was stopped. Start new work to continue." },
  lease_expired: { status: 409, message: "This session timed out. Start new work to continue." },
  connection_unavailable: { status: 409, message: "The linked account connection changed or was removed. Reconnect it and give the permission again." },
  device_unauthorized: { status: 401, message: "This device is not paired or was revoked. Pair it again in Settings." },
  companion_update_required: { status: 409, message: "Update the Studio companion on this Mac, then try again." },
  invalid_link: { status: 400, message: "Send a public link to a post or profile on a supported platform." },
  not_permitted: { status: 403, message: "This browser read is not permitted for this platform and field." },
  browser_access_required: { status: 403, message: "The platform requires sign-in, consent or a security check. The cloud browser stopped." },
  invalid_request: { status: 400, message: "Check the details and try again." },
  unavailable: { status: 503, message: "Device access could not finish this request. Try again later." },
};
export const DENIAL_CODES = Object.keys(DENIALS) as DeviceDenialCode[];
export const isDenialCode = (value: unknown): value is DeviceDenialCode => typeof value === "string" && value in DENIALS;

export interface DeviceFailure {
  code: DeviceDenialCode;
  message: string;
  status: number;
  /** Extra facts a caller can use: the current grant version, the grant that blocks a create, the reason a device is offline. */
  detail?: Record<string, unknown>;
}
export function deviceFailure(code: DeviceDenialCode, detail?: Record<string, unknown>): DeviceFailure {
  const { status, message } = DENIALS[code];
  return { code, message, status, ...(detail && Object.keys(detail).length ? { detail } : {}) };
}
/** Why a device is offline, in a sentence. The SQL `why` codes. */
export const OFFLINE_WHY: Record<string, string> = {
  no_heartbeat: "The Studio app on this Mac has not checked in for a while.",
  paused: "This Mac is paused in Settings.",
  draining: "Studio is closing on this Mac.",
  tunnel_offline: "The phone's network link is offline.",
  no_tunnel: "The phone has no network link assigned yet.",
  revoked: "This device was disconnected.",
  not_found: "This device was not found.",
  unsupported_platform: "This phone type cannot route Studio traffic.",
  ok: "Online.",
};

// ---- Values and commands -----------------------------------------------------------------------------------------------------

const uuid = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const platform = z.enum(TRENDS_PLATFORMS);
const platforms = z.array(platform).min(1).max(4).refine(list => new Set(list).size === list.length, "duplicate platform");
const destinations = z.array(z.string().max(253)).max(20);
const deviceId = z.string().regex(/^[A-Za-z0-9_-]{8,64}$/);
const sessionId = z.string().regex(/^[A-Za-z0-9:_.-]{8,120}$/);
const isoTime = z.string().max(40).refine(value => !Number.isNaN(Date.parse(value)), "not a time");
const limits = z.object({
  bytes: z.number().int().min(1).max(GRANT_HARD_MAX.bytes).optional(),
  seconds: z.number().int().min(60).max(GRANT_HARD_MAX.seconds).optional(),
  requests: z.number().int().min(1).max(GRANT_HARD_MAX.requests).optional(),
}).strict();
const usage = { bytes: z.number().int().min(0).max(1024 * MiB).optional(), requests: z.number().int().min(0).max(100_000).optional() };

const commandUnion = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"), operation: z.enum(DEVICE_OPERATIONS), deviceKind: z.enum(DEVICE_KINDS), deviceId,
    platforms, destinations: destinations.optional(), connectionId: z.string().min(5).max(255).nullable().optional(),
    expiresAt: isoTime.optional(), limits: limits.optional(),
  }).strict(),
  z.object({ action: z.literal("update"), grantId: uuid, expectedVersion: version, platforms, destinations: destinations.optional(), expiresAt: isoTime }).strict(),
  z.object({ action: z.literal("revoke"), grantId: uuid, expectedVersion: version.optional() }).strict(),
  z.object({ action: z.literal("open_lease"), grantId: uuid, expectedVersion: version, sessionId, platform, ttlSeconds: z.number().int().min(LEASE_TTL.min).max(LEASE_TTL.max).optional() }).strict(),
  z.object({ action: z.literal("renew_lease"), leaseId: uuid, ...usage }).strict(),
  z.object({ action: z.literal("stop_lease"), leaseId: uuid, ended: z.boolean().optional(), ...usage }).strict(),
  z.object({ action: z.literal("stop_all"), deviceKind: z.enum(DEVICE_KINDS).optional(), deviceId: deviceId.optional() }).strict(),
]);
export const deviceCommandSchema = commandUnion.refine(
  value => value.action !== "stop_all" || (value.deviceKind === undefined) === (value.deviceId === undefined), "name both the device kind and id, or neither");
export type DeviceCommand = z.infer<typeof deviceCommandSchema>;

/** Body of the Mac's own renew and stop calls (device token, no user session). */
export const deviceLeaseSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("renew"), leaseId: uuid, ...usage }).strict(),
  z.object({ action: z.literal("stop"), leaseId: uuid }).strict(),
]);
export type DeviceLeaseCommand = z.infer<typeof deviceLeaseSchema>;

/** Body of the Mac's request for a relay tunnel token (device token, no user session): the one lease it wants to carry. */
export const deviceRelayTokenSchema = z.object({ leaseId: uuid }).strict();
export type DeviceRelayTokenCommand = z.infer<typeof deviceRelayTokenSchema>;

/**
 * Body of the Mac's Send to Trends call (device token, no user session). One URL and an idempotency key. Unknown fields, such as a
 * Location, an app or an account a client might add, are dropped: the server takes those from the device and its grant.
 */
export const deviceShareSchema = z.object({ url: z.string().min(1).max(2048), requestKey: uuid });
export type DeviceShareCommand = z.infer<typeof deviceShareSchema>;

export const readScope = (value: string | null): "mine" | "location" => value === "location" ? "location" : "mine";

export interface GrantInput {
  operation: DeviceOperation;
  platforms: TrendsPlatform[];
  destinations: string[];
  expiresAt: Date;
  limits: { bytes: number; seconds: number; requests: number };
}
/**
 * Fills defaults and validates a create. Expiry is explicit or seven days, never past 30. Destinations default to the selected
 * platforms' own hosts for routed work and must be empty for local work. Returns a denial instead of throwing.
 */
export function buildGrantInput(
  command: Pick<Extract<DeviceCommand, { action: "create" }>, "operation" | "deviceKind" | "platforms" | "destinations" | "expiresAt" | "limits">,
  now: Date,
): { ok: true; input: GrantInput } | { ok: false; error: DeviceFailure } {
  if (!operationKinds(command.operation).includes(command.deviceKind)) return { ok: false, error: deviceFailure("device_unsupported") };
  const expiry = grantExpiry(command.expiresAt, now);
  if (!expiry.ok) return expiry;
  const destinationList = resolveDestinations(command.operation, command.platforms, command.destinations);
  if (!destinationList.ok) return destinationList;
  const defaults = OPERATION_LIMITS[command.operation];
  return { ok: true, input: {
    operation: command.operation, platforms: [...command.platforms], destinations: destinationList.destinations, expiresAt: expiry.at,
    limits: { bytes: command.limits?.bytes ?? defaults.bytes, seconds: command.limits?.seconds ?? defaults.seconds, requests: command.limits?.requests ?? defaults.requests },
  } };
}
export function grantExpiry(requested: string | undefined, now: Date): { ok: true; at: Date } | { ok: false; error: DeviceFailure } {
  const at = requested === undefined ? new Date(now.getTime() + GRANT_DAYS.default * 86_400_000) : new Date(requested);
  if (Number.isNaN(at.getTime()) || at.getTime() <= now.getTime() + 60_000 || at.getTime() > now.getTime() + GRANT_DAYS.max * 86_400_000) {
    return { ok: false, error: deviceFailure("invalid_request", { field: "expiresAt", maxDays: GRANT_DAYS.max }) };
  }
  return { ok: true, at };
}
export function resolveDestinations(
  operation: DeviceOperation, platformList: readonly TrendsPlatform[], requested: readonly string[] | undefined,
): { ok: true; destinations: string[] } | { ok: false; error: DeviceFailure } {
  if (isLocalOperation(operation)) {
    return requested && requested.length ? { ok: false, error: deviceFailure("invalid_request", { field: "destinations" }) } : { ok: true, destinations: [] };
  }
  const list = [...new Set(requested && requested.length ? requested : allowedDestinations(platformList))];
  if (list.some(d => destinationIssue(d) !== null)) return { ok: false, error: deviceFailure("invalid_request", { field: "destinations" }) };
  if (destinationsOutsidePlatforms(list, platformList).length) return { ok: false, error: deviceFailure("destination_not_allowed") };
  return { ok: true, destinations: list };
}

// ---- Views and the summary --------------------------------------------------------------------------------------------------

export interface LeaseView {
  id: string; grantId: string; operation: DeviceOperation; platform: TrendsPlatform; deviceKind: DeviceKind; deviceId: string; sessionId: string;
  grantVersion: number; ttlSeconds: number; openedAt: string; lastRenewedAt: string; expiresAt: string; renewCount: number;
  stoppedAt: string | null; stopReason: string | null;
  usage: { bytes: number; seconds: number; requests: number }; limits: { bytes: number; seconds: number; requests: number };
}
export interface GrantView {
  id: string; app: "estio" | "substo"; connectionId: string | null; deviceKind: DeviceKind; deviceId: string; operation: DeviceOperation;
  platforms: TrendsPlatform[]; destinations: string[]; limits: { bytes: number; seconds: number; requests: number };
  version: number; createdAt: string; expiresAt: string; revokedAt: string | null; revokeReason: string | null;
  status: "active" | "expired" | "revoked"; mine: boolean;
  device: { label: string | null; found: boolean; supported: boolean; online: boolean; why: string };
  leases: LeaseView[];
}
export interface GrantList { role: "ADMIN" | "MEMBER"; trendsEnabled: boolean; grants: GrantView[] }

export interface DeviceSwitches {
  devices: boolean;
  operations: Record<DeviceOperation, boolean>;
  remoteExecutionVerified: boolean;
}
export interface RouteView {
  operation: DeviceOperation;
  grantId: string;
  deviceKind: DeviceKind;
  deviceLabel: string;
  online: boolean;
  status: "ready" | "offline" | "off" | "blocked";
  /** Why it is not ready, in a sentence. Null when ready. */
  reason: string | null;
  platforms: TrendsPlatform[];
  expiresAt: string;
  activeLeases: number;
}
export interface DeviceSummary {
  /** Trends is on for the Location and the device switches allow work. */
  available: boolean;
  switches: DeviceSwitches;
  interactivePlatforms?: TrendsPlatform[];
  canManage: boolean;
  grants: GrantView[];
  /** The selected route for each operation: the newest active grant of the signed-in account. */
  routes: RouteView[];
  activeLeases: LeaseView[];
  /** Current usage across active leases of the signed-in account, against their limits. */
  usage: { bytes: number; seconds: number; requests: number; limitBytes: number; limitSeconds: number; limitRequests: number };
}

export function buildSummary(list: GrantList, switches: DeviceSwitches): DeviceSummary {
  const mine = list.grants.filter(g => g.mine);
  const routes: RouteView[] = [];
  for (const operation of DEVICE_OPERATIONS) {
    const grant = mine.filter(g => g.operation === operation && g.status === "active")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (!grant) continue;
    const off = !switches.devices || (operation !== "local_browser_share" && !switches.operations[operation]);
    const unverified = isRemoteOperation(operation) && !switches.remoteExecutionVerified;
    const status: RouteView["status"] = off ? "off" : unverified ? "blocked" : grant.device.online ? "ready" : "offline";
    routes.push({
      operation, grantId: grant.id, deviceKind: grant.deviceKind, deviceLabel: grant.device.label ?? "Unknown device", online: grant.device.online, status,
      reason: status === "ready" ? null : status === "off" ? deviceFailure(!switches.devices ? "devices_disabled" : "operation_disabled").message
        : status === "blocked" ? deviceFailure("remote_execution_unverified").message : OFFLINE_WHY[grant.device.why] ?? deviceFailure("device_offline").message,
      platforms: grant.platforms, expiresAt: grant.expiresAt, activeLeases: grant.leases.length,
    });
  }
  const activeLeases = mine.flatMap(g => g.leases);
  const sum = <K extends "bytes" | "seconds" | "requests">(key: K, from: "usage" | "limits") => activeLeases.reduce((total, l) => total + l[from][key], 0);
  return {
    available: list.trendsEnabled && switches.devices, switches, canManage: list.role === "ADMIN", grants: list.grants, routes, activeLeases,
    usage: { bytes: sum("bytes", "usage"), seconds: sum("seconds", "usage"), requests: sum("requests", "usage"),
      limitBytes: sum("bytes", "limits"), limitSeconds: sum("seconds", "limits"), limitRequests: sum("requests", "limits") },
  };
}
