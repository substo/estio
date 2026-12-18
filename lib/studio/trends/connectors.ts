/**
 * Studio Trends phase 1: production read-only connectors.
 *
 * `runTrendsConnector` runs one official-API read, and only with a `CapabilityGrant`
 * issued by the capability policy at stage "pre_external" on the "api_hosted" route.
 * It never writes to a platform, never downloads media and never stores a thumbnail
 * binary. It keeps only fields the grant allows and lists the rest by name.
 *
 * Rules applied to every provider item:
 * - A count that is absent or null in an item that otherwise returned is recorded as
 *   state "hidden" with value null. Never 0.
 * - `id` is the join key for observations and is always kept. Every other field needs
 *   to be in `grant.allowedFields`. For Instagram discovery and Facebook public pages,
 *   post fields use the prefixed name (`media.like_count`, `posts.message`).
 * - Account-level allowed fields (username, followers_count, name, ...) are copied into
 *   each post's `fields`, because the result contract has no account-level slot.
 * - YouTube formats are never inferred from duration. A video is a `short` only when the
 *   caller says its URL was /shorts/ (`shortsVideoIds`).
 */
import { isIssuedGrant } from "./capability-policy";
import type {
  CapabilityGrant, TrendsConnectorResult, TrendsObservation, TrendsPlatform, TrendsPost, TrendsPostFormat, TrendsScope,
} from "./contract";
import { TRENDS_PLATFORMS } from "./contract";
import { observationDeleteBy } from "./retention";
import {
  DEFAULT_META_GRAPH_VERSION, createReadOnlyFetch, type TrendsFetcher,
} from "./http/read-only-fetch";
import { INSTAGRAM_INSIGHT_METRICS, createInstagramClient, type InstagramInsightMetric } from "./platforms/instagram";
import { createFacebookClient } from "./platforms/facebook";
import { createTikTokClient } from "./platforms/tiktok";
import { createYoutubeClient, isYoutubeVideoId, uploadsPlaylistId } from "./platforms/youtube";

export type TrendsConnectorErrorCode = "grant_invalid" | "unsupported_operation" | "missing_credential" | "invalid_input";

export class TrendsConnectorError extends Error {
  readonly code: TrendsConnectorErrorCode;
  constructor(code: TrendsConnectorErrorCode) {
    super(`Trends connector refused: ${code}.`);
    this.name = "TrendsConnectorError";
    this.code = code;
  }
}

export interface TrendsConnectorInput {
  /** Instagram: the connected professional account's user id (own media, insights, discovery caller). */
  igUserId?: string;
  /** Instagram discovery: the public professional account to read. */
  username?: string;
  /** Instagram insights: media ids (max 10). */
  mediaIds?: readonly string[];
  /** Facebook own posts: a managed Page id. */
  pageId?: string;
  /** Facebook discovery: a public Page id or vanity name. */
  page?: string;
  /**
   * Video ids to read (YouTube: public reads and own reads, max 50; TikTok own videos, max 20). Ids the provider does not return
   * are simply absent from the result: the caller decides whether that means removed.
   */
  videoIds?: readonly string[];
  /** YouTube public discovery (needs `apiKey`): the channel whose uploads playlist is read, one page at a time with `cursor`. */
  channelId?: string;
  /** Scheduled YouTube reads accept videos only from this channel. */
  expectedChannelId?: string;
  /** Additional video ids to reconcile with a scheduled own uploads page. */
  additionalVideoIds?: readonly string[];
  /** YouTube: ids whose submitted URL was /shorts/. The only way a video becomes `short`. */
  shortsVideoIds?: readonly string[];
  limit?: number;
  /** Provider cursor from a previous result's `nextCursor`. */
  cursor?: string | null;
}

export interface TrendsConnectorDeps {
  fetcher: TrendsFetcher;
  /** OAuth access token: Meta, TikTok, or YouTube own reads. */
  token?: string;
  /** YouTube API key for public reads. */
  apiKey?: string;
  metaGraphVersion?: string;
  now?: () => Date;
}

const SUPPORTED: Readonly<Record<string, TrendsScope>> = Object.freeze({
  "instagram:account.discover_public": "rival_public",
  "instagram:account.read_own_media": "own_account",
  "instagram:account.read_own_insights": "own_account",
  "facebook:account.read_own_media": "own_account",
  "facebook:account.discover_public": "rival_public",
  "tiktok:account.read_own_media": "own_account",
  "youtube:post.read_public_metadata": "rival_public",
  "youtube:post.read_public_metrics": "rival_public",
  "youtube:account.read_own_media": "own_account",
});

function assertGrant(grant: CapabilityGrant): void {
  const ok = isIssuedGrant(grant) &&
    grant.kind === "trends_capability_grant" && Object.isFrozen(grant) &&
    grant.stage === "pre_external" && grant.route === "api_hosted" &&
    typeof grant.evidenceId === "string" && grant.evidenceId.length > 0 &&
    typeof grant.provenance === "string" && typeof grant.operation === "string" &&
    (TRENDS_PLATFORMS as readonly string[]).includes(grant.platform) &&
    Array.isArray(grant.allowedFields) && Object.isFrozen(grant.allowedFields) &&
    (grant.retentionMaxDays === null || (typeof grant.retentionMaxDays === "number" && grant.retentionMaxDays >= 0));
  if (!ok) throw new TrendsConnectorError("grant_invalid");
}

type Json = Record<string, unknown>;
const isRecord = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const asArray = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const safeName = (name: string): string | null => (/^[A-Za-z0-9_.]{1,64}$/.test(name) ? name : null);

function scalar(value: unknown): string | number | boolean | null {
  if (typeof value === "string") return value.slice(0, 10_000);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "boolean") return value;
  return null;
}

function toIso(value: unknown, epochSeconds = false): string | null {
  if (epochSeconds) {
    if (typeof value !== "number" || !Number.isFinite(value)) return null;
    const date = new Date(value * 1000);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  if (typeof value !== "string") return null;
  // Meta writes offsets as +0000.
  const ms = Date.parse(value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function httpsUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try { return new URL(value).protocol === "https:" ? value.slice(0, 2048) : null; } catch { return null; }
}

type CountState = { state: "observed"; value: number } | { state: "hidden" } | { state: "unavailable" };

/** Absent or null = hidden (never 0). Numbers and digit strings = observed. Anything else = unavailable. */
function toCount(value: unknown): CountState {
  if (value === undefined || value === null) return { state: "hidden" };
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) return { state: "observed", value };
  if (typeof value === "string" && /^\d{1,15}$/.test(value)) return { state: "observed", value: Number(value) };
  return { state: "unavailable" };
}

interface CountSpec { name: string; value: unknown; metric: string; definition: string }

interface PostSpec {
  platform: TrendsPlatform;
  externalId: string | null;
  authorExternalId: string | null;
  /** Non-count provider values keyed by allowed (possibly prefixed) name. `undefined` means not returned. */
  values: Record<string, unknown>;
  counts: CountSpec[];
  /** Other field names the provider returned that this connector does not model. */
  extraNames: string[];
  urlName?: string;
  /** Used when the URL is derived from the id (YouTube) rather than returned. */
  derivedUrl?: string | null;
  timeName?: string;
  timeIsEpochSeconds?: boolean;
  format: (allowedValue: (name: string) => unknown) => TrendsPostFormat;
}

class Collector {
  readonly posts: TrendsPost[] = [];
  readonly observations: TrendsObservation[] = [];
  readonly dropped = new Set<string>();
  readonly #allowed: ReadonlySet<string>;

  constructor(readonly grant: CapabilityGrant, readonly observedAt: string) {
    this.#allowed = new Set(grant.allowedFields);
  }

  allows(name: string): boolean { return this.#allowed.has(name); }
  drop(name: string): void { const safe = safeName(name); this.dropped.add(safe ?? "unknown"); }

  addPost(spec: PostSpec): void {
    const fields: TrendsPost["fields"] = {};
    for (const [name, value] of Object.entries(spec.values)) {
      if (value === undefined) continue;
      if (!this.allows(name)) { this.drop(name); continue; }
      fields[name] = scalar(value);
    }
    for (const extra of spec.extraNames) this.drop(extra);

    const allowedValue = (name: string): unknown => (this.allows(name) ? spec.values[name] : undefined);
    const url = spec.derivedUrl ?? (spec.urlName && this.allows(spec.urlName) ? httpsUrl(spec.values[spec.urlName]) : null);
    const publishedAt = spec.timeName && this.allows(spec.timeName) ? toIso(spec.values[spec.timeName], spec.timeIsEpochSeconds) : null;
    this.posts.push({
      platform: spec.platform,
      externalId: spec.externalId,
      canonicalUrl: url ?? null,
      authorExternalId: spec.authorExternalId,
      format: spec.format(allowedValue),
      publishedAt,
      fields,
    });

    for (const count of spec.counts) {
      if (!this.allows(count.name)) {
        if (count.value !== undefined && count.value !== null) this.drop(count.name);
        continue;
      }
      if (spec.externalId === null) continue;
      this.#observe(spec.platform, spec.externalId, count.metric, count.definition, toCount(count.value));
    }
  }

  addObservation(platform: TrendsPlatform, externalPostId: string, name: string, metric: string, definition: string, state: CountState): void {
    if (!this.allows(name)) { if (state.state === "observed") this.drop(name); return; }
    this.#observe(platform, externalPostId, metric, definition, state);
  }

  #observe(platform: TrendsPlatform, externalPostId: string, metric: string, definition: string, state: CountState): void {
    this.observations.push({
      platform, externalPostId, metric, definition,
      value: state.state === "observed" ? state.value : null,
      state: state.state,
      observedAt: this.observedAt,
      provenance: this.grant.provenance,
      evidenceId: this.grant.evidenceId,
      deleteBy: observationDeleteBy(this.grant, this.observedAt),
    });
  }

  result(nextCursor: string | null): TrendsConnectorResult {
    return {
      grantEvidenceId: this.grant.evidenceId,
      posts: this.posts,
      observations: this.observations,
      droppedFields: [...this.dropped].sort(),
      nextCursor,
    };
  }
}

const idOf = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 && value.length <= 255 ? value
    : typeof value === "number" && Number.isSafeInteger(value) ? String(value) : null;

const extras = (item: Json, known: readonly string[], prefix = ""): string[] =>
  Object.keys(item).filter(key => !known.includes(key)).map(key => `${prefix}${key}`);

/** Meta paging: a cursor is returned only when the provider says another page exists. */
function metaNextCursor(paging: unknown): string | null {
  if (!isRecord(paging) || typeof paging.next !== "string") return null;
  const after = isRecord(paging.cursors) ? paging.cursors.after : null;
  return typeof after === "string" && after ? after : null;
}

function instagramFormat(mediaType: unknown, productType: unknown): TrendsPostFormat {
  if (productType === "REELS") return "reel";
  if (productType === "STORY") return "story";
  if (mediaType === "CAROUSEL_ALBUM") return "carousel";
  if (productType === "FEED" && mediaType === "IMAGE") return "image";
  return "unknown";
}

const IG_ITEM_KEYS = ["id", "permalink", "timestamp", "media_type", "media_product_type", "caption", "like_count", "comments_count", "thumbnail_url"] as const;

function instagramMediaSpec(item: Json, prefix: string, authorExternalId: string | null, account: Json): PostSpec {
  const values: Record<string, unknown> = {};
  for (const key of IG_ITEM_KEYS) if (key !== "id" && key !== "like_count" && key !== "comments_count" && key in item) values[`${prefix}${key}`] = item[key];
  for (const [key, value] of Object.entries(account)) values[key] = value;
  return {
    platform: "instagram",
    externalId: idOf(item.id),
    authorExternalId,
    values,
    counts: [
      { name: `${prefix}like_count`, value: item.like_count, metric: "likes", definition: "instagram.like_count.v1" },
      { name: `${prefix}comments_count`, value: item.comments_count, metric: "comments", definition: "instagram.comments_count.v1" },
    ],
    extraNames: extras(item, IG_ITEM_KEYS, prefix),
    urlName: `${prefix}permalink`,
    timeName: `${prefix}timestamp`,
    format: allowed => instagramFormat(allowed(`${prefix}media_type`), allowed(`${prefix}media_product_type`)),
  };
}

// ---- Instagram ----------------------------------------------------------------

async function runInstagram(grant: CapabilityGrant, input: TrendsConnectorInput, deps: TrendsConnectorDeps, http: ReturnType<typeof createReadOnlyFetch>, now: () => Date): Promise<TrendsConnectorResult> {
  if (!deps.token) throw new TrendsConnectorError("missing_credential");
  const client = createInstagramClient({ http, token: deps.token, graphVersion: deps.metaGraphVersion ?? DEFAULT_META_GRAPH_VERSION });
  const limit = input.limit ?? 25;

  if (grant.operation === "account.read_own_insights") {
    const ids = input.mediaIds ?? [];
    if (ids.length < 1 || ids.length > 10) throw new TrendsConnectorError("invalid_input");
    const responses: Array<{ id: string; body: Json }> = [];
    for (const id of ids) responses.push({ id, body: await client.mediaInsights(id, INSTAGRAM_INSIGHT_METRICS) });
    const collector = new Collector(grant, now().toISOString());
    for (const { id, body } of responses) {
      const byName = new Map<string, unknown>();
      for (const entry of asArray(body.data)) {
        if (!isRecord(entry) || typeof entry.name !== "string") continue;
        const first = asArray(entry.values)[0];
        byName.set(entry.name, isRecord(first) ? first.value : undefined);
      }
      for (const metric of INSTAGRAM_INSIGHT_METRICS as readonly InstagramInsightMetric[]) {
        // A metric the provider did not return is unavailable (not hidden by an owner, and never 0).
        const value = byName.get(metric);
        const state = value === undefined ? ({ state: "unavailable" } as const) : toCount(value);
        collector.addObservation("instagram", id, metric, metric, `instagram.insights.${metric}.v1`, state);
      }
    }
    return collector.result(null);
  }

  if (grant.operation === "account.read_own_media") {
    if (!input.igUserId) throw new TrendsConnectorError("invalid_input");
    const body = await client.ownMedia(input.igUserId, limit, input.cursor ?? undefined);
    const collector = new Collector(grant, now().toISOString());
    for (const item of asArray(body.data)) if (isRecord(item)) collector.addPost(instagramMediaSpec(item, "", input.igUserId, {}));
    return collector.result(metaNextCursor(body.paging));
  }

  // account.discover_public
  if (!input.igUserId || !input.username) throw new TrendsConnectorError("invalid_input");
  const accountIdAllowed = grant.allowedFields.includes("business_discovery.id");
  const body = await client.businessDiscovery(input.igUserId, input.username, limit, input.cursor ?? undefined, accountIdAllowed);
  const discovery = isRecord(body.business_discovery) ? body.business_discovery : {};
  const accountKeys = ["username", "followers_count", "media_count", "media", "id"];
  const account: Json = {};
  for (const key of ["username", "followers_count", "media_count"]) if (key in discovery) account[key] = discovery[key];
  const collector = new Collector(grant, now().toISOString());
  for (const name of extras(discovery, accountKeys)) collector.drop(name);
  const media = isRecord(discovery.media) ? discovery.media : {};
  const accountId = accountIdAllowed ? idOf(discovery.id) : null;
  for (const item of asArray(media.data)) if (isRecord(item)) collector.addPost(instagramMediaSpec(item, "media.", accountId, account));
  return collector.result(metaNextCursor(media.paging));
}

// ---- Facebook -----------------------------------------------------------------

const FB_POST_KEYS = ["id", "created_time", "permalink_url", "message", "shares", "reactions", "comments", "is_hidden", "is_published"] as const;

function summaryTotal(value: unknown): unknown {
  if (!isRecord(value)) return undefined;
  const summary = value.summary;
  return isRecord(summary) ? summary.total_count : undefined;
}

async function runFacebook(grant: CapabilityGrant, input: TrendsConnectorInput, deps: TrendsConnectorDeps, http: ReturnType<typeof createReadOnlyFetch>, now: () => Date): Promise<TrendsConnectorResult> {
  if (!deps.token) throw new TrendsConnectorError("missing_credential");
  const client = createFacebookClient({ http, token: deps.token, graphVersion: deps.metaGraphVersion ?? DEFAULT_META_GRAPH_VERSION });
  const limit = input.limit ?? 25;

  if (grant.operation === "account.read_own_media") {
    if (!input.pageId) throw new TrendsConnectorError("invalid_input");
    await client.listManagedPages();
    const body = await client.ownPagePosts(input.pageId, limit, input.cursor ?? undefined);
    const collector = new Collector(grant, now().toISOString());
    for (const item of asArray(body.data)) {
      if (!isRecord(item)) continue;
      collector.addPost({
        platform: "facebook",
        externalId: idOf(item.id),
        authorExternalId: input.pageId,
        values: {
          ...(("created_time" in item) ? { created_time: item.created_time } : {}), ...(("permalink_url" in item) ? { permalink_url: item.permalink_url } : {}), ...(("message" in item) ? { message: item.message } : {}),
          // Visibility markers: kept only when the grant names them, otherwise dropped by name.
          ...(("is_hidden" in item) ? { is_hidden: item.is_hidden } : {}), ...(("is_published" in item) ? { is_published: item.is_published } : {}),
        },
        counts: [
          // Facebook leaves `shares` out when it is zero; without a way to tell, record hidden, never 0.
          { name: "shares", value: isRecord(item.shares) ? item.shares.count : undefined, metric: "shares", definition: "facebook.shares.v1" },
          { name: "reactions_total", value: summaryTotal(item.reactions), metric: "reactions", definition: "facebook.reactions_total.v1" },
          { name: "comments_total", value: summaryTotal(item.comments), metric: "comments", definition: "facebook.comments_total.v1" },
        ],
        extraNames: extras(item, FB_POST_KEYS),
        urlName: "permalink_url",
        timeName: "created_time",
        format: () => "unknown",
      });
    }
    return collector.result(metaNextCursor(body.paging));
  }

  // account.discover_public
  if (!input.page) throw new TrendsConnectorError("invalid_input");
  const body = await client.publicPage(input.page, limit);
  const collector = new Collector(grant, now().toISOString());
  const pageId = idOf(body.id);
  const account: Json = {};
  for (const key of ["name", "followers_count"]) if (key in body) account[key] = body[key];
  for (const name of extras(body, ["id", "name", "followers_count", "posts"])) collector.drop(name);
  const posts = isRecord(body.posts) ? body.posts : {};
  for (const item of asArray(posts.data)) {
    if (!isRecord(item)) continue;
    collector.addPost({
      platform: "facebook",
      externalId: idOf(item.id),
      authorExternalId: pageId,
      values: {
        ...account,
        ...(("created_time" in item) ? { "posts.created_time": item.created_time } : {}),
        ...(("permalink_url" in item) ? { "posts.permalink_url": item.permalink_url } : {}),
        ...(("message" in item) ? { "posts.message": item.message } : {}),
      },
      counts: [],
      extraNames: extras(item, ["id", "created_time", "permalink_url", "message"], "posts."),
      urlName: "posts.permalink_url",
      timeName: "posts.created_time",
      format: () => "unknown",
    });
  }
  return collector.result(null);
}

// ---- TikTok -------------------------------------------------------------------

const TIKTOK_VIDEO_KEYS = ["id", "title", "create_time", "share_url", "cover_image_url", "duration", "view_count", "like_count", "comment_count", "share_count", "brand_content_toggle"] as const;

async function runTikTok(grant: CapabilityGrant, input: TrendsConnectorInput, deps: TrendsConnectorDeps, http: ReturnType<typeof createReadOnlyFetch>, now: () => Date): Promise<TrendsConnectorResult> {
  if (!deps.token) throw new TrendsConnectorError("missing_credential");
  const client = createTikTokClient({ http, token: deps.token });
  let cursor: number | undefined;
  if (input.cursor !== undefined && input.cursor !== null) {
    if (!/^\d{1,16}$/.test(input.cursor)) throw new TrendsConnectorError("invalid_input");
    cursor = Number(input.cursor);
  }
  const byIds = input.videoIds !== undefined;
  if (byIds && (input.videoIds!.length < 1 || input.videoIds!.length > 20)) throw new TrendsConnectorError("invalid_input");
  const body = byIds ? await client.queryVideos(input.videoIds!) : await client.listVideos(cursor, input.limit ?? 20);
  const data = isRecord(body.data) ? body.data : {};
  const collector = new Collector(grant, now().toISOString());
  for (const item of asArray(data.videos)) {
    if (!isRecord(item)) continue;
    const values: Record<string, unknown> = {};
    // `brand_content_toggle` is the provider's own disclosure marker; it is kept only when the grant names it.
    for (const key of ["title", "create_time", "share_url", "cover_image_url", "duration", "brand_content_toggle"]) if (key in item) values[key] = item[key];
    collector.addPost({
      platform: "tiktok",
      externalId: idOf(item.id),
      authorExternalId: null,
      values,
      counts: [
        { name: "view_count", value: item.view_count, metric: "views", definition: "tiktok.view_count.v1" },
        { name: "like_count", value: item.like_count, metric: "likes", definition: "tiktok.like_count.v1" },
        { name: "comment_count", value: item.comment_count, metric: "comments", definition: "tiktok.comment_count.v1" },
        { name: "share_count", value: item.share_count, metric: "shares", definition: "tiktok.share_count.v1" },
      ],
      extraNames: extras(item, TIKTOK_VIDEO_KEYS),
      urlName: "share_url",
      timeName: "create_time",
      timeIsEpochSeconds: true,
      format: () => "unknown",
    });
  }
  const next = !byIds && data.has_more === true && typeof data.cursor === "number" && Number.isSafeInteger(data.cursor) ? String(data.cursor) : null;
  return collector.result(next);
}

// ---- YouTube ------------------------------------------------------------------

const YT_SNIPPET_KEYS = ["title", "channelId", "channelTitle", "publishedAt", "thumbnails", "liveBroadcastContent"] as const;
const YT_STATISTICS_KEYS = ["viewCount", "likeCount", "commentCount"] as const;
const YT_ENVELOPE_KEYS = ["kind", "etag", "id", "snippet", "statistics", "contentDetails"] as const;

function youtubeThumbnail(snippet: Json): string | null {
  const thumbnails = isRecord(snippet.thumbnails) ? snippet.thumbnails : {};
  for (const size of ["high", "medium", "default"]) {
    const entry = thumbnails[size];
    const url = isRecord(entry) ? httpsUrl(entry.url) : null;
    if (url) return url;
  }
  return null;
}

async function runYoutube(grant: CapabilityGrant, input: TrendsConnectorInput, deps: TrendsConnectorDeps, http: ReturnType<typeof createReadOnlyFetch>, now: () => Date): Promise<TrendsConnectorResult> {
  const client = createYoutubeClient({ http });
  const shorts = new Set(input.shortsVideoIds ?? []);
  const expected = input.expectedChannelId;
  if (expected !== undefined && !uploadsPlaylistId(expected)) throw new TrendsConnectorError("invalid_input");
  if ([...shorts].some(id => !isYoutubeVideoId(id))) throw new TrendsConnectorError("invalid_input");

  let body: Json;
  let nextCursor: string | null = null;
  if (grant.operation === "account.read_own_media") {
    if (!deps.token) throw new TrendsConnectorError("missing_credential");
    const auth = { accessToken: deps.token } as const;
    if (input.videoIds !== undefined) {
      // Own videos by id (a scheduled re-read). The provider leaves out ids that are private or deleted.
      if (input.videoIds.length < 1 || input.videoIds.length > 50) throw new TrendsConnectorError("invalid_input");
      body = await client.videos(input.videoIds, auth);
    } else {
      const uploads = await client.ownUploads(auth, input.cursor ?? undefined, Math.min(input.limit ?? 20, 20), expected);
      nextCursor = uploads.nextPageToken;
      const ids = [...new Set([...uploads.videoIds, ...input.additionalVideoIds ?? []])];
      body = ids.length ? await client.videos(ids, auth) : { items: [] };
    }
  } else {
    if (!deps.apiKey) throw new TrendsConnectorError("missing_credential");
    const auth = { apiKey: deps.apiKey } as const;
    if (input.channelId !== undefined) {
      // Public discovery: one page of the channel's uploads playlist, then those videos.
      const playlist = uploadsPlaylistId(input.channelId);
      if (!playlist || input.videoIds !== undefined) throw new TrendsConnectorError("invalid_input");
      const page = await client.playlistVideos(playlist, auth, input.cursor ?? undefined, Math.min(input.limit ?? 50, 50));
      nextCursor = page.nextPageToken;
      const ids = [...new Set([...page.videoIds, ...input.additionalVideoIds ?? []])];
      body = ids.length ? await client.videos(ids, auth) : { items: [] };
    } else {
      const ids = input.videoIds ?? [];
      if (ids.length < 1 || ids.length > 50) throw new TrendsConnectorError("invalid_input");
      body = await client.videos(ids, auth);
    }
  }

  const collector = new Collector(grant, now().toISOString());
  for (const item of asArray(body.items)) {
    if (!isRecord(item)) continue;
    const id = idOf(item.id);
    if (!id || !isYoutubeVideoId(id)) continue;
    const snippet = isRecord(item.snippet) ? item.snippet : {};
    if (expected !== undefined && snippet.channelId !== expected) continue;
    const stats = isRecord(item.statistics) ? item.statistics : {};
    const details = isRecord(item.contentDetails) ? item.contentDetails : {};
    const values: Record<string, unknown> = {};
    for (const key of ["title", "channelId", "channelTitle", "publishedAt", "liveBroadcastContent"]) if (key in snippet) values[key] = snippet[key];
    if ("thumbnails" in snippet) values.thumbnailUrl = youtubeThumbnail(snippet);
    if ("duration" in details) values.duration = details.duration;
    collector.addPost({
      platform: "youtube",
      externalId: id,
      authorExternalId: collector.allows("channelId") && typeof snippet.channelId === "string" ? snippet.channelId : null,
      values,
      counts: [
        { name: "viewCount", value: stats.viewCount, metric: "views", definition: "youtube.viewCount.v1" },
        { name: "likeCount", value: stats.likeCount, metric: "likes", definition: "youtube.likeCount.v1" },
        { name: "commentCount", value: stats.commentCount, metric: "comments", definition: "youtube.commentCount.v1" },
      ],
      extraNames: [
        ...extras(item, YT_ENVELOPE_KEYS),
        ...extras(snippet, YT_SNIPPET_KEYS),
        ...extras(details, ["duration"]),
        ...extras(stats, YT_STATISTICS_KEYS),
      ],
      derivedUrl: `https://www.youtube.com/watch?v=${id}`,
      timeName: "publishedAt",
      // Never classified from duration. Only the caller's /shorts/ hint makes a short.
      format: () => (shorts.has(id) ? "short" : "unknown"),
    });
  }
  return collector.result(nextCursor);
}

// ---- Entry point --------------------------------------------------------------

/**
 * Run one read-only connector call. Throws `TrendsConnectorError` before any network
 * call when the grant is not an issued, frozen pre_external api_hosted grant, when the
 * (platform, operation) pair is unsupported, or when the credential is missing.
 */
export async function runTrendsConnector(grant: CapabilityGrant, input: TrendsConnectorInput, deps: TrendsConnectorDeps): Promise<TrendsConnectorResult> {
  assertGrant(grant);
  const expectedScope = Object.hasOwn(SUPPORTED, `${grant.platform}:${grant.operation}`) ? SUPPORTED[`${grant.platform}:${grant.operation}`] : null;
  if (!expectedScope) throw new TrendsConnectorError("unsupported_operation");
  if (grant.scope !== expectedScope) throw new TrendsConnectorError("grant_invalid");
  if (!input || typeof input !== "object") throw new TrendsConnectorError("invalid_input");

  const http = createReadOnlyFetch({ fetcher: deps.fetcher });
  const now = deps.now ?? (() => new Date());
  switch (grant.platform) {
    case "instagram": return runInstagram(grant, input, deps, http, now);
    case "facebook": return runFacebook(grant, input, deps, http, now);
    case "tiktok": return runTikTok(grant, input, deps, http, now);
    default: return runYoutube(grant, input, deps, http, now);
  }
}

