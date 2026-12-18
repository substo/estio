/**
 * Studio Trends phase 1: shared connector and capability contract.
 *
 * Pure types and constants only. Every module under lib/studio/trends imports its
 * vocabulary from here. See documentation/studio-trends-phase1.md.
 *
 * Default deny: an operation is available only when a verified, unexpired evidence
 * entry covers the exact app, platform, account type, operation, scope and route,
 * and every runtime check (opt-in, membership, connection, permissions, fields) passes.
 */

export const TRENDS_APPS = ["estio", "substo"] as const;
export type TrendsApp = typeof TRENDS_APPS[number];

/** Priority platforms for phase 1. Other platforms are manual links only (no entry, so denied). */
export const TRENDS_PLATFORMS = ["instagram", "tiktok", "facebook", "youtube"] as const;
export type TrendsPlatform = typeof TRENDS_PLATFORMS[number];

/**
 * Real account types, per platform. Each has different official coverage.
 * - instagram_professional: Business or Creator account linked to a Facebook Page (Facebook Login path).
 * - instagram_personal: no equivalent API coverage.
 * - tiktok_user: any TikTok account authorizing the Display API (own data only).
 * - facebook_page: a Facebook Page. Managed (own) and other Pages differ by scope, not type.
 * - facebook_profile: a personal profile. Never collected unattended.
 * - youtube_channel: a YouTube channel.
 */
export const TRENDS_ACCOUNT_TYPES = [
  "instagram_professional", "instagram_personal", "tiktok_user", "facebook_page", "facebook_profile", "youtube_channel",
] as const;
export type TrendsAccountType = typeof TRENDS_ACCOUNT_TYPES[number];

export const PLATFORM_ACCOUNT_TYPES: Record<TrendsPlatform, readonly TrendsAccountType[]> = {
  instagram: ["instagram_professional", "instagram_personal"],
  tiktok: ["tiktok_user"],
  facebook: ["facebook_page", "facebook_profile"],
  youtube: ["youtube_channel"],
};

/**
 * Operations. Each one is checked separately; one never implies another.
 * - link.manual_submit: a person pastes or shares one public post URL. No API call,
 *   no monitoring, no media, no score.
 * - post.read_public_metadata: id, permalink, timestamp, caption/title, format.
 * - post.read_public_metrics: publicly visible counts on posts.
 * - account.read_own_media: the authorizing account's own posts.
 * - account.read_own_insights: owner-only insights (reach, plays, saves).
 * - account.discover_public: read another account's public profile/posts through an
 *   official discovery feature (Instagram Business Discovery, Page Public Content Access).
 * - monitor.schedule: recurring unattended observation.
 * - score.derive: lift, pace, ranking or comparison computed from stored observations.
 * - media.access: download, embed or otherwise access the media file.
 * - processing.run: transcription, AI or other processing of the media.
 */
export const TRENDS_OPERATIONS = [
  "link.manual_submit",
  "post.read_public_metadata",
  "post.read_public_metrics",
  "account.read_own_media",
  "account.read_own_insights",
  "account.discover_public",
  "monitor.schedule",
  "score.derive",
  "media.access",
  "processing.run",
] as const;
export type TrendsOperation = typeof TRENDS_OPERATIONS[number];

/** Where a datum came from. Stored with every observation and grant. */
export const TRENDS_PROVENANCES = [
  "manual_link", "on_demand_api", "scheduled_monitor", "derived_score", "media", "processing",
] as const;
export type TrendsProvenance = typeof TRENDS_PROVENANCES[number];

/** Whose data: the authorizing account itself, or another public account. */
export const TRENDS_SCOPES = ["own_account", "rival_public"] as const;
export type TrendsScope = typeof TRENDS_SCOPES[number];

/**
 * Execution routes.
 * - manual: a person supplies the link; the server only validates it.
 * - api_hosted: official API through the hosted Studio worker.
 * - local_browser / cloud_browser_device: device-bound browser routes. Not available
 *   in phase 1 (isolation tests are a phase 5 gate).
 */
export const TRENDS_ROUTES = ["manual", "api_hosted", "local_browser", "cloud_browser_device"] as const;
export type TrendsRoute = typeof TRENDS_ROUTES[number];
/** Routes the policy can grant in this release. Everything else is route_not_available. */
export const TRENDS_ENABLED_ROUTES: readonly TrendsRoute[] = ["manual", "api_hosted"];

/** When the policy is asked. Commit re-checks revocation and connection version. */
export type TrendsCheckStage = "dispatch" | "pre_external" | "commit";

/**
 * Evidence status.
 * - verified: a recorded probe on this app's real grant returned the allowed fields
 *   repeatedly, and the terms were reviewed. Only this status can be granted.
 * - documented_unverified: official docs suggest it, no probe evidence yet.
 * - blocked: officially unavailable for this account type or scope, or not permitted.
 */
export const CAPABILITY_STATUSES = ["verified", "documented_unverified", "blocked"] as const;
export type CapabilityStatus = typeof CAPABILITY_STATUSES[number];

export interface CapabilityRetention {
  /** Maximum days a stored datum may be kept from its observation time. null = no stored data. */
  maxDays: number | null;
  /** Why this limit (policy name or reason). */
  basis: string;
  /** Always false: refreshing today's value never renews older stored values. */
  readonly refreshRenewsOldData: false;
}

export interface CapabilityEvidence {
  /** Stable id, e.g. "instagram.professional.rival.discover_public.api". */
  id: string;
  /** Apps whose real grant this evidence covers. Each app has its own platform app/client. */
  apps: readonly TrendsApp[];
  platform: TrendsPlatform;
  accountType: TrendsAccountType;
  operation: TrendsOperation;
  scope: TrendsScope;
  routes: readonly TrendsRoute[];
  provenance: TrendsProvenance;
  status: CapabilityStatus;
  /** "not_required": runs with the app's own credential (e.g. a YouTube API key) or no external call. */
  connection: "required" | "not_required";
  /** Permissions/scopes the user connection must hold, and platform product access the app must hold. */
  requiredGrant: { permissions: readonly string[]; productAccess: readonly string[]; appReview: boolean };
  /** Field names the operation may collect and use. Anything else is dropped or denied. */
  allowedFields: readonly string[];
  retention: CapabilityRetention;
  /** Reviewed terms and docs. */
  terms: readonly { url: string; reviewedOn: string }[];
  /** ISO date (YYYY-MM-DD). After this date the entry is denied until reviewed again. */
  reviewExpiresOn: string;
  /** Redacted sample response shape from a probe, when verified. */
  sampleShape?: string;
  /** Required for blocked entries: the precise reason. */
  blockedReason?: string;
  notes?: string;
}

export type TrendsConnectionStatus = "active" | "revoked" | "expired" | "needs_reconnect";

/**
 * A user connection to one platform account. Owned by one account in one app.
 * A connection is private to its owner unless the owner explicitly shared it with a
 * Location for team monitors (sharedLocationIds).
 */
export interface TrendsConnection {
  id: string;
  app: TrendsApp;
  platform: TrendsPlatform;
  /** Clerk user id of the owner in this app. */
  ownerUserId: string;
  accountType: TrendsAccountType;
  grantedPermissions: readonly string[];
  /** Product access the platform app holds (e.g. "page_public_content_access"). */
  productAccess: readonly string[];
  status: TrendsConnectionStatus;
  /** ISO timestamp, or null when the platform grant does not expire. */
  expiresAt: string | null;
  /** Changes on every reconnect/permission change. A grant is bound to one version. */
  version: string;
  sharedLocationIds: readonly string[];
}

export type TrendsRole = "ADMIN" | "MEMBER";

export interface TrendsActor {
  userId: string;
  /** The actor's current role in the requested Location, or null when not a member. */
  role: TrendsRole | null;
}

export interface TrendsRequest {
  app: TrendsApp;
  locationId: string;
  actor: TrendsActor;
  platform: TrendsPlatform;
  /** Account type of the target account (own: must equal the connection's type). */
  accountType: TrendsAccountType;
  operation: TrendsOperation;
  scope: TrendsScope;
  route: TrendsRoute;
  provenance: TrendsProvenance;
  /** Required when the evidence entry says connection "required". */
  connectionId: string | null;
  /** Fields the caller wants. Must be a subset of the evidence allowedFields. Empty = all allowed. */
  fields: readonly string[];
  stage: TrendsCheckStage;
}

export interface TrendsLocationOptIn {
  /** Trends is opt-in per Location. Default false. */
  enabled: boolean;
}

export interface TrendsPolicyContext {
  now: Date;
  /** The app the Location belongs to (Location.authRealm). */
  locationApp: TrendsApp | null;
  optIn: TrendsLocationOptIn;
  connection: TrendsConnection | null;
  register: readonly CapabilityEvidence[];
}

export const TRENDS_DENY_REASONS = [
  "feature_disabled",
  "invalid_request",
  "cross_app",
  "not_member",
  "role_required",
  "route_not_available",
  "provenance_mismatch",
  "capability_unknown",
  "capability_unverified",
  "capability_blocked",
  "capability_review_expired",
  "capability_app_not_covered",
  "monitor_not_permitted",
  "connection_required",
  "connection_missing",
  "connection_app_mismatch",
  "connection_platform_mismatch",
  "connection_not_owned",
  "connection_not_shared_with_location",
  "connection_revoked",
  "connection_expired",
  "connection_needs_reconnect",
  "connection_version_changed",
  "account_type_mismatch",
  "missing_permission",
  "missing_product_access",
  "field_not_permitted",
  "evidence_changed",
  "grant_mismatch",
] as const;
export type TrendsDenyReason = typeof TRENDS_DENY_REASONS[number];

/**
 * Proof that the policy allowed one operation. Connectors accept only a grant.
 * Created only by the capability policy (see capability-policy.ts).
 */
export interface CapabilityGrant {
  readonly kind: "trends_capability_grant";
  readonly evidenceId: string;
  readonly app: TrendsApp;
  readonly locationId: string;
  readonly actorUserId: string;
  readonly platform: TrendsPlatform;
  readonly operation: TrendsOperation;
  readonly scope: TrendsScope;
  readonly route: TrendsRoute;
  readonly provenance: TrendsProvenance;
  readonly connectionId: string | null;
  readonly connectionVersion: string | null;
  readonly allowedFields: readonly string[];
  /** Days each stored datum may be kept from its own observation time; null = nothing may be stored. */
  readonly retentionMaxDays: number | null;
  /** ISO timestamp by which stored data from this grant must be deleted, or null when nothing may be stored. */
  readonly retentionDeadline: string | null;
  readonly decidedAt: string;
  readonly stage: TrendsCheckStage;
}

export type TrendsDecision =
  | { allowed: true; grant: CapabilityGrant }
  | { allowed: false; reason: TrendsDenyReason; detail: string };

/** One normalized post, limited to permitted fields. */
export interface TrendsPost {
  platform: TrendsPlatform;
  /** Stable platform post id, when the platform provides one. */
  externalId: string | null;
  canonicalUrl: string | null;
  authorExternalId: string | null;
  format: TrendsPostFormat;
  publishedAt: string | null;
  /** Only fields allowed by the grant. */
  fields: Record<string, string | number | boolean | null>;
}

export const TRENDS_POST_FORMATS = ["reel", "short", "long_video", "live", "image", "carousel", "text", "story", "unknown"] as const;
export type TrendsPostFormat = typeof TRENDS_POST_FORMATS[number];

/** One metric value at one time. Hidden counts are recorded as hidden, never as zero. */
export interface TrendsObservation {
  platform: TrendsPlatform;
  externalPostId: string;
  /** e.g. "views", "likes", "comments", "shares", "plays". Never mixed across definitions. */
  metric: string;
  /** Provider-specific definition, e.g. "instagram.like_count.v1". */
  definition: string;
  value: number | null;
  state: "observed" | "hidden" | "unavailable";
  observedAt: string;
  provenance: TrendsProvenance;
  evidenceId: string;
  deleteBy: string | null;
}

export interface TrendsConnectorResult {
  grantEvidenceId: string;
  posts: TrendsPost[];
  observations: TrendsObservation[];
  /** Field names the provider returned but the grant did not allow (dropped, not stored). */
  droppedFields: string[];
  nextCursor: string | null;
}
