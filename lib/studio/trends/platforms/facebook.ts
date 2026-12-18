/**
 * Facebook Pages read-only client. Official Graph API only.
 *
 * Page access tokens are held in a private in-memory map. They never appear in a return
 * value, in JSON.stringify of the client, or in an error.
 */
import {
  DEFAULT_META_GRAPH_VERSION, TrendsFetchError, assertGraphVersion, assertLimit, assertNumericId, assertOpaqueCursor, stripSecretKeys,
  type ReadOnlyFetch,
} from "../http/read-only-fetch";
import type { JsonObject } from "./instagram";

export { DEFAULT_META_GRAPH_VERSION };

const PAGE_NAME_PATTERN = /^[A-Za-z0-9.\-]{1,80}$/;

export interface ManagedPage { id: string; name: string }

export interface FacebookClientOptions {
  http: ReadOnlyFetch;
  /** Meta user access token. Sent only in the Authorization header. */
  token: string;
  graphVersion?: string;
}

export class FacebookClient {
  readonly graphVersion: string;
  readonly #http: ReadOnlyFetch;
  readonly #userToken: string;
  /** Page id -> page access token. Private field: not enumerable, not serialized, not inspected. */
  readonly #pageTokens = new Map<string, string>();

  constructor(options: FacebookClientOptions) {
    this.graphVersion = assertGraphVersion(options.graphVersion ?? DEFAULT_META_GRAPH_VERSION);
    this.#http = options.http;
    this.#userToken = options.token;
  }

  #get(path: string, params: Record<string, string>, token: string): Promise<JsonObject> {
    const url = new URL(`https://graph.facebook.com/${this.graphVersion}${path}`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return this.#http.request({ platform: "facebook", url: url.href, token }).then(body => stripSecretKeys(body));
  }

  /** Pages the user manages. Keeps each page token privately and returns only `{ id, name }`. */
  async listManagedPages(): Promise<ManagedPage[]> {
    const url = new URL(`https://graph.facebook.com/${this.graphVersion}/me/accounts`);
    url.searchParams.set("fields", "id,name,access_token");
    url.searchParams.set("limit", "50");
    const raw = await this.#http.request({ platform: "facebook", url: url.href, token: this.#userToken });
    const data = Array.isArray(raw.data) ? raw.data : [];
    const pages: ManagedPage[] = [];
    this.#pageTokens.clear();
    for (const item of data) {
      if (!item || typeof item !== "object") continue;
      const { id, name, access_token: pageToken } = item as JsonObject;
      if (typeof id !== "string" || !/^\d{1,30}$/.test(id)) continue;
      if (typeof pageToken === "string" && pageToken) this.#pageTokens.set(id, pageToken);
      pages.push({ id, name: typeof name === "string" ? name : "" });
    }
    return pages;
  }

  /** A managed Page's own posts. Needs `listManagedPages` first, to hold that Page's token. */
  ownPagePosts(pageId: string, limit = 25, after?: string): Promise<JsonObject> {
    const id = assertNumericId(pageId);
    const pageToken = this.#pageTokens.get(id);
    if (!pageToken) throw new TrendsFetchError("blocked_request");
    return this.#get(`/${id}/posts`, {
      fields: "id,created_time,permalink_url,message,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)",
      limit: String(assertLimit(limit, 25)),
      ...(after !== undefined ? { after: assertOpaqueCursor(after) } : {}),
    }, pageToken);
  }

  /** Another Page's public profile and posts (Page Public Content Access). May fail with permission_denied. */
  publicPage(pageIdOrName: string, limit = 25): Promise<JsonObject> {
    if (typeof pageIdOrName !== "string" || !PAGE_NAME_PATTERN.test(pageIdOrName)) throw new TrendsFetchError("blocked_request");
    const count = assertLimit(limit, 25);
    return this.#get(`/${pageIdOrName}`, {
      fields: `id,name,followers_count,posts.limit(${count}){id,created_time,permalink_url,message}`,
    }, this.#userToken);
  }

  /** Never serialize the client: it holds credentials. */
  toJSON(): Record<string, never> { return {}; }
}

export function createFacebookClient(options: FacebookClientOptions): FacebookClient {
  return new FacebookClient(options);
}
