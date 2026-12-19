/**
 * Studio Trends phase 5: the device consent store. Principal-based, so the Mac browser, relay, cloud browser and processing code can call
 * it with the account a job belongs to, and the session service can call it with the signed-in account. Not "server-only" so tests inject a
 * database. Every method calls one SQL function (migration 20261219303000_studio_trends_device_grants), which fences membership, realm,
 * ownership, the Trends switch, the device and the grant version again.
 *
 * The switches (switches.ts) are applied here: a create or update for an operation that is switched off is refused, and a lease
 * open or renewal passes the operations the switches allow now, so the SQL refuses (and a renewal stops) the rest. A stop and a revoke
 * never depend on a switch.
 *
 * Expected failures are returned as `{ ok: false, error }` with a typed code. Nothing is thrown for a denial.
 */
import { StudioDbError, type StudioDb } from "../../db";
import type { TrendsApp, TrendsPlatform } from "../contract";
import {
  DEVICE_OPERATIONS, deviceFailure, isDenialCode, type DeviceFailure, type DeviceKind, type DeviceOperation, type GrantInput, type GrantList,
  type GrantView, type LeaseView, LEASE_TTL,
} from "./policy";
import { MIN_TRENDS_BROWSER_PROTOCOL } from "./companion";
import { MIN_ANDROID_TRENDS_RELAY_VERSION, MIN_TRENDS_RELAY_PROTOCOL } from "./relay-policy";
import { deviceSwitches, interactiveBrowserPlatforms, operationDenial, remoteVerified } from "./switches";

export interface Principal { app: TrendsApp; locationId: string; userId: string }
export type StoreResult<T> = { ok: true; data: T } | { ok: false; error: DeviceFailure };
const ok = <T>(data: T): StoreResult<T> => ({ ok: true, data });
const failed = (error: DeviceFailure): { ok: false; error: DeviceFailure } => ({ ok: false, error });

/** What the SQL returns for a grant or lease before the read adds the account, device and lease views. */
export type GrantRecord = Omit<GrantView, "mine" | "device" | "leases">;
export interface UsageReport { bytes?: number; requests?: number }

type SqlOutcome<T> = ({ ok: true } & T) | { ok: false; reason: string; [key: string]: unknown };

export interface DeviceStoreDeps {
  db: Pick<StudioDb, "call">;
  env?: Record<string, string | undefined>;
  /** The oldest Mac companion protocol accepted for local browser work. Defaults to MIN_TRENDS_BROWSER_PROTOCOL. */
  minCompanionProtocol?: number;
  /** The oldest Mac relay protocol and Android app version accepted for `device_relay`. Defaults to the relay-policy constants. */
  minRelayProtocol?: number;
  minAndroidRelayVersion?: string;
}

/** What the SQL fence tells the gateway about a relay lease that is usable right now. */
export interface RelayLeaseCheck {
  principal: { app: TrendsApp; locationId: string; userId: string };
  lease: LeaseView;
  grant: { id: string; version: number; platforms: TrendsPlatform[]; destinations: string[]; expiresAt: string; connectionId?: string | null };
  platform: TrendsPlatform;
  serverNow: string;
  cloudTargetHost?: string | null;
  cloudInteractive?: boolean;
  cloudConnectionVersion?: string | null;
}

/** What the SQL tells a paired Mac about its own Send to Trends grant. */
export interface ShareGrant { grantId: string; version: number; ownerUserId: string; locationId: string; deviceId: string; platforms: TrendsPlatform[]; limitRequests: number }
/** The validated link a Mac sends. Produced by parseTrendsLink; the evidence id by the Phase 1 authority. */
export interface ShareLink {
  platform: TrendsPlatform; linkKind: "post" | "profile" | "short_link"; externalId: string | null; canonicalUrl: string; format: string; author: string | null; evidenceId: string;
}

/** SQLSTATE → denial. The database message text is never used. */
export function sqlDenial(error: unknown, forbidden: "not_member" | "device_unauthorized" = "not_member"): DeviceFailure {
  const code = error instanceof StudioDbError ? error.code : null;
  if (code === "42501") return deviceFailure(forbidden);
  if (code === "22023") return deviceFailure("invalid_request");
  if (code === "40001" || code === "40P01") return deviceFailure("version_stale");
  return deviceFailure("unavailable");
}
function outcome<T extends object>(result: SqlOutcome<T> | null | undefined): StoreResult<T> {
  if (!result || typeof result !== "object" || typeof (result as { ok?: unknown }).ok !== "boolean") return failed(deviceFailure("unavailable"));
  if (result.ok) return ok(result as unknown as T);
  const { ok: _ok, reason, ...detail } = result;
  const code = isDenialCode(reason) ? reason : "unavailable";
  return failed(deviceFailure(code, detail));
}
const allowedOperations = (locationId: string, env: Record<string, string | undefined>): DeviceOperation[] => {
  const switches = deviceSwitches(locationId, env);
  return DEVICE_OPERATIONS.filter(operation => switches.operations[operation]);
};

export function createDeviceStore(deps: DeviceStoreDeps) {
  const { db } = deps;
  const env = () => deps.env ?? process.env;
  const minProtocol = () => deps.minCompanionProtocol ?? MIN_TRENDS_BROWSER_PROTOCOL;
  const relayMin = () => ({ p_min_relay_protocol: deps.minRelayProtocol ?? MIN_TRENDS_RELAY_PROTOCOL, p_min_android_relay_version: deps.minAndroidRelayVersion ?? MIN_ANDROID_TRENDS_RELAY_VERSION });
  const who = (p: Principal) => ({ p_location_id: p.locationId, p_app: p.app, p_user: p.userId });
  async function call<T extends object>(fn: string, args: Record<string, unknown>, forbidden: "not_member" | "device_unauthorized" = "not_member"): Promise<StoreResult<T>> {
    try { return outcome(await db.call<SqlOutcome<T>>(fn, args)); } catch (error) { return failed(sqlDenial(error, forbidden)); }
  }

  return {
    /** The caller's grants (`mine`), or every grant in the Location (`location`, a Location admin). Works while Trends is off. */
    listGrants: (p: Principal, scope: "mine" | "location") =>
      call<GrantList>("studio_trends_device_grants_list", { ...who(p), p_scope: scope }),

    createGrant(p: Principal, input: { deviceKind: DeviceKind; deviceId: string; connectionId: string | null; grant: GrantInput }) {
      const denied = operationDenial(input.grant.operation, p.locationId, env());
      if (denied) return Promise.resolve(failed(denied));
      return call<{ grant: GrantRecord }>("studio_trends_device_grant_create", {
        ...who(p), p_connection_id: input.connectionId, p_device_kind: input.deviceKind, p_device_id: input.deviceId, p_operation: input.grant.operation,
        p_platforms: input.grant.platforms, p_destinations: input.grant.destinations, p_expires_at: input.grant.expiresAt.toISOString(),
        p_limit_bytes: input.grant.limits.bytes, p_limit_seconds: input.grant.limits.seconds, p_limit_requests: input.grant.limits.requests,
      });
    },

    /** The operation is not known before the SQL runs, so the caller passes it from a prior read. */
    updateGrant(p: Principal, input: { grantId: string; expectedVersion: number; operation: DeviceOperation; platforms: TrendsPlatform[]; destinations: string[]; expiresAt: Date }) {
      const denied = operationDenial(input.operation, p.locationId, env());
      if (denied) return Promise.resolve(failed(denied));
      return call<{ grant: GrantRecord }>("studio_trends_device_grant_update", {
        ...who(p), p_grant_id: input.grantId, p_expected_version: input.expectedVersion, p_platforms: input.platforms,
        p_destinations: input.destinations, p_expires_at: input.expiresAt.toISOString(),
      });
    },

    /** Never depends on a switch. Stops the grant's leases in the same transaction. */
    revokeGrant: (p: Principal, input: { grantId: string; expectedVersion?: number | null }) =>
      call<{ changed: boolean; stoppedLeases: number; grant: GrantRecord }>("studio_trends_device_grant_revoke", {
        ...who(p), p_grant_id: input.grantId, p_expected_version: input.expectedVersion ?? null,
      }),

    /**
     * Opens (or, for the same session on the same grant, returns) a lease. Needs an active, unexpired grant of this account at the
     * expected version, an online device, current membership, the operation's switch and, for relay and cloud work, verified remote execution.
     */
    openLease: (p: Principal, input: { grantId: string; expectedVersion: number; sessionId: string; platform: TrendsPlatform; ttlSeconds?: number }) =>
      call<{ reused: boolean; lease: LeaseView }>("studio_trends_device_lease_open", {
        ...who(p), p_grant_id: input.grantId, p_expected_version: input.expectedVersion, p_session_id: input.sessionId, p_platform: input.platform,
        p_ttl_seconds: input.ttlSeconds ?? LEASE_TTL.default, p_remote_verified: remoteVerified(env()), p_allowed_operations: allowedOperations(p.locationId, env()),
        p_min_companion_protocol: minProtocol(), ...relayMin(),
      }),

    /** Heartbeat and usage. Re-checks everything; a failed check stops the lease and says why. Bytes and requests are what the caller moved since the last call. */
    renewLease: (p: Principal, input: { leaseId: string } & UsageReport) =>
      call<{ lease: LeaseView }>("studio_trends_device_lease_renew", {
        ...who(p), p_lease_id: input.leaseId, p_bytes: input.bytes ?? 0, p_requests: input.requests ?? 0,
        p_remote_verified: remoteVerified(env()), p_allowed_operations: allowedOperations(p.locationId, env()), p_min_companion_protocol: minProtocol(), ...relayMin(),
      }),

    /** The owner stops a lease, or a Location admin stops anyone's. `ended` marks a finished job rather than a user stop. Never depends on a switch. */
    stopLease: (p: Principal, input: { leaseId: string; ended?: boolean } & UsageReport) =>
      call<{ changed: boolean; lease: LeaseView }>("studio_trends_device_lease_stop", {
        ...who(p), p_lease_id: input.leaseId, p_bytes: input.bytes ?? 0, p_requests: input.requests ?? 0, p_reason: input.ended ? "session_ended" : null,
      }),

    /** The visible stop. No device: all of the caller's leases here. A device: the caller's leases on it, or everyone's for a Location admin. */
    stopAll: (p: Principal, input: { deviceKind?: DeviceKind; deviceId?: string } = {}) =>
      call<{ stoppedLeases: number }>("studio_trends_device_stop_all", {
        ...who(p), p_device_kind: input.deviceKind ?? null, p_device_id: input.deviceId ?? null,
      }),

    /**
     * Check that a grant is usable right now without opening a lease: active, unexpired, at `expectedVersion` when given, covering the
     * platform, switched on and, for remote work, verified. Reads only. A lease open repeats every check atomically.
     */
    async assertGrant(p: Principal, input: { grantId: string; expectedVersion?: number; platform?: TrendsPlatform; requireOnline?: boolean }): Promise<StoreResult<{ grant: GrantView }>> {
      const listed = await call<GrantList>("studio_trends_device_grants_list", { ...who(p), p_scope: "mine" });
      if (!listed.ok) return listed;
      const grant = listed.data.grants.find(g => g.id === input.grantId);
      if (!grant || !grant.mine) return failed(deviceFailure("grant_not_found"));
      if (grant.status === "revoked") return failed(deviceFailure("grant_revoked"));
      if (grant.status === "expired") return failed(deviceFailure("grant_expired"));
      if (input.expectedVersion !== undefined && grant.version !== input.expectedVersion) return failed(deviceFailure("version_stale", { version: grant.version }));
      if (input.platform && !grant.platforms.includes(input.platform)) return failed(deviceFailure("platform_not_granted"));
      if (!listed.data.trendsEnabled) return failed(deviceFailure("trends_disabled"));
      const denied = operationDenial(grant.operation, p.locationId, env());
      if (denied) return failed(denied);
      if ((grant.operation === "device_relay" || grant.operation === "cloud_browser") && !remoteVerified(env())) return failed(deviceFailure("remote_execution_unverified"));
      if (!grant.device.supported) return failed(deviceFailure("device_unsupported"));
      if (input.requireOnline !== false && !grant.device.online) return failed(deviceFailure("device_offline", { why: grant.device.why }));
      return ok({ grant });
    },

    /**
     * The paired Mac renews or stops its lease with its own device token hash (no user session). `locationId` comes from the token's
     * identity, which the caller already resolved. Everything else is read from the lease.
     */
    deviceRenew: (input: { tokenHash: string; app: TrendsApp; locationId: string; leaseId: string } & UsageReport) =>
      call<{ lease: LeaseView }>("studio_trends_device_lease_renew_by_device", {
        p_token_hash: input.tokenHash, p_app: input.app, p_lease_id: input.leaseId, p_bytes: input.bytes ?? 0, p_requests: input.requests ?? 0,
        p_remote_verified: remoteVerified(env()), p_allowed_operations: allowedOperations(input.locationId, env()), p_min_companion_protocol: minProtocol(), ...relayMin(),
      }, "device_unauthorized"),
    deviceStop: (input: { tokenHash: string; app: TrendsApp; leaseId: string }) =>
      call<{ changed: boolean; lease: LeaseView }>("studio_trends_device_lease_stop_by_device", { p_token_hash: input.tokenHash, p_app: input.app, p_lease_id: input.leaseId }, "device_unauthorized"),

    /**
     * The gateway's read-only fence for `device_relay` and `cloud_browser` leases. Checks the exact
     * device kind and id in this Location, not stopped or expired, its grant is unrevoked and at `expectedVersion`, the owner is a member,
     * the switches and remote verification allow it, the device is online and capable (Mac protocol, Android app version), and the account
     * connection is unchanged. A denial says why (`lease_stopped`, `version_stale`, `device_offline`, `companion_update_required`, ...).
     * The principal in the answer is the lease owner, for `renewLease` and `stopLease`.
     */
    async relayVerify(input: { locationId: string; leaseId: string; expectedVersion: number; deviceKind: DeviceKind; deviceId: string }) {
      const verified = await call<RelayLeaseCheck>("studio_trends_device_relay_lease_verify", {
        p_location_id: input.locationId, p_lease_id: input.leaseId, p_expected_version: input.expectedVersion, p_device_kind: input.deviceKind,
        p_device_id: input.deviceId, p_remote_verified: remoteVerified(env()), p_allowed_operations: allowedOperations(input.locationId, env()), ...relayMin(),
      });
      if (verified.ok && verified.data.cloudInteractive && !interactiveBrowserPlatforms(input.locationId, env()).includes(verified.data.platform)) {
        return failed(deviceFailure("operation_disabled"));
      }
      return verified;
    },

    /** Claims a cloud lease once, under its exact owner. The URL and browser state stay outside the database. */
    claimCloudLease(p: Principal, input: { leaseId: string; expectedVersion: number; platform: TrendsPlatform; host: string; interactive?: boolean }) {
      if (input.interactive && !interactiveBrowserPlatforms(p.locationId, env()).includes(input.platform)) {
        return Promise.resolve(failed(deviceFailure("operation_disabled")));
      }
      const fn = input.interactive ? "studio_trends_device_cloud_interactive_claim" : "studio_trends_device_cloud_claim";
      return call<RelayLeaseCheck>(fn, {
        ...who(p), p_lease_id: input.leaseId, p_expected_version: input.expectedVersion, p_platform: input.platform, p_target_host: input.host,
        p_remote_verified: remoteVerified(env()), p_allowed_operations: allowedOperations(p.locationId, env()), ...relayMin(),
      });
    },

    /**
     * The paired Mac names a relay lease with its device token hash. Ok only when the lease belongs to exactly this Mac and passes the same
     * fence as `relayVerify`. Used to issue a short-lived tunnel token. A bad token is `device_unauthorized`.
     */
    relayTokenLease: (input: { tokenHash: string; app: TrendsApp; locationId: string; leaseId: string }) =>
      call<RelayLeaseCheck>("studio_trends_device_relay_token_lease", {
        p_token_hash: input.tokenHash, p_app: input.app, p_lease_id: input.leaseId, p_remote_verified: remoteVerified(env()),
        p_allowed_operations: allowedOperations(input.locationId, env()), ...relayMin(),
      }, "device_unauthorized"),

    /**
     * Send to Trends, step 1: the active `local_browser_share` grant of the Mac that owns this token hash. Reads only. The caller validates the
     * link as the grant's owner before step 2. A bad token is `device_unauthorized`.
     */
    async shareGrant(input: { tokenHash: string; app: TrendsApp }): Promise<StoreResult<ShareGrant>> {
      const result = await call<ShareGrant>("studio_trends_device_share_grant", { p_token_hash: input.tokenHash, p_app: input.app }, "device_unauthorized");
      return result;
    },

    /**
     * Send to Trends, step 2: one validated link into the grant's Location inbox, origin `mac_browser`. The SQL repeats every check (grant,
     * version, switch, platform, owner, membership, Trends on, companion version) and writes through the shared intake function. It creates
     * a contender and a review row only: no source, no job, no fetch.
     */
    shareSubmit: (input: { tokenHash: string; app: TrendsApp; locationId: string; grantId: string; expectedVersion: number; requestKey: string; link: ShareLink }) =>
      call<{ contenderId: string; created: boolean; state: string; version: number }>("studio_trends_device_share_submit", {
        p_token_hash: input.tokenHash, p_app: input.app, p_grant_id: input.grantId, p_expected_version: input.expectedVersion, p_request_key: input.requestKey,
        p_platform: input.link.platform, p_link_kind: input.link.linkKind, p_external_id: input.link.externalId, p_canonical_url: input.link.canonicalUrl,
        p_format: input.link.format, p_author: input.link.author, p_evidence_id: input.link.evidenceId,
        p_allowed_operations: allowedOperations(input.locationId, env()), p_min_companion_protocol: minProtocol(),
      }, "device_unauthorized"),

    /**
     * Trusted server code saw a device go away (an Android tunnel revoke, a Mac disconnect the database did not see). Stops every lease on
     * it and, by default, revokes its grants. The existing Studio device revoke does this itself through a trigger.
     */
    disconnectDevice: (input: { app: TrendsApp; locationId: string; deviceKind: DeviceKind; deviceId: string; reason?: "device_revoked" | "device_disconnected"; revokeGrants?: boolean }) =>
      call<{ revokedGrants: number; stoppedLeases: number }>("studio_trends_device_disconnect", {
        p_location_id: input.locationId, p_app: input.app, p_device_kind: input.deviceKind, p_device_id: input.deviceId,
        p_reason: input.reason ?? "device_disconnected", p_revoke_grants: input.revokeGrants ?? true,
      }),

    /** Marks expired leases stopped so their counters are final. A scheduled job calls this. */
    sweepExpiredLeases: (limit = 200) => call<{ stoppedLeases: number }>("studio_trends_device_sweep", { p_limit: limit }),
  };
}
export type DeviceStore = ReturnType<typeof createDeviceStore>;
