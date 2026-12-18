/**
 * Studio Trends phase 5 (subtask 3): the gateway's lease authority, built on the Trends device store. Not "server-only": the gateway runs
 * outside Next.js. Every method maps one store call, so the fence is the SQL one (lease id, grant version, device kind and id).
 */
import type { DeviceStore } from "../studio/trends/devices/store";
import type { RelayAuthority } from "./trends-relay";

export function createStoreRelayAuthority(store: Pick<DeviceStore, "relayVerify" | "renewLease" | "stopLease" | "disconnectDevice">): RelayAuthority {
  return {
    async verify(input) {
      const result = await store.relayVerify(input);
      return result.ok ? { ok: true, check: result.data } : { ok: false, reason: result.error.code };
    },
    async report(principal, leaseId, usage) {
      const result = await store.renewLease(principal, { leaseId, bytes: usage.bytes, requests: usage.requests });
      if (!result.ok) return { ok: false, reason: result.error.code };
      const expiresAt = Date.parse(result.data.lease.expiresAt);
      return Number.isFinite(expiresAt) ? { ok: true, expiresAt } : { ok: false, reason: "unavailable" };
    },
    async finish(principal, leaseId, usage) {
      await store.stopLease(principal, { leaseId, ended: true, bytes: usage.bytes, requests: usage.requests });
    },
    async routeLost(input) {
      // The route dropped, so the leases on it end. The grants stay: a phone reconnects all the time. A real revoke
      // (unlinking the device) goes through lib/studio/trends/devices/android-disconnect.ts and does revoke them.
      await store.disconnectDevice({ ...input, reason: "device_disconnected", revokeGrants: false });
    },
  };
}
