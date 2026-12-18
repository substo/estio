/**
 * Test fixtures for the Trends capability policy: a TEST register with verified API
 * entries (the real register has none), two Estio Locations, one Substo Location,
 * three users and builders for requests, contexts and connections.
 */
import { CAPABILITY_REGISTER } from "../capability-register";
import type {
  CapabilityEvidence, TrendsActor, TrendsConnection, TrendsPolicyContext, TrendsRequest,
} from "../contract";

export const LOC_ESTIO_A = "loc_estio_a";
export const LOC_ESTIO_B = "loc_estio_b";
export const LOC_SUBSTO_A = "loc_substo_a";
export const USER_OWNER = "user_owner";
export const USER_MEMBER = "user_member";
export const USER_OUTSIDER = "user_outsider";
export const NOW = new Date("2026-12-18T12:00:00.000Z");

export const ACTOR_OWNER: TrendsActor = { userId: USER_OWNER, role: "ADMIN" };
export const ACTOR_MEMBER: TrendsActor = { userId: USER_MEMBER, role: "MEMBER" };
export const ACTOR_OUTSIDER: TrendsActor = { userId: USER_OUTSIDER, role: null };

export const IG_PERMS = ["instagram_basic", "pages_show_list", "pages_read_engagement"] as const;

function testEntry(e: Partial<CapabilityEvidence> & Pick<CapabilityEvidence, "id" | "platform" | "accountType" | "operation" | "scope">): CapabilityEvidence {
  return {
    apps: ["estio", "substo"],
    routes: ["api_hosted"],
    provenance: "on_demand_api",
    status: "verified",
    connection: "required",
    requiredGrant: { permissions: [], productAccess: [], appReview: false },
    allowedFields: [],
    retention: { maxDays: 90, basis: "Test retention", refreshRenewsOldData: false },
    terms: [{ url: "https://example.test/terms", reviewedOn: "2026-12-18" }],
    reviewExpiresOn: "2027-06-18",
    ...e,
  };
}

export const TEST_REGISTER: readonly CapabilityEvidence[] = [
  // Real manual-link entries (verified, no external call).
  ...CAPABILITY_REGISTER.filter(e => e.operation === "link.manual_submit"),
  testEntry({
    id: "t.ig.rival.discover", platform: "instagram", accountType: "instagram_professional", scope: "rival_public", operation: "account.discover_public",
    requiredGrant: { permissions: IG_PERMS, productAccess: [], appReview: true },
    allowedFields: ["username", "followers_count", "media_count", "media.id", "media.permalink", "media.like_count"],
  }),
  testEntry({
    id: "t.ig.rival.monitor", platform: "instagram", accountType: "instagram_professional", scope: "rival_public", operation: "monitor.schedule",
    provenance: "scheduled_monitor", requiredGrant: { permissions: IG_PERMS, productAccess: [], appReview: true },
  }),
  testEntry({
    id: "t.ig.own.media", platform: "instagram", accountType: "instagram_professional", scope: "own_account", operation: "account.read_own_media",
    requiredGrant: { permissions: ["instagram_basic"], productAccess: [], appReview: true }, allowedFields: ["id", "permalink", "like_count"],
  }),
  testEntry({
    id: "t.fb.rival.discover", platform: "facebook", accountType: "facebook_page", scope: "rival_public", operation: "account.discover_public",
    requiredGrant: { permissions: ["pages_read_engagement"], productAccess: ["page_public_content_access"], appReview: true },
    allowedFields: ["id", "name", "followers_count"],
  }),
  testEntry({
    id: "t.yt.rival.metrics", platform: "youtube", accountType: "youtube_channel", scope: "rival_public", operation: "post.read_public_metrics",
    connection: "not_required", allowedFields: ["viewCount", "likeCount", "commentCount"], retention: { maxDays: 30, basis: "Test retention", refreshRenewsOldData: false },
  }),
  testEntry({
    id: "t.yt.rival.monitor", platform: "youtube", accountType: "youtube_channel", scope: "rival_public", operation: "monitor.schedule",
    provenance: "scheduled_monitor", connection: "not_required", retention: { maxDays: 30, basis: "Test retention", refreshRenewsOldData: false },
  }),
  // Review date already passed on the fixture "today".
  testEntry({
    id: "t.tiktok.own.expired", platform: "tiktok", accountType: "tiktok_user", scope: "own_account", operation: "account.read_own_media",
    reviewExpiresOn: "2026-12-17", requiredGrant: { permissions: ["video.list"], productAccess: [], appReview: true }, allowedFields: ["id", "title"],
  }),
  // Covers Estio only.
  testEntry({
    id: "t.yt.own.estio_only", apps: ["estio"], platform: "youtube", accountType: "youtube_channel", scope: "own_account", operation: "account.read_own_media",
    requiredGrant: { permissions: ["https://www.googleapis.com/auth/youtube.readonly"], productAccess: [], appReview: true }, allowedFields: ["id", "title"],
  }),
];

export function makeConnection(overrides: Partial<TrendsConnection> = {}): TrendsConnection {
  return {
    id: "conn_ig_1", app: "estio", platform: "instagram", ownerUserId: USER_OWNER, accountType: "instagram_professional",
    grantedPermissions: [...IG_PERMS], productAccess: [], status: "active", expiresAt: null, version: "v1", sharedLocationIds: [],
    ...overrides,
  };
}

export function makeRequest(overrides: Partial<TrendsRequest> = {}): TrendsRequest {
  return {
    app: "estio", locationId: LOC_ESTIO_A, actor: ACTOR_OWNER, platform: "instagram", accountType: "instagram_professional",
    operation: "account.discover_public", scope: "rival_public", route: "api_hosted", provenance: "on_demand_api",
    connectionId: "conn_ig_1", fields: [], stage: "dispatch",
    ...overrides,
  };
}

export function makeContext(overrides: Partial<TrendsPolicyContext> = {}): TrendsPolicyContext {
  return {
    now: NOW, locationApp: "estio", optIn: { enabled: true }, connection: makeConnection(), register: TEST_REGISTER,
    ...overrides,
  };
}

/** A manual-link request: no connection, manual route. */
export function makeManualRequest(overrides: Partial<TrendsRequest> = {}): TrendsRequest {
  return makeRequest({
    operation: "link.manual_submit", route: "manual", provenance: "manual_link", connectionId: null,
    fields: ["url", "platform"], ...overrides,
  });
}
