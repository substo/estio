/**
 * Instagram (Facebook Login path) read-only client. Official Graph API only.
 *
 * Returns parsed provider JSON with token properties removed. Reads only: every call is GET.
 * Operators must confirm the current Graph API version before a probe run.
 */
import {
  DEFAULT_META_GRAPH_VERSION, TrendsFetchError, assertGraphVersion, assertLimit, assertNumericId, assertOpaqueCursor, stripSecretKeys,
  type ReadOnlyFetch,
} from "../http/read-only-fetch";

export { DEFAULT_META_GRAPH_VERSION };

export const INSTAGRAM_MEDIA_FIELDS = "id,permalink,timestamp,media_type,media_product_type,caption,like_count,comments_count,thumbnail_url";
export const INSTAGRAM_INSIGHT_METRICS = ["views", "reach", "saved", "likes", "comments", "shares", "total_interactions"] as const;
export type InstagramInsightMetric = typeof INSTAGRAM_INSIGHT_METRICS[number];

const DISCOVERY_MEDIA_FIELDS = "id,permalink,timestamp,media_type,media_product_type,caption,like_count,comments_count";
const USERNAME_PATTERN = /^[A-Za-z0-9._]{1,30}$/;

export type JsonObject = Record<string, unknown>;

export interface InstagramClientOptions {
  http: ReadOnlyFetch;
  /** Meta user access token. Sent only in the Authorization header. */
  token: string;
  graphVersion?: string;
}

/** Pure helper: the first linked Instagram user id in a `listLinkedInstagramAccounts` result, or null. */
export function firstLinkedInstagramUserId(result: JsonObject): string | null {
  const data = Array.isArray(result.data) ? result.data : [];
  for (const page of data) {
    const account = (page as JsonObject | null)?.instagram_business_account as JsonObject | undefined;
    if (account && typeof account.id === "string" && /^\d{1,30}$/.test(account.id)) return account.id;
  }
  return null;
}

export function createInstagramClient(options: InstagramClientOptions) {
  const version = assertGraphVersion(options.graphVersion ?? DEFAULT_META_GRAPH_VERSION);
  const { http, token } = options;

  function get(path: string, params: Record<string, string>): Promise<JsonObject> {
    const url = new URL(`https://graph.facebook.com/${version}${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return http.request({ platform: "instagram", url: url.href, token }).then(body => stripSecretKeys(body));
  }

  return {
    graphVersion: version,

    /** Facebook Pages the user manages, with their linked Instagram professional account. Page tokens are dropped. */
    listLinkedInstagramAccounts(): Promise<JsonObject> {
      return get("/me/accounts", { fields: "id,instagram_business_account{id,username}", limit: "50" });
    },

    /** The account's own media. */
    ownMedia(igUserId: string, limit = 25, after?: string): Promise<JsonObject> {
      return get(`/${assertNumericId(igUserId)}/media`, {
        fields: INSTAGRAM_MEDIA_FIELDS, limit: String(assertLimit(limit, 25)), ...(after !== undefined ? { after: assertOpaqueCursor(after) } : {}),
      });
    },

    /** Owner-only insights for one media item. */
    mediaInsights(mediaId: string, metrics: readonly InstagramInsightMetric[] = INSTAGRAM_INSIGHT_METRICS): Promise<JsonObject> {
      if (!Array.isArray(metrics) || metrics.length === 0 || metrics.some(m => !(INSTAGRAM_INSIGHT_METRICS as readonly string[]).includes(m))) {
        throw new TrendsFetchError("blocked_request");
      }
      return get(`/${assertNumericId(mediaId)}/insights`, { metric: [...new Set(metrics)].join(",") });
    },

    /** Business Discovery: another professional account's public profile and recent media. */
    businessDiscovery(igUserId: string, username: string, limit = 25, after?: string, includeAccountId = false): Promise<JsonObject> {
      if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) throw new TrendsFetchError("blocked_request");
      const count = assertLimit(limit, 25);
      // A paging cursor goes in as `media.after(<cursor>)`; without one the request is the same as before.
      const paging = after !== undefined ? `.after(${assertOpaqueCursor(after)})` : "";
      return get(`/${assertNumericId(igUserId)}`, {
        fields: `business_discovery.username(${username}){${includeAccountId ? "id," : ""}username,followers_count,media_count,media${paging}.limit(${count}){${DISCOVERY_MEDIA_FIELDS}}}`,
      });
    },
  };
}

export type InstagramClient = ReturnType<typeof createInstagramClient>;
