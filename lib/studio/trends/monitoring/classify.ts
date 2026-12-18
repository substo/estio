/**
 * Studio Trends phase 3: classification of provider data. Pure TypeScript.
 *
 * - Formats come only from fields the provider states. A format is never guessed from duration, size or caption.
 * - Metric definitions are versioned strings per provider (`instagram.like_count.v1`). A definition belongs to one provider
 *   and one meaning: a metric from one provider is never stored under another provider's definition.
 * - Precision is `exact` unless the provider rounds or abbreviates a count. No metric this phase reads is documented as
 *   rounded, so each table entry says `exact` and a change to a provider's definition needs a new version string.
 */
import type { TrendsPlatform, TrendsPostFormat } from "../contract";
import type { MonitorPrecision, MonitorVisibility } from "./types";

// ---- Formats ---------------------------------------------------------------------------------------------------------

/**
 * Instagram, from `media_product_type` first and `media_type` second.
 * - `REELS` is a reel (its media_type is VIDEO).
 * - `STORY` is a story.
 * - `CAROUSEL_ALBUM` is a carousel.
 * - `IMAGE` in the `FEED` is an image.
 * - A `VIDEO` that is not a reel (a feed video) stays `unknown`: Instagram does not say how long it is and the format list
 *   has no neutral "video" value, so it must not be called a long video or a reel.
 */
export function classifyInstagramFormat(mediaType: unknown, productType: unknown): TrendsPostFormat {
  if (productType === "REELS") return "reel";
  if (productType === "STORY") return "story";
  if (mediaType === "CAROUSEL_ALBUM") return "carousel";
  if (productType === "FEED" && mediaType === "IMAGE") return "image";
  return "unknown";
}

/** Instagram format from a post's allowed fields, with or without the Business Discovery `media.` prefix. */
export function instagramFormatFromFields(fields: Record<string, unknown>): TrendsPostFormat {
  const pick = (name: string) => fields[`media.${name}`] ?? fields[name];
  return classifyInstagramFormat(pick("media_type"), pick("media_product_type"));
}

/**
 * Facebook, from the permalink the provider returned: `/reel/` or `/reels/` is a reel; `/photo`, `/photos/` or `/photo.php`
 * is an image. Everything else is `unknown`. (A Page's `/videos/` link is not a statement about length.)
 */
export function classifyFacebookFormat(permalink: unknown): TrendsPostFormat {
  if (typeof permalink !== "string") return "unknown";
  let path: string;
  try { path = new URL(permalink).pathname.toLowerCase(); } catch { return "unknown"; }
  if (/(^|\/)reels?\//.test(path)) return "reel";
  if (/(^|\/)photos?(\/|\.php$)/.test(path)) return "image";
  return "unknown";
}

/**
 * YouTube: `short` only when the caller holds a verified `/shorts/` signal for this id (a pasted shorts link, a known
 * contender). Never from duration, aspect ratio or title. A live broadcast the provider marks `live` is `live`. Anything
 * else is `unknown`: the API does not say whether a regular video is long.
 */
export function classifyYoutubeFormat(videoId: string, shortsVideoIds: ReadonlySet<string>, liveBroadcastContent?: unknown): TrendsPostFormat {
  if (shortsVideoIds.has(videoId)) return "short";
  if (liveBroadcastContent === "live") return "live";
  return "unknown";
}

/** TikTok's Display API does not say what kind of video this is. */
export function classifyTikTokFormat(): TrendsPostFormat { return "unknown"; }

// ---- Visibility and sponsorship --------------------------------------------------------------------------------------

/**
 * Visibility from fields the provider states. Facebook: `is_hidden: true` or `is_published: false` is `hidden`.
 * A post the provider no longer returns is not `hidden`: it is reported as removed by the adapter.
 */
export function visibilityFromFields(platform: TrendsPlatform, fields: Record<string, unknown>): MonitorVisibility {
  if (platform === "facebook" && (fields.is_hidden === true || fields.is_published === false)) return "hidden";
  return "visible";
}

/**
 * Sponsored only when the provider marks it. TikTok: `brand_content_toggle` (a boolean the provider returns, kept only when
 * the grant allows it). Every other platform and every post without the marker is `null`: unknown, never `false` by default.
 */
export function sponsoredFromFields(platform: TrendsPlatform, fields: Record<string, unknown>): boolean | null {
  if (platform === "tiktok" && typeof fields.brand_content_toggle === "boolean") return fields.brand_content_toggle;
  return null;
}

// ---- Metric definitions ----------------------------------------------------------------------------------------------

export interface MetricDefinition {
  definition: string;
  precision: MonitorPrecision;
}

/**
 * Every definition string the monitoring layer stores, with the precision the provider documents.
 * Insights metrics (owner-only, Instagram) use their own metric names (`insights_*`) so they can never collide with the
 * public like and comment counts of the same post inside one run (SQL keeps one row per run, contender and metric).
 */
export const METRIC_DEFINITIONS: Readonly<Record<string, MetricDefinition>> = Object.freeze({
  "instagram.like_count.v1": { definition: "instagram.like_count.v1", precision: "exact" },
  "instagram.comments_count.v1": { definition: "instagram.comments_count.v1", precision: "exact" },
  "instagram.insights.views.v1": { definition: "instagram.insights.views.v1", precision: "exact" },
  "instagram.insights.reach.v1": { definition: "instagram.insights.reach.v1", precision: "exact" },
  "instagram.insights.saved.v1": { definition: "instagram.insights.saved.v1", precision: "exact" },
  "instagram.insights.likes.v1": { definition: "instagram.insights.likes.v1", precision: "exact" },
  "instagram.insights.comments.v1": { definition: "instagram.insights.comments.v1", precision: "exact" },
  "instagram.insights.shares.v1": { definition: "instagram.insights.shares.v1", precision: "exact" },
  "instagram.insights.total_interactions.v1": { definition: "instagram.insights.total_interactions.v1", precision: "exact" },
  "facebook.shares.v1": { definition: "facebook.shares.v1", precision: "exact" },
  "facebook.reactions_total.v1": { definition: "facebook.reactions_total.v1", precision: "exact" },
  "facebook.comments_total.v1": { definition: "facebook.comments_total.v1", precision: "exact" },
  "tiktok.view_count.v1": { definition: "tiktok.view_count.v1", precision: "exact" },
  "tiktok.like_count.v1": { definition: "tiktok.like_count.v1", precision: "exact" },
  "tiktok.comment_count.v1": { definition: "tiktok.comment_count.v1", precision: "exact" },
  "tiktok.share_count.v1": { definition: "tiktok.share_count.v1", precision: "exact" },
  "youtube.viewCount.v1": { definition: "youtube.viewCount.v1", precision: "exact" },
  "youtube.likeCount.v1": { definition: "youtube.likeCount.v1", precision: "exact" },
  "youtube.commentCount.v1": { definition: "youtube.commentCount.v1", precision: "exact" },
});

/** The provider a definition belongs to (`instagram.like_count.v1` -> `instagram`), or null when it is not a known definition. */
export function definitionProvider(definition: string): TrendsPlatform | null {
  if (!Object.hasOwn(METRIC_DEFINITIONS, definition)) return null;
  return definition.split(".")[0] as TrendsPlatform;
}

/** Precision of a known definition. An unknown definition is `unknown`, never `exact`. */
export function precisionFor(definition: string): MonitorPrecision {
  return Object.hasOwn(METRIC_DEFINITIONS, definition) ? METRIC_DEFINITIONS[definition].precision : "unknown";
}

/** Names of the owner-only Instagram insights as stored: `insights_<metric>`. */
export function insightsMetricName(metric: string): string {
  return `insights_${metric}`.slice(0, 40);
}
