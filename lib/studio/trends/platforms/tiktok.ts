/**
 * TikTok Display API read-only client. Own account data only (the authorizing user).
 *
 * `listVideos` uses POST because the endpoint takes its paging in a body; it is a read.
 * The fetch layer treats `error.code !== "ok"` as a failure.
 */
import { TrendsFetchError, assertLimit, type ReadOnlyFetch } from "../http/read-only-fetch";
import type { JsonObject } from "./instagram";

export const TIKTOK_USER_FIELDS = "open_id,display_name,follower_count,video_count";
export const TIKTOK_VIDEO_FIELDS = "id,title,create_time,share_url,cover_image_url,duration,view_count,like_count,comment_count,share_count";

export interface TikTokClientOptions {
  http: ReadOnlyFetch;
  /** TikTok user access token. Sent only in the Authorization header. */
  token: string;
}

export function createTikTokClient(options: TikTokClientOptions) {
  const { http, token } = options;
  const urlFor = (path: string, fields: string): string => {
    const url = new URL(`https://open.tiktokapis.com${path}`);
    url.searchParams.set("fields", fields);
    return url.href;
  };

  return {
    userInfo(): Promise<JsonObject> {
      return http.request({ platform: "tiktok", url: urlFor("/v2/user/info/", TIKTOK_USER_FIELDS), token });
    },

    /** The authorizing user's own videos by id (at most 20). Ids that are gone or not theirs are absent from the answer. */
    queryVideos(videoIds: readonly string[]): Promise<JsonObject> {
      const ids = [...new Set(videoIds)];
      if (ids.length < 1 || ids.length > 20 || !ids.every(id => /^\d{1,30}$/.test(id))) throw new TrendsFetchError("blocked_request");
      return http.request({
        platform: "tiktok", url: urlFor("/v2/video/query/", TIKTOK_VIDEO_FIELDS), method: "POST", token,
        body: { filters: { video_ids: ids } },
      });
    },

    listVideos(cursor?: number, maxCount = 20): Promise<JsonObject> {
      const count = assertLimit(maxCount, 20);
      if (cursor !== undefined && (!Number.isSafeInteger(cursor) || cursor < 0)) throw new TrendsFetchError("blocked_request");
      return http.request({
        platform: "tiktok", url: urlFor("/v2/video/list/", TIKTOK_VIDEO_FIELDS), method: "POST", token,
        body: { max_count: count, ...(cursor !== undefined ? { cursor } : {}) },
      });
    },
  };
}

export type TikTokClient = ReturnType<typeof createTikTokClient>;
