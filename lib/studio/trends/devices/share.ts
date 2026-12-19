/**
 * Studio Trends phase 5 (subtask 2): Send to Trends from the paired Mac. No Next.js imports, so tests inject fakes.
 *
 * The Mac sends exactly one URL it chose. The server decides everything else:
 *   - the device token proves the Mac; its row gives the app and Location; the active `local_browser_share` grant gives the account
 *     (never a client field),
 *   - the link goes through the Phase 2 intake (parseTrendsLink: HTTPS, no credentials, no port, tracking parameters dropped, supported
 *     platforms only) and the Phase 1 authority (membership, Location switch, evidence id) as the grant's owner,
 *   - the write adds a contender with origin `mac_browser` to that Location's inbox, or reuses the one already there.
 * Nothing is imported, processed or fetched: no source record, no job, no network call to the URL.
 */
import type { TrendsAuthority } from "../authority";
import { parseTrendsLink } from "../link-intake";
import { deviceFailure, type DeviceFailure, type DeviceShareCommand } from "./policy";
import { operationDenial } from "./switches";
import type { DeviceStore } from "./store";

export type ShareResult = { ok: true; data: { contenderId: string; created: boolean; state: string } } | { ok: false; error: DeviceFailure };
const failed = (error: DeviceFailure): { ok: false; error: DeviceFailure } => ({ ok: false, error });

/** Phase 1 refusal reason → a device failure. */
function authorityFailure(reason: string): DeviceFailure {
  switch (reason) {
    case "feature_disabled": return deviceFailure("trends_disabled");
    case "not_member": case "role_required": case "cross_app": return deviceFailure("not_member");
    case "invalid_url": case "unsupported_platform": case "not_a_post_or_profile": return deviceFailure("invalid_link", { linkReason: reason });
    case "invalid_request": return deviceFailure("unavailable");
    default: return deviceFailure("not_permitted");
  }
}

export interface ShareDeps {
  store: Pick<DeviceStore, "shareGrant" | "shareSubmit">;
  authority: Pick<TrendsAuthority, "authorizeManualLink">;
  env?: Record<string, string | undefined>;
}

export function createTrendsShareService(deps: ShareDeps) {
  return {
    async share(device: { app: "estio" | "substo"; locationId: string; tokenHash: string }, command: DeviceShareCommand): Promise<ShareResult> {
      try {
        // The switch for this device's Location, before anything is read or written.
        const switched = operationDenial("local_browser_share", device.locationId, deps.env ?? process.env);
        if (switched) return failed(switched);
        // The URL is checked first, so a bad link never reads a grant. Cheap and free of any account.
        const parsed = parseTrendsLink(command.url);
        if (!parsed.ok) return failed(authorityFailure(parsed.reason));
        const found = await deps.store.shareGrant({ tokenHash: device.tokenHash, app: device.app });
        if (!found.ok) return found;
        const grant = found.data;
        // The grant must belong to the Location the device token names. Anything else is a bug or an attack, and is refused.
        if (grant.locationId !== device.locationId) return failed(deviceFailure("grant_not_found"));
        if (!grant.platforms.includes(parsed.link.platform)) return failed(deviceFailure("platform_not_granted"));
        // As the grant's owner, never as the Mac or a client claim.
        const decision = await deps.authority.authorizeManualLink({ app: device.app, userId: grant.ownerUserId, locationId: grant.locationId }, command.url);
        if (!decision.ok) return failed(authorityFailure(decision.reason));
        const { link } = decision;
        const written = await deps.store.shareSubmit({
          tokenHash: device.tokenHash, app: device.app, locationId: grant.locationId, grantId: grant.grantId, expectedVersion: grant.version, requestKey: command.requestKey,
          link: { platform: link.platform, linkKind: link.kind, externalId: link.externalId, canonicalUrl: link.canonicalUrl, format: link.format, author: link.author, evidenceId: decision.grant.evidenceId },
        });
        if (!written.ok) return written;
        return { ok: true, data: { contenderId: written.data.contenderId, created: written.data.created === true, state: written.data.state } };
      } catch { return failed(deviceFailure("unavailable")); }
    },
  };
}
export type TrendsShareService = ReturnType<typeof createTrendsShareService>;
