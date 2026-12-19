/**
 * Studio Trends phase 5: the signed-in account's view of device consent. Not "server-only" so tests inject fakes; devices.ts wires the
 * session, the database and the switches.
 *
 * The actor is always the session account (never a client claim). A stop or a revoke works whatever the switches say and while Trends
 * is off. Everything else needs a current membership, Trends on for the Location and the device switches. The SQL functions fence all of it
 * again.
 */
import type { TrendsInboxAccess } from "../inbox-service";
import type { TrendsPlatform } from "../contract";
import {
  buildGrantInput, buildSummary, deviceFailure, grantExpiry, isRemoteOperation, resolveDestinations, type DeviceCommand, type DeviceFailure, type DeviceSummary,
  type GrantView, type LeaseView,
} from "./policy";
import { deviceSwitches } from "./switches";
import type { DeviceStore, GrantRecord, Principal, StoreResult } from "./store";
import type { CloudVisitInput, CloudVisitResult } from "./cloud-browser/session";

export type DeviceResult<T> = { ok: true; data: T } | { ok: false; error: DeviceFailure };
const ok = <T>(data: T): DeviceResult<T> => ({ ok: true, data });
const failed = (error: DeviceFailure): { ok: false; error: DeviceFailure } => ({ ok: false, error });
const lift = <T>(result: StoreResult<T>): DeviceResult<T> => result;

export type DeviceCommandResult =
  | { grant: GrantRecord }
  | { changed: boolean; stoppedLeases: number; grant: GrantRecord }
  | { reused: boolean; lease: LeaseView }
  | { lease: LeaseView }
  | { changed: boolean; lease: LeaseView }
  | { stoppedLeases: number };

export interface DeviceServiceDeps {
  store: Pick<DeviceStore, "listGrants" | "createGrant" | "updateGrant" | "revokeGrant" | "openLease" | "renewLease" | "stopLease" | "stopAll">;
  getAccess(locationId: string): Promise<TrendsInboxAccess | null>;
  isImpersonating(): Promise<boolean>;
  relay?: {
    close(leaseId: string): Promise<unknown>;
    recheck(scope: Pick<Principal, "app" | "locationId">): Promise<unknown>;
  };
  cloudBrowser?: { visit(principal: Principal, input: CloudVisitInput, signal: AbortSignal): Promise<CloudVisitResult> };
  interactivePlatforms?(locationId: string): TrendsPlatform[];
  env?: Record<string, string | undefined>;
  now?: () => Date;
}

export function createDeviceService(deps: DeviceServiceDeps) {
  const now = deps.now ?? (() => new Date());
  const env = () => deps.env ?? process.env;

  async function context(locationId: string): Promise<DeviceResult<{ ctx: TrendsInboxAccess; principal: Principal }>> {
    const ctx = await deps.getAccess(locationId);
    if (!ctx?.member || ctx.access.locationId !== locationId) return failed(deviceFailure("not_member"));
    if (await deps.isImpersonating()) return failed(deviceFailure("impersonating"));
    return ok({ ctx, principal: { app: ctx.access.app, locationId: ctx.access.locationId, userId: ctx.access.userId } });
  }

  /** The caller's grants with live device state and active leases, the selected route per operation and current usage. */
  async function summary(locationId: string, scope: "mine" | "location" = "mine"): Promise<DeviceResult<DeviceSummary>> {
    try {
      const resolved = await context(locationId);
      if (!resolved.ok) return resolved;
      const { ctx, principal } = resolved.data;
      if (scope === "location" && !ctx.isAdmin) return failed(deviceFailure("role_required"));
      const list = await deps.store.listGrants(principal, scope);
      if (!list.ok) return list;
      // The Location switch from the session context is authoritative for "available"; the SQL value agrees.
      const summary = buildSummary({ ...list.data, trendsEnabled: list.data.trendsEnabled && ctx.available }, deviceSwitches(locationId, env()));
      const platforms = summary.available && ctx.enabled ? deps.interactivePlatforms?.(locationId) : undefined;
      if (platforms?.length) summary.interactivePlatforms = platforms;
      return ok(summary);
    } catch { return failed(deviceFailure("unavailable")); }
  }

  async function command(locationId: string, input: DeviceCommand): Promise<DeviceResult<DeviceCommandResult>> {
    try {
      const resolved = await context(locationId);
      if (!resolved.ok) return resolved;
      const { ctx, principal } = resolved.data;
      const needsTrends = !(input.action === "revoke" || input.action === "stop_lease" || input.action === "stop_all");
      if (needsTrends && !(ctx.available && ctx.enabled)) return failed(deviceFailure("trends_disabled"));

      switch (input.action) {
        case "create": {
          const built = buildGrantInput(input, now());
          if (!built.ok) return built;
          return lift(await deps.store.createGrant(principal, {
            deviceKind: input.deviceKind, deviceId: input.deviceId, connectionId: input.connectionId ?? null, grant: built.input,
          }));
        }
        case "update": {
          const mine = await deps.store.listGrants(principal, "mine");
          if (!mine.ok) return mine;
          const grant = mine.data.grants.find((g: GrantView) => g.id === input.grantId && g.mine);
          if (!grant) return failed(deviceFailure("grant_not_found"));
          const expiry = grantExpiry(input.expiresAt, now());
          if (!expiry.ok) return expiry;
          const destinations = resolveDestinations(grant.operation, input.platforms, input.destinations);
          if (!destinations.ok) return destinations;
          const result = await deps.store.updateGrant(principal, {
            grantId: input.grantId, expectedVersion: input.expectedVersion, operation: grant.operation, platforms: input.platforms,
            destinations: destinations.destinations, expiresAt: expiry.at,
          });
          if (deps.relay && result.ok && isRemoteOperation(result.data.grant.operation)) await recheck(principal);
          return lift(result);
        }
        case "revoke": {
          const result = await deps.store.revokeGrant(principal, { grantId: input.grantId, expectedVersion: input.expectedVersion ?? null });
          if (deps.relay && result.ok && isRemoteOperation(result.data.grant.operation)) await recheck(principal);
          return lift(result);
        }
        case "open_lease": return lift(await deps.store.openLease(principal, {
          grantId: input.grantId, expectedVersion: input.expectedVersion, sessionId: input.sessionId, platform: input.platform, ttlSeconds: input.ttlSeconds,
        }));
        case "renew_lease": return lift(await deps.store.renewLease(principal, { leaseId: input.leaseId, bytes: input.bytes, requests: input.requests }));
        case "stop_lease": {
          const result = await deps.store.stopLease(principal, { leaseId: input.leaseId, ended: input.ended, bytes: input.bytes, requests: input.requests });
          if (deps.relay && result.ok && isRemoteOperation(result.data.lease.operation)) await deps.relay.close(result.data.lease.id).catch(() => undefined);
          return lift(result);
        }
        case "stop_all": {
          const result = await deps.store.stopAll(principal, { deviceKind: input.deviceKind, deviceId: input.deviceId });
          if (result.ok) await recheck(principal);
          return lift(result);
        }
      }
    } catch { return failed(deviceFailure("unavailable")); }
  }

  function recheck({ app, locationId }: Principal) {
    return deps.relay?.recheck({ app, locationId }).catch(() => undefined);
  }

  async function visit(locationId: string, input: CloudVisitInput, signal: AbortSignal): Promise<CloudVisitResult> {
    try {
      const resolved = await context(locationId);
      if (!resolved.ok) return resolved;
      if (!(resolved.data.ctx.available && resolved.data.ctx.enabled)) return failed(deviceFailure("trends_disabled"));
      if (!deps.cloudBrowser) return failed(deviceFailure("unavailable"));
      return await deps.cloudBrowser.visit(resolved.data.principal, input, signal);
    } catch { return failed(deviceFailure("unavailable")); }
  }

  return { summary, command, visit };
}
export type DeviceService = ReturnType<typeof createDeviceService>;
