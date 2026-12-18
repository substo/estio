/**
 * Studio Trends phase 3: adapter registry and grant requirements.
 *
 * `grantRequirements(monitor)` tells the worker which grants to issue (each through `authorize` at stage `pre_external`,
 * with the monitor's connection, provenance `scheduled_monitor` and the `api_hosted` route) before it calls the adapter.
 */
import type { TrendsAccountType, TrendsOperation, TrendsPlatform, TrendsScope } from "../../contract";
import { PLATFORM_ACCOUNT_TYPES } from "../../contract";
import { MonitorAdapterError } from "../errors";
import type { MonitorAdapter, MonitorRunInput } from "../types";
import { facebookAdapter } from "./facebook";
import { instagramAdapter } from "./instagram";
import { tiktokAdapter } from "./tiktok";
import { MAX_NOTIFIED_IDS, mergeNotifiedVideoIds, youtubeAdapter } from "./youtube";

export { facebookAdapter, instagramAdapter, tiktokAdapter, youtubeAdapter, mergeNotifiedVideoIds, MAX_NOTIFIED_IDS };
export { countingFetcher, DISCOVERY_HORIZON_DAYS } from "./shared";

export const MONITOR_ADAPTERS: Readonly<Record<TrendsPlatform, MonitorAdapter>> = Object.freeze({
  instagram: instagramAdapter, facebook: facebookAdapter, tiktok: tiktokAdapter, youtube: youtubeAdapter,
});

/** The adapter for a platform. Throws `MonitorAdapterError("scope_refused")` for anything else. */
export function adapterFor(platform: unknown): MonitorAdapter {
  if (typeof platform === "string" && Object.hasOwn(MONITOR_ADAPTERS, platform)) return MONITOR_ADAPTERS[platform as TrendsPlatform];
  throw new MonitorAdapterError("scope_refused");
}

export interface GrantRequirement {
  /** Where the adapter receives it: the `grant` argument, or a `deps` slot. */
  slot: "grant" | "metadataGrant" | "insightsGrant" | "scheduleGrant";
  operation: TrendsOperation;
  scope: TrendsScope;
  accountType: TrendsAccountType;
  /** `required`: the monitor cannot run without it. `optional`: add it only when the consent allows it. */
  need: "required" | "optional";
}

export interface RunRequirements {
  grants: GrantRequirement[];
  /** The credential the adapter needs in `deps`: the connection's token, or the app's API key. */
  credential: "token" | "apiKey";
  /** Set when the adapter needs `deps.callerAccountId` (the connected Instagram professional account). */
  needsCallerAccountId: boolean;
}

/**
 * What a run of this monitor needs. Throws `MonitorAdapterError("scope_refused")` for a monitor no adapter may serve:
 * a TikTok rival monitor, a Facebook or Instagram personal profile, any platform/account type mismatch.
 */
export function grantRequirements(monitor: Pick<MonitorRunInput, "platform" | "accountType" | "scope" | "externalAccountId">): RunRequirements {
  const { platform, accountType, scope } = monitor;
  if (!(PLATFORM_ACCOUNT_TYPES[platform] as readonly string[] | undefined)?.includes(accountType)) throw new MonitorAdapterError("scope_refused");
  const own = scope === "own_account";
  switch (platform) {
    case "instagram":
      if (accountType !== "instagram_professional") throw new MonitorAdapterError("scope_refused");
      return {
        grants: own
          ? [{ slot: "grant", operation: "account.read_own_media", scope, accountType, need: "required" },
             { slot: "insightsGrant", operation: "account.read_own_insights", scope, accountType, need: "optional" }]
          : [{ slot: "grant", operation: "account.discover_public", scope, accountType, need: "required" }],
        credential: "token", needsCallerAccountId: !own || !/^\d{1,30}$/.test(monitor.externalAccountId),
      };
    case "facebook":
      if (accountType !== "facebook_page") throw new MonitorAdapterError("scope_refused");
      return { grants: [{ slot: "grant", operation: own ? "account.read_own_media" : "account.discover_public", scope, accountType, need: "required" }], credential: "token", needsCallerAccountId: false };
    case "tiktok":
      if (!own) throw new MonitorAdapterError("scope_refused");
      return { grants: [{ slot: "grant", operation: "account.read_own_media", scope, accountType, need: "required" }], credential: "token", needsCallerAccountId: false };
    default:
      return own
        ? { grants: [{ slot: "grant", operation: "account.read_own_media", scope, accountType, need: "required" }], credential: "token", needsCallerAccountId: false }
        : {
          grants: [
            { slot: "grant", operation: "post.read_public_metrics", scope, accountType, need: "required" },
            { slot: "metadataGrant", operation: "post.read_public_metadata", scope, accountType, need: "required" },
          ],
          credential: "apiKey", needsCallerAccountId: false,
        };
  }
}

/**
 * Pick the fields a grant request may carry from the monitor's consented `fields`.
 * Returns `null` when the monitor lists fields and none of them applies to this operation: nothing is consented for it, so
 * the worker must not request that grant (an empty list to the policy would mean "every allowed field").
 * An empty `monitorFields` means no restriction: it returns `[]` (all fields the evidence allows).
 */
export function grantFieldsFor(monitorFields: readonly string[], evidenceAllowedFields: readonly string[]): string[] | null {
  if (monitorFields.length === 0) return [];
  const allowed = new Set(evidenceAllowedFields);
  const picked = [...new Set(monitorFields)].filter(f => allowed.has(f));
  return picked.length ? picked : null;
}

/** Check scheduling and each read as separate operations. */
export function scheduledGrantRequirements(requirements: RunRequirements): GrantRequirement[] {
  const { scope, accountType } = requirements.grants[0];
  return [{ slot: "scheduleGrant", operation: "monitor.schedule", scope, accountType, need: "required" }, ...requirements.grants];
}
