import { z } from "zod";
import type { TrendsAccountType, TrendsPlatform, TrendsScope } from "./contract";
import { parseTrendsLink } from "./link-intake";
import { channelIdPattern } from "../../google/youtube-policy";

export const monitorIdSchema = z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const scope = z.enum(["rival_public", "own_account"]);
const connectionId = z.string().min(5).max(255).nullable();
const textList = (limit: number, length: number) => z.array(z.string().trim().min(1).max(length).regex(/^[^\x00-\x1f\x7f]+$/)).max(limit);
const preferences = {
  languages: z.array(z.string().regex(/^[a-z]{2,3}(-[A-Z]{2})?$/)).max(10),
  markets: textList(20, 80),
  topics: textList(20, 80),
};
export const monitorCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("options"), channelRecordId: monitorIdSchema, scope, connectionId }).strict(),
  z.object({
    action: z.literal("save"), monitorId: monitorIdSchema.nullable(), expectedVersion: version.nullable(),
    channelRecordId: monitorIdSchema, scope, connectionId,
    fields: z.array(z.string().regex(/^[a-z][A-Za-z0-9_.]{0,59}$/)).max(40),
    cadenceMinutes: z.number().int().min(60).max(1440), dailyCallBudget: z.number().int().min(1).max(10000), ...preferences,
  }).strict(),
  z.object({ action: z.literal("start"), monitorId: monitorIdSchema, expectedVersion: version, consent: z.literal(true) }).strict(),
  z.object({ action: z.literal("pause"), monitorId: monitorIdSchema, expectedVersion: version }).strict(),
  z.object({ action: z.literal("resume"), monitorId: monitorIdSchema, expectedVersion: version }).strict(),
  z.object({ action: z.literal("revoke"), monitorId: monitorIdSchema, expectedVersion: version }).strict(),
  z.object({ action: z.literal("refresh"), monitorId: monitorIdSchema, expectedVersion: version }).strict(),
  z.object({ action: z.literal("preferences"), expectedVersion: version, ...preferences }).strict(),
]);
export type MonitorCommand = z.infer<typeof monitorCommandSchema>;
export type MonitorPreferences = { version: number; languages: string[]; markets: string[]; topics: string[] };

export interface WatchedChannel {
  id: string;
  title: string;
  source_url: string | null;
  payload: Record<string, unknown> | null;
}

export interface MonitorIdentity {
  platform: TrendsPlatform;
  accountType: TrendsAccountType;
  externalAccountId: string;
}

export interface MonitorIssue { code: string; message: string }
export interface ChannelTarget {
  identity: MonitorIdentity | null;
  issue: MonitorIssue | null;
}

export function monitorIssue(code: string, tenant = "location"): MonitorIssue {
  const messages: Record<string, string> = {
    trends_disabled: "Turn on Trends before you set up or run a monitor.",
    feature_disabled: "Trends monitoring is off.",
    provider_stopped: "Scheduled reads for this provider are on hold.",
    scope_not_permitted: "Scheduled reads are unavailable for this account type or access mode.",
    capability_blocked: "The provider does not allow this scheduled read.",
    capability_unknown: "Scheduled reads have no verified approval for this account.",
    capability_unverified: "Scheduled reads are waiting for provider approval and verification.",
    capability_review_expired: "The approval review has expired. Ask the Studio operator to review access.",
    capability_app_not_covered: "The approval does not cover this app.",
    monitor_not_permitted: "This account does not have verified approval for scheduled reads.",
    approval_pending: "The provider app needs approval before scheduled reads can start.",
    not_configured: "Ask the Studio operator to configure scheduled access for this provider.",
    credential_missing: "Ask the Studio operator to configure scheduled access for this provider.",
    credential_invalid: "Ask the Studio operator to check the scheduled credential.",
    connection_required: "Choose a shared team connection.",
    connection_missing: "The connection is unavailable. Ask its owner to check sharing in Social accounts.",
    connection_unavailable: "The connection is unavailable. Ask its owner to reconnect and share it again.",
    connection_not_shared_with_location: `Ask the connection owner to share it with this ${tenant} in Social accounts.`,
    share_revoked: `Ask the connection owner to share it with this ${tenant} again.`,
    connection_revoked: "The connection or share was revoked. Ask the owner to reconnect or share it again.",
    connection_expired: "The connection expired. Ask its owner to reconnect and share it again.",
    connection_needs_reconnect: "Ask the connection owner to reconnect and share it again.",
    connection_version_changed: "The connection changed. Ask the owner to share it again, then confirm new consent.",
    connection_changed: "The connection changed. Ask the owner to share it again, then confirm new consent.",
    connection_account_mismatch: "Choose a shared connection that covers this watched account.",
    connection_platform_mismatch: "Choose a shared connection for this platform.",
    account_type_mismatch: "The connection does not cover this account type.",
    missing_permission: "The connection lacks a required permission. Ask its owner to reconnect with the required access.",
    missing_product_access: "The provider has not granted the required product access.",
    permission_denied: "The provider denied access. Check the connection permissions before you start again.",
    channel_not_found: "This watched channel is no longer available.",
    channel_changed: "The watched link changed. This monitor still targets its original account. Revoke it to monitor the current link.",
    target_not_found: "The provider could not find this account. Check the watched channel link.",
    authority_lost: `A current ${tenant} admin must confirm new consent.`,
    role_required: `A ${tenant} admin must confirm consent for monitoring.`,
    not_member: `Direct membership of this ${tenant} is required.`,
    start_again: `A current ${tenant} admin must confirm new consent.`,
    consent_required: "Confirm new consent before collection starts.",
    consent_changed: "The consent no longer matches scheduled access. Confirm new consent.",
    evidence_changed: "Scheduled access changed. Confirm new consent.",
    field_not_permitted: "Choose permitted fields for every required read.",
    rate_limited: "The provider limited requests. Studio will wait before the next check.",
    transient: "The last check failed. Studio will retry on its schedule.",
    invalid: "The provider result could not be used.",
    budget_exhausted: "The monitor reached a call limit.",
    invalid_request: "Check the monitor details and try again.",
    unavailable: "Trends monitoring could not finish this request. Try again.",
  };
  return { code, message: Object.hasOwn(messages, code) ? messages[code] : "Check the monitor settings before you continue." };
}

/** Resolve only identities carried by a saved profile URL or the existing YouTube Library importer. */
export function watchedChannelTarget(row: WatchedChannel | null, scope: TrendsScope): ChannelTarget {
  const blocked = (code: string, message?: string): ChannelTarget => ({
    identity: null, issue: message ? { code, message } : monitorIssue(code),
  });
  if (!row) return blocked("channel_not_found");
  const payload = row.payload ?? {};
  const parsed = parseTrendsLink(row.source_url || payload.url || payload.sourceUrl || payload.channelUrl);
  if (!parsed.ok || parsed.link.kind !== "profile" || !parsed.link.externalId) {
    return blocked("channel_identity_unavailable", "This watched channel needs a supported profile link before it can be monitored.");
  }
  const { platform, externalId } = parsed.link;
  if (platform === "youtube") {
    const canonical = parseTrendsLink(payload.channelUrl);
    const proof = payload.importEvidence as { sourceUrl?: unknown; method?: unknown } | null | undefined;
    const source = parseTrendsLink(proof?.sourceUrl);
    const resolvedForThisWatch = proof?.method === "youtube_data_api" && source.ok && source.link.canonicalUrl === parsed.link.canonicalUrl;
    const savedId = resolvedForThisWatch && canonical.ok && canonical.link.platform === "youtube" &&
      canonical.link.kind === "profile" ? canonical.link.externalId : null;
    const externalAccountId = channelIdPattern.test(externalId) ? externalId : savedId && channelIdPattern.test(savedId) ? savedId : null;
    if (!externalAccountId) return blocked("channel_identity_unavailable", "Save the YouTube channel link that contains its channel ID.");
    return { identity: { platform, accountType: "youtube_channel", externalAccountId }, issue: null };
  }
  if (platform === "facebook") {
    if (!/^\d{5,30}$/.test(externalId)) return blocked("channel_identity_unavailable", "Save the Facebook Page link that contains its numeric Page ID.");
    return { identity: { platform, accountType: "facebook_page", externalAccountId: externalId }, issue: null };
  }
  if (platform === "instagram") {
    return { identity: { platform, accountType: "instagram_professional", externalAccountId: externalId }, issue: null };
  }
  if (scope === "rival_public") return blocked("scope_not_permitted", "TikTok permits scheduled reads of the connected account's own videos only.");
  // A TikTok handle is not an open_id. Current OAuth metadata has no verified handle to join to the watch.
  return blocked("channel_identity_unavailable", "This TikTok watch has a handle. Studio needs a verified match to the connected account before it can monitor it.");
}
