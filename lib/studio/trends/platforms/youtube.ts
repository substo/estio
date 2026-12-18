/**
 * YouTube Data API v3 read-only client.
 *
 * `auth` is either an OAuth access token (Authorization header) or an API key (`key`
 * query parameter, scrubbed from every error by the fetch layer).
 */
import { TrendsFetchError, assertLimit, assertOpaqueCursor, type ReadOnlyFetch } from "../http/read-only-fetch";
import type { JsonObject } from "./instagram";

export type YoutubeAuth = { accessToken: string; apiKey?: undefined } | { apiKey: string; accessToken?: undefined };

const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_PATTERN = /^[A-Za-z0-9_-]{10,64}$/;
const CHANNEL_ID_PATTERN = /^UC[A-Za-z0-9_-]{22}$/;

export function isYoutubeChannelId(value: unknown): value is string {
  return typeof value === "string" && CHANNEL_ID_PATTERN.test(value);
}

/** The uploads playlist of a channel: `UU` + the channel id without its `UC` prefix. null when the id is not a channel id. */
export function uploadsPlaylistId(channelId: unknown): string | null {
  return isYoutubeChannelId(channelId) ? `UU${channelId.slice(2)}` : null;
}

export function isYoutubeVideoId(value: unknown): value is string {
  return typeof value === "string" && VIDEO_ID_PATTERN.test(value);
}

export function createYoutubeClient(options: { http: ReadOnlyFetch }) {
  const { http } = options;

  function get(resource: string, params: Record<string, string>, auth: YoutubeAuth): Promise<JsonObject> {
    const url = new URL(`https://www.googleapis.com/youtube/v3/${resource}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    if (auth && typeof auth.accessToken === "string") return http.request({ platform: "youtube", url: url.href, token: auth.accessToken });
    if (auth && typeof auth.apiKey === "string") return http.request({ platform: "youtube", url: url.href, apiKey: auth.apiKey });
    throw new TrendsFetchError("blocked_request");
  }

  return {
    /** Video metadata, statistics and duration for up to 50 ids. Missing, private or removed ids are absent from `items`. */
    videos(ids: readonly string[], auth: YoutubeAuth): Promise<JsonObject> {
      const unique = [...new Set(ids)];
      if (unique.length < 1 || unique.length > 50 || !unique.every(isYoutubeVideoId)) throw new TrendsFetchError("blocked_request");
      return get("videos", { part: "snippet,statistics,contentDetails", id: unique.join(","), maxResults: "50" }, auth);
    },

    /**
     * One page of a playlist's video ids, newest first (an uploads playlist is `UU` + the channel id without `UC`).
     * Works with an API key or a token. Ids that are private or deleted are not listed by the provider.
     */
    async playlistVideos(playlistId: string, auth: YoutubeAuth, pageToken?: string, maxResults = 50): Promise<{ videoIds: string[]; nextPageToken: string | null }> {
      if (typeof playlistId !== "string" || !PLAYLIST_ID_PATTERN.test(playlistId)) throw new TrendsFetchError("blocked_request");
      const limit = assertLimit(maxResults, 50);
      const body = await get("playlistItems", {
        part: "contentDetails", playlistId, maxResults: String(limit), ...(pageToken !== undefined ? { pageToken: assertOpaqueCursor(pageToken) } : {}),
      }, auth);
      const items = Array.isArray(body.items) ? body.items : [];
      const videoIds = [...new Set(items.map(item => ((item as JsonObject | null)?.contentDetails as JsonObject | undefined)?.videoId).filter(isYoutubeVideoId))];
      return { videoIds, nextPageToken: typeof body.nextPageToken === "string" && body.nextPageToken ? body.nextPageToken : null };
    },

    /** The authorizing channel's latest uploads (needs an access token): ids plus the next page token. */
    async ownUploads(auth: YoutubeAuth, pageToken?: string, maxResults = 20, expectedChannelId?: string): Promise<{ videoIds: string[]; nextPageToken: string | null; playlistItems: JsonObject }> {
      if (!auth || typeof auth.accessToken !== "string") throw new TrendsFetchError("blocked_request");
      const limit = assertLimit(maxResults, 20);
      const channels = await get("channels", { part: "contentDetails", mine: "true" }, auth);
      const itemsForOwner = Array.isArray(channels.items) ? channels.items as JsonObject[] : [];
      const first = expectedChannelId ? itemsForOwner.find(item => item?.id === expectedChannelId) : itemsForOwner[0];
      const details = first?.contentDetails as JsonObject | undefined;
      const playlistId = (details?.relatedPlaylists as JsonObject | undefined)?.uploads;
      if (typeof playlistId !== "string" || !PLAYLIST_ID_PATTERN.test(playlistId)) throw new TrendsFetchError("not_found");
      const playlistItems = await get("playlistItems", {
        part: "contentDetails", playlistId, maxResults: String(limit), ...(pageToken !== undefined ? { pageToken: assertOpaqueCursor(pageToken) } : {}),
      }, auth);
      const items = Array.isArray(playlistItems.items) ? playlistItems.items : [];
      const videoIds = [...new Set(items.map(item => ((item as JsonObject | null)?.contentDetails as JsonObject | undefined)?.videoId).filter(isYoutubeVideoId))];
      return {
        videoIds,
        nextPageToken: typeof playlistItems.nextPageToken === "string" && playlistItems.nextPageToken ? playlistItems.nextPageToken : null,
        playlistItems,
      };
    },
  };
}

export type YoutubeClient = ReturnType<typeof createYoutubeClient>;
