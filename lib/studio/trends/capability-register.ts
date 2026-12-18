/**
 * Studio Trends phase 1: capability evidence register.
 *
 * Pure data and lookup helpers. Honest default: nothing that calls an external API is
 * `verified`, because no production grant has been probed yet. Only a manual link
 * (no external call) is verified. Promote an entry to `verified` only with a recorded
 * probe on a real grant and a terms review, and update `reviewExpiresOn`.
 */
import type {
  CapabilityEvidence, CapabilityStatus, TrendsAccountType, TrendsOperation,
  TrendsPlatform, TrendsProvenance, TrendsRoute, TrendsScope,
} from "./contract";

export const REGISTER_REVIEWED_ON = "2026-12-18";
const REVIEW_EXPIRES_ON = "2027-06-18";

type Term = CapabilityEvidence["terms"][number];
const terms = (...urls: string[]): readonly Term[] => urls.map(url => ({ url, reviewedOn: REGISTER_REVIEWED_ON }));

const IG_TERMS = terms(
  "https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/",
  "https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery",
  "https://developers.facebook.com/docs/instagram-platform/insights",
  "https://about.fb.com/news/2021/04/how-we-combat-scraping/",
);
const TIKTOK_TERMS = terms(
  "https://developers.tiktok.com/doc/display-api-get-started",
  "https://developers.tiktok.com/products/research-api",
  "https://developers.tiktok.com/products/commercial-content-api",
);
const FB_TERMS = terms(
  "https://developers.facebook.com/docs/graph-api/reference/page/",
  "https://developers.facebook.com/docs/features-reference/page-public-content-access",
);
const YT_TERMS = terms(
  "https://developers.google.com/youtube/v3/docs/videos/list",
  "https://developers.google.com/youtube/terms/developer-policies",
  "https://developers.google.com/youtube/terms/derived-metrics-policy",
  "https://developers.google.com/youtube/v3/guides/push_notifications",
);

const meta90 = { maxDays: 90, basis: "Project default pending Meta Platform Terms review; keep only as long as needed" };
const tiktok30 = { maxDays: 30, basis: "Project default pending TikTok developer terms review" };
const yt30 = { maxDays: 30, basis: "YouTube API Services Developer Policies: refresh or delete non-authorized data within 30 days" };
const NOTHING_STORED = { maxDays: null, basis: "Blocked; nothing may be collected or stored" };
const NO_PROVIDER_DATA = { maxDays: null, basis: "User-supplied link; no provider data collected" };

interface Spec {
  platform: TrendsPlatform;
  accountType: TrendsAccountType;
  scope: TrendsScope;
  operation: TrendsOperation;
  status: CapabilityStatus;
  terms: readonly Term[];
  retention: { maxDays: number | null; basis: string };
  provenance?: TrendsProvenance;
  route?: TrendsRoute;
  connection?: "required" | "not_required";
  permissions?: readonly string[];
  productAccess?: readonly string[];
  appReview?: boolean;
  fields?: readonly string[];
  blockedReason?: string;
  notes?: string;
}

const DEFAULT_PROVENANCE: Record<TrendsOperation, TrendsProvenance> = {
  "link.manual_submit": "manual_link",
  "post.read_public_metadata": "on_demand_api",
  "post.read_public_metrics": "on_demand_api",
  "account.read_own_media": "on_demand_api",
  "account.read_own_insights": "on_demand_api",
  "account.discover_public": "on_demand_api",
  "monitor.schedule": "scheduled_monitor",
  "score.derive": "derived_score",
  "media.access": "media",
  "processing.run": "processing",
};

function entry(s: Spec): CapabilityEvidence {
  const route: TrendsRoute = s.route ?? (s.operation === "link.manual_submit" ? "manual" : "api_hosted");
  const connection = s.connection ?? (s.operation === "link.manual_submit" || s.operation === "score.derive" ? "not_required" : "required");
  const e: CapabilityEvidence = {
    id: `${s.platform}.${s.accountType}.${s.scope}.${s.operation}.${route}`,
    apps: ["estio", "substo"],
    platform: s.platform,
    accountType: s.accountType,
    operation: s.operation,
    scope: s.scope,
    routes: [route],
    provenance: s.provenance ?? DEFAULT_PROVENANCE[s.operation],
    status: s.status,
    connection,
    requiredGrant: { permissions: s.permissions ?? [], productAccess: s.productAccess ?? [], appReview: s.appReview ?? false },
    allowedFields: s.status === "blocked" ? [] : s.fields ?? [],
    retention: { ...s.retention, refreshRenewsOldData: false },
    terms: s.terms,
    reviewExpiresOn: REVIEW_EXPIRES_ON,
    ...(s.blockedReason ? { blockedReason: s.blockedReason } : {}),
    ...(s.notes ? { notes: s.notes } : {}),
  };
  return e;
}

const unverified = "documented_unverified" as const;

function manualEntries(platform: TrendsPlatform, accountType: TrendsAccountType, t: readonly Term[]): CapabilityEvidence[] {
  return (["rival_public", "own_account"] as const).map(scope => entry({
    platform, accountType, scope, operation: "link.manual_submit", status: "verified", terms: t,
    retention: NO_PROVIDER_DATA, fields: ["url", "platform", "externalId", "format"],
  }));
}

function blocked(
  platform: TrendsPlatform, accountType: TrendsAccountType, scope: TrendsScope, operation: TrendsOperation,
  t: readonly Term[], reason: string, productAccess: readonly string[] = [],
): CapabilityEvidence {
  return entry({ platform, accountType, scope, operation, status: "blocked", terms: t, retention: NOTHING_STORED, blockedReason: reason, productAccess });
}

const NO_MEDIA = "No permission to download or process other accounts' media";

// ---- Instagram -------------------------------------------------------------
const igRivalPerms = ["instagram_basic", "pages_show_list", "pages_read_engagement"] as const;
const instagram: CapabilityEntries = [
  ...manualEntries("instagram", "instagram_professional", IG_TERMS),
  // A public post link is a URL a person chose; it works for personal accounts too.
  ...manualEntries("instagram", "instagram_personal", IG_TERMS),
  entry({
    platform: "instagram", accountType: "instagram_professional", scope: "own_account", operation: "account.read_own_media",
    status: unverified, terms: IG_TERMS, retention: meta90, permissions: ["instagram_basic", "pages_show_list"], appReview: true,
    fields: ["id", "permalink", "timestamp", "media_type", "media_product_type", "caption", "like_count", "comments_count", "thumbnail_url"],
  }),
  entry({
    platform: "instagram", accountType: "instagram_professional", scope: "own_account", operation: "monitor.schedule",
    status: unverified, terms: IG_TERMS, retention: meta90, permissions: ["instagram_basic", "pages_show_list"], appReview: true, fields: [],
    notes: "Phase 3: scheduled reads of the owner's own media. Same grant as account.read_own_media; verify after that read is probed.",
  }),
  entry({
    platform: "instagram", accountType: "instagram_professional", scope: "own_account", operation: "account.read_own_insights",
    status: unverified, terms: IG_TERMS, retention: meta90, permissions: ["instagram_manage_insights"], appReview: true,
    fields: ["views", "reach", "saved", "likes", "comments", "shares", "total_interactions"],
  }),
  entry({
    platform: "instagram", accountType: "instagram_professional", scope: "rival_public", operation: "account.discover_public",
    status: unverified, terms: IG_TERMS, retention: meta90, permissions: igRivalPerms, appReview: true,
    fields: ["username", "followers_count", "media_count", "media.id", "media.permalink", "media.timestamp", "media.media_type",
      "media.media_product_type", "media.caption", "media.like_count", "media.comments_count"],
    notes: "Rival plays, reach and saves are not exposed. like_count may be hidden by the owner; record it as hidden, never zero.",
  }),
  entry({
    platform: "instagram", accountType: "instagram_professional", scope: "rival_public", operation: "post.read_public_metrics",
    status: unverified, terms: IG_TERMS, retention: meta90, permissions: igRivalPerms, appReview: true,
    fields: ["like_count", "comments_count"],
    notes: "like_count may be hidden by the owner.",
  }),
  entry({
    platform: "instagram", accountType: "instagram_professional", scope: "rival_public", operation: "monitor.schedule",
    status: unverified, terms: IG_TERMS, retention: meta90, permissions: igRivalPerms, appReview: true, fields: [],
  }),
  entry({
    platform: "instagram", accountType: "instagram_professional", scope: "rival_public", operation: "score.derive",
    status: unverified, terms: IG_TERMS, retention: meta90, connection: "not_required", fields: ["lift", "pace", "sample_size"],
  }),
  blocked("instagram", "instagram_professional", "rival_public", "media.access", IG_TERMS, NO_MEDIA),
  blocked("instagram", "instagram_professional", "rival_public", "processing.run", IG_TERMS, NO_MEDIA),
  blocked("instagram", "instagram_professional", "rival_public", "account.read_own_insights", IG_TERMS,
    "Insights are owner-only; rival plays, reach and saves are not available"),
  ...(["rival_public", "own_account"] as const).flatMap(scope =>
    (["account.discover_public", "account.read_own_media", "monitor.schedule"] as const)
      .filter(op => !(scope === "own_account" && op === "account.discover_public"))
      .filter(op => !(scope === "rival_public" && op === "account.read_own_media"))
      .map(op => blocked("instagram", "instagram_personal", scope, op, IG_TERMS,
        "Instagram Graph API covers professional accounts only; personal accounts have no equivalent coverage"))),
];

// ---- TikTok ----------------------------------------------------------------
const tiktokReason = "Display API returns only the authorizing user's data; Research API is restricted to eligible researchers and Commercial Content API covers a different dataset; no approved route for unattended rival metrics";
const tiktok: CapabilityEntries = [
  ...manualEntries("tiktok", "tiktok_user", TIKTOK_TERMS),
  entry({
    platform: "tiktok", accountType: "tiktok_user", scope: "own_account", operation: "account.read_own_media",
    status: unverified, terms: TIKTOK_TERMS, retention: tiktok30, permissions: ["user.info.basic", "video.list"],
    productAccess: ["display_api"], appReview: true,
    fields: ["id", "title", "create_time", "share_url", "cover_image_url", "duration", "view_count", "like_count", "comment_count", "share_count"],
  }),
  entry({
    platform: "tiktok", accountType: "tiktok_user", scope: "own_account", operation: "monitor.schedule",
    status: unverified, terms: TIKTOK_TERMS, retention: tiktok30, permissions: ["user.info.basic", "video.list"],
    productAccess: ["display_api"], appReview: true, fields: [],
    notes: "Phase 3: scheduled reads of the owner's own videos. Same grant as account.read_own_media; verify after that read is probed.",
  }),
  blocked("tiktok", "tiktok_user", "own_account", "account.read_own_insights", TIKTOK_TERMS,
    "Display API exposes counts only, no insights", ["display_api"]),
  ...(["account.discover_public", "post.read_public_metrics", "post.read_public_metadata", "monitor.schedule"] as const)
    .map(op => blocked("tiktok", "tiktok_user", "rival_public", op, TIKTOK_TERMS, tiktokReason, ["display_api"])),
  blocked("tiktok", "tiktok_user", "rival_public", "media.access", TIKTOK_TERMS, NO_MEDIA, ["display_api"]),
  blocked("tiktok", "tiktok_user", "rival_public", "processing.run", TIKTOK_TERMS, NO_MEDIA, ["display_api"]),
];

// ---- Facebook --------------------------------------------------------------
const fbRival = { terms: FB_TERMS, retention: meta90, permissions: ["pages_read_engagement"], productAccess: ["page_public_content_access"] } as const;
const facebook: CapabilityEntries = [
  ...manualEntries("facebook", "facebook_page", FB_TERMS),
  ...manualEntries("facebook", "facebook_profile", FB_TERMS),
  entry({
    platform: "facebook", accountType: "facebook_page", scope: "own_account", operation: "account.read_own_media",
    status: unverified, terms: FB_TERMS, retention: meta90, permissions: ["pages_show_list", "pages_read_engagement"], appReview: true,
    fields: ["id", "created_time", "permalink_url", "message", "shares", "reactions_total", "comments_total"],
  }),
  entry({
    platform: "facebook", accountType: "facebook_page", scope: "own_account", operation: "monitor.schedule",
    status: unverified, terms: FB_TERMS, retention: meta90, permissions: ["pages_show_list", "pages_read_engagement"], appReview: true, fields: [],
    notes: "Phase 3: scheduled reads of a managed Page's posts. Same grant as account.read_own_media; verify after that read is probed.",
  }),
  entry({
    platform: "facebook", accountType: "facebook_page", scope: "own_account", operation: "account.read_own_insights",
    status: unverified, terms: FB_TERMS, retention: meta90, permissions: ["pages_read_engagement", "read_insights"], appReview: true,
    fields: ["post_impressions", "post_impressions_unique", "post_video_views"],
  }),
  entry({
    platform: "facebook", accountType: "facebook_page", scope: "rival_public", operation: "account.discover_public",
    status: unverified, ...fbRival, appReview: true,
    fields: ["id", "name", "followers_count", "posts.id", "posts.created_time", "posts.permalink_url", "posts.message"],
  }),
  entry({
    platform: "facebook", accountType: "facebook_page", scope: "rival_public", operation: "post.read_public_metrics",
    status: unverified, ...fbRival, appReview: true, fields: ["reactions_total", "comments_total", "shares"],
  }),
  entry({
    platform: "facebook", accountType: "facebook_page", scope: "rival_public", operation: "monitor.schedule",
    status: unverified, ...fbRival, appReview: true, fields: [],
  }),
  entry({
    platform: "facebook", accountType: "facebook_page", scope: "rival_public", operation: "score.derive",
    status: unverified, terms: FB_TERMS, retention: meta90, connection: "not_required", fields: ["lift", "pace", "sample_size"],
  }),
  blocked("facebook", "facebook_page", "rival_public", "account.read_own_insights", FB_TERMS,
    "A Page post grant does not give access to rival video insights"),
  blocked("facebook", "facebook_page", "rival_public", "media.access", FB_TERMS, NO_MEDIA),
  blocked("facebook", "facebook_page", "rival_public", "processing.run", FB_TERMS, NO_MEDIA),
  ...(["rival_public", "own_account"] as const).flatMap(scope =>
    (["account.discover_public", "account.read_own_media", "monitor.schedule"] as const)
      .filter(op => !(scope === "own_account" && op === "account.discover_public"))
      .filter(op => !(scope === "rival_public" && op === "account.read_own_media"))
      .map(op => blocked("facebook", "facebook_profile", scope, op, FB_TERMS,
        "Personal profiles, private groups and personal feeds are excluded from unattended collection"))),
];

// ---- YouTube ---------------------------------------------------------------
const ytRival = { terms: YT_TERMS, retention: yt30, connection: "not_required" } as const;
const youtube: CapabilityEntries = [
  ...manualEntries("youtube", "youtube_channel", YT_TERMS),
  entry({
    platform: "youtube", accountType: "youtube_channel", scope: "rival_public", operation: "post.read_public_metadata",
    status: unverified, ...ytRival,
    fields: ["id", "title", "channelId", "channelTitle", "publishedAt", "thumbnailUrl", "duration", "liveBroadcastContent"],
  }),
  entry({
    platform: "youtube", accountType: "youtube_channel", scope: "rival_public", operation: "post.read_public_metrics",
    status: unverified, ...ytRival, fields: ["viewCount", "likeCount", "commentCount"],
  }),
  entry({
    platform: "youtube", accountType: "youtube_channel", scope: "rival_public", operation: "monitor.schedule",
    status: unverified, ...ytRival, fields: [],
  }),
  entry({
    platform: "youtube", accountType: "youtube_channel", scope: "rival_public", operation: "score.derive",
    status: unverified, ...ytRival, fields: ["lift", "pace", "sample_size"],
    notes: "Confirm the derived metrics amendment covers this comparison, ranking and storage before verifying.",
  }),
  entry({
    platform: "youtube", accountType: "youtube_channel", scope: "own_account", operation: "account.read_own_media",
    status: unverified, terms: YT_TERMS, retention: yt30, permissions: ["https://www.googleapis.com/auth/youtube.readonly"], appReview: true,
    fields: ["id", "title", "publishedAt", "thumbnailUrl", "duration", "viewCount", "likeCount", "commentCount"],
  }),
  entry({
    platform: "youtube", accountType: "youtube_channel", scope: "own_account", operation: "monitor.schedule",
    status: unverified, terms: YT_TERMS, retention: yt30, permissions: ["https://www.googleapis.com/auth/youtube.readonly"], appReview: true, fields: [],
    notes: "Phase 3: scheduled reads of the owner's own uploads. Same grant as account.read_own_media; verify after that read is probed.",
  }),
  entry({
    platform: "youtube", accountType: "youtube_channel", scope: "own_account", operation: "account.read_own_insights",
    status: unverified, terms: YT_TERMS, retention: yt30, permissions: ["https://www.googleapis.com/auth/yt-analytics.readonly"], appReview: true,
    fields: ["views", "estimatedMinutesWatched", "averageViewDuration", "likes", "comments", "shares"],
  }),
  blocked("youtube", "youtube_channel", "rival_public", "media.access", YT_TERMS,
    "Developer policies prohibit downloading or caching audiovisual content without authorization"),
  blocked("youtube", "youtube_channel", "rival_public", "processing.run", YT_TERMS,
    "Developer policies prohibit downloading or caching audiovisual content without authorization"),
];

type CapabilityEntries = CapabilityEvidence[];

export const CAPABILITY_REGISTER: readonly CapabilityEvidence[] = Object.freeze([
  ...instagram, ...tiktok, ...facebook, ...youtube,
]);

export interface EvidenceQuery {
  platform: TrendsPlatform;
  accountType: TrendsAccountType;
  operation: TrendsOperation;
  scope: TrendsScope;
  route: TrendsRoute;
}

/** The single matching entry, or null. Throws when the register has duplicates for one key. */
export function findEvidence(register: readonly CapabilityEvidence[], q: EvidenceQuery): CapabilityEvidence | null {
  const matches = register.filter(e =>
    e.platform === q.platform && e.accountType === q.accountType && e.operation === q.operation &&
    e.scope === q.scope && e.routes.includes(q.route));
  if (matches.length > 1) throw new Error(`Duplicate capability evidence for ${q.platform}/${q.accountType}/${q.scope}/${q.operation}/${q.route}.`);
  return matches[0] ?? null;
}

export interface RegisterSummaryRow {
  platform: TrendsPlatform;
  accountType: TrendsAccountType;
  scope: TrendsScope;
  operation: TrendsOperation;
  status: CapabilityStatus;
  reason: string;
}

/** Rows for documentation tables. */
export function registerSummary(register: readonly CapabilityEvidence[]): RegisterSummaryRow[] {
  return register.map(e => ({
    platform: e.platform, accountType: e.accountType, scope: e.scope, operation: e.operation, status: e.status,
    reason: e.status === "blocked" ? e.blockedReason ?? "Blocked"
      : e.status === "verified" ? "Verified by probe or no external call"
      : "Documented by the provider; not yet probed on a production grant",
  }));
}
