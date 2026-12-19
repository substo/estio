import { z } from "zod";
import type { createTrendsRelayGatewayClient, RelayBinding } from "../../../../device-tunnel/trends-relay-client";
import { parseTrendsLink } from "../../link-intake";
import { deviceFailure, type DeviceDenialCode } from "../policy";
import type { DeviceStore, Principal, RelayLeaseCheck, StoreResult } from "../store";

export const cloudVisitSchema = z.object({
  leaseId: z.string().uuid().transform(id => id.toLowerCase()),
  expectedVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  url: z.string().min(1).max(2048),
}).strict();
export type CloudVisitInput = z.infer<typeof cloudVisitSchema>;
export type CloudVisitResult = StoreResult<{ leaseId: string; state: "visited" }>;

export class CloudBrowserRefusal extends Error {
  constructor(readonly code: DeviceDenialCode) { super(code); }
}

export interface CloudBrowser {
  visit(input: { url: string; proxyPort: number; beforeNavigation(): Promise<void>; signal: AbortSignal }): Promise<void>;
}

interface Dependencies {
  store: Pick<DeviceStore, "claimCloudLease" | "stopLease">;
  relay: Pick<ReturnType<typeof createTrendsRelayGatewayClient>, "configured" | "open" | "status" | "close">;
  browser: CloudBrowser;
  permitPublicVisit(check: RelayLeaseCheck, principal: Principal): Promise<boolean>;
}

const failed = (code: DeviceDenialCode): CloudVisitResult => ({ ok: false, error: deviceFailure(code) });
const SESSION_MS = 30_000;
const RELAY_POLL_MS = 500;
const GATEWAY_TIMEOUT_MS = 1_000;

export function createCloudBrowserService({ store, relay, browser, permitPublicVisit }: Dependencies) {
  async function visit(principal: Principal, input: CloudVisitInput, requestSignal: AbortSignal): Promise<CloudVisitResult> {
    const target = parseTrendsLink(input.url);
    // Canonical posts only. Short links require redirects and profiles can show unrelated content.
    if (!target.ok || target.link.kind !== "post") return failed("invalid_link");
    const { canonicalUrl, platform } = target.link;
    const host = new URL(canonicalUrl).hostname;
    if (!relay.configured || requestSignal.aborted) return failed("unavailable");

    const claimed = await store.claimCloudLease(principal, { leaseId: input.leaseId, expectedVersion: input.expectedVersion, platform, host });
    if (!claimed.ok) return claimed;
    const check = claimed.data;
    const { lease } = check;
    if (check.principal.app !== principal.app || check.principal.locationId !== principal.locationId || check.principal.userId !== principal.userId ||
      lease.id !== input.leaseId || lease.grantVersion !== input.expectedVersion || lease.operation !== "cloud_browser" || lease.stoppedAt ||
      check.platform !== platform || check.cloudTargetHost !== host) return failed("lease_not_found");

    const stopped = new AbortController();
    const signal = AbortSignal.any([requestSignal, stopped.signal, AbortSignal.timeout(SESSION_MS)]);
    let poll: NodeJS.Timeout | undefined;
    let expiry: NodeJS.Timeout | undefined;
    let binding: RelayBinding | undefined;
    async function checkRoute() {
      signal.throwIfAborted();
      const status = await relay.status(lease.id, AbortSignal.any([signal, AbortSignal.timeout(GATEWAY_TIMEOUT_MS)]));
      if (!binding || status.state !== "open" || status.proxyPort !== binding.proxyPort ||
        status.gatewayGeneration !== binding.gatewayGeneration || !(status.closesAt > Date.now())) {
        throw new CloudBrowserRefusal("device_offline");
      }
      signal.throwIfAborted();
    }
    function watch() {
      poll = setTimeout(() => {
        void checkRoute().then(() => { if (!signal.aborted) watch(); }, error => stopped.abort(error));
      }, RELAY_POLL_MS);
    }

    try {
      if (!await permitPublicVisit(check, principal)) return failed("not_permitted");
      signal.throwIfAborted();
      const result = await relay.open({
        leaseId: lease.id, grantVersion: lease.grantVersion, deviceKind: lease.deviceKind,
        deviceId: lease.deviceId, locationId: principal.locationId,
      }, signal);
      if (!result.ok) return failed("device_offline");
      if (result.leaseId !== lease.id || result.platform !== platform || result.reused || !result.gatewayGeneration ||
        result.proxyHost !== "127.0.0.1" || !Number.isInteger(result.proxyPort) || result.proxyPort < 1 || result.proxyPort > 65535) return failed("unavailable");
      binding = result;
      const endsAt = Math.min(Date.parse(lease.expiresAt), binding.closesAt);
      if (!Number.isFinite(endsAt) || endsAt <= Date.now()) return failed("lease_expired");
      expiry = setTimeout(() => stopped.abort(new CloudBrowserRefusal("lease_expired")), Math.min(endsAt - Date.now(), SESSION_MS));
      await checkRoute();
      watch();
      await browser.visit({ url: canonicalUrl, proxyPort: binding.proxyPort, beforeNavigation: checkRoute, signal });
      await checkRoute();
      return { ok: true, data: { leaseId: lease.id, state: "visited" } };
    } catch (error) {
      const cause = stopped.signal.aborted ? stopped.signal.reason : error;
      return failed(cause instanceof CloudBrowserRefusal ? cause.code : "unavailable");
    } finally {
      clearTimeout(poll);
      clearTimeout(expiry);
      stopped.abort();
      // Start both independently. A later gateway fence can close the listener if its close request cannot reach it.
      await Promise.allSettled([
        store.stopLease(principal, { leaseId: lease.id, ended: true }),
        relay.close(lease.id, AbortSignal.timeout(GATEWAY_TIMEOUT_MS)),
      ]);
    }
  }

  return { visit };
}
