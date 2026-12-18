import "server-only";
import { auth } from "@clerk/nextjs/server";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { createTrendsRelayGatewayClient } from "../../../device-tunnel/trends-relay-client";
import { hashStudioDeviceToken } from "../../devices";
import { authorizeEstioSchedule, currentEstioScheduleAuthority } from "../../schedule-authority";
import { studioDb } from "../../studio-db";
import { getTrendsInboxAccess } from "../inbox";
import { defaultTrendsAuthority } from "../authority";
import { CAPABILITY_REGISTER } from "../capability-register";
import { createCloudBrowserService } from "./cloud-browser/session";
import { createRuntimeCloudChromium } from "./cloud-browser/chromium";
import type { DeviceAuthority } from "./route-handlers";
import { createTrendsShareService } from "./share";
import { createDeviceService } from "./service";
import { createDeviceStore } from "./store";

/**
 * Studio Trends device consent, wired to the signed-in session, the Studio database and the switches (switches.ts).
 *
 * `deviceStore` is what the Mac browser, the relay, the cloud browser and processing call with the account a job belongs to:
 * openLease, renewLease, stopLease, stopAll, assertGrant, disconnectDevice, sweepExpiredLeases.
 * `trendsDevices` is the session service behind /api/studio/trends/devices.
 */
export const deviceStore = createDeviceStore({ db: studioDb });
export const trendsRelayGateway = createTrendsRelayGatewayClient();
const trendsAuthority = defaultTrendsAuthority();
/** Send to Trends from a paired Mac: the Phase 1 authority and the shared intake, as the grant's owner. */
export const trendsShare = createTrendsShareService({ store: deviceStore, authority: trendsAuthority });
export const trendsDevices = createDeviceService({
  store: deviceStore,
  getAccess: getTrendsInboxAccess,
  isImpersonating: async () => Boolean((await auth()).actor),
  relay: {
    close: leaseId => trendsRelayGateway.close(leaseId, AbortSignal.timeout(1_000)),
    recheck: scope => trendsRelayGateway.recheck(scope, AbortSignal.timeout(1_000)),
  },
  cloudBrowser: createCloudBrowserService({
    store: deviceStore,
    relay: trendsRelayGateway,
    browser: createRuntimeCloudChromium(),
    async permitPublicVisit(check, principal) {
      for (const evidence of CAPABILITY_REGISTER) {
        if (!evidence.routes.includes("cloud_browser_device") || evidence.operation !== "post.read_public_metadata" ||
          evidence.scope !== "rival_public" || evidence.platform !== check.platform || !evidence.apps.includes(principal.app)) continue;
        const decision = await trendsAuthority.authorize({
          ...principal, platform: check.platform, accountType: evidence.accountType, route: "cloud_browser_device",
          operation: evidence.operation, scope: evidence.scope, provenance: evidence.provenance,
          connectionId: check.grant.connectionId ?? null, fields: [], stage: "pre_external",
        });
        if (decision.allowed) return true;
      }
      return false;
    },
  }),
});

/**
 * The paired Mac's own calls. The bearer token is the studio device token (its hash is the credential). The brand comes from the host.
 * Estio re-checks the approving admin on every call, exactly as the existing device operations do.
 */
export const deviceAuthority: DeviceAuthority = {
  async authenticate(request) {
    const brand = resolveHostBrand(request.headers.get("host"), getHostBrandConfig());
    const token = request.headers.get("authorization")?.match(/^Bearer (studio_device_[A-Za-z0-9_-]{43})$/)?.[1];
    if (!token || brand === "tenant") return null;
    const tokenHash = hashStudioDeviceToken(token);
    const identity = await studioDb.call<{ locationId: string; approvedBy: string } | null>("studio_device_identity", { p_token_hash: tokenHash, p_app: brand });
    if (!identity) return null;
    if (brand === "estio" && !await authorizeEstioSchedule(studioDb, identity.locationId, identity.approvedBy,
      (userId, locationId) => currentEstioScheduleAuthority(userId, locationId, "ADMIN"))) return null;
    return { app: brand, locationId: identity.locationId, tokenHash };
  },
};
