import "server-only";
import { auth } from "@clerk/nextjs/server";
import { getHostBrandConfig, resolveHostBrand } from "@/lib/auth/host-brand";
import { hashStudioDeviceToken } from "../../devices";
import { authorizeEstioSchedule, currentEstioScheduleAuthority } from "../../schedule-authority";
import { studioDb } from "../../studio-db";
import { getTrendsInboxAccess } from "../inbox";
import { defaultTrendsAuthority } from "../authority";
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
/** Send to Trends from a paired Mac: the Phase 1 authority and the shared intake, as the grant's owner. */
export const trendsShare = createTrendsShareService({ store: deviceStore, authority: defaultTrendsAuthority() });
export const trendsDevices = createDeviceService({
  store: deviceStore,
  getAccess: getTrendsInboxAccess,
  isImpersonating: async () => Boolean((await auth()).actor),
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
