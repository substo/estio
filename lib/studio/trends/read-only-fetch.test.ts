import assert from "node:assert/strict";
import test from "node:test";
import { TRENDS_PLATFORMS } from "./contract";
import {
  DEFAULT_META_GRAPH_VERSION, TrendsFetchError, createReadOnlyFetch, stripSecretKeys, type ReadOnlyRequest,
} from "./http/read-only-fetch";
import { createInstagramClient } from "./platforms/instagram";
import { createFacebookClient } from "./platforms/facebook";
import { createTikTokClient } from "./platforms/tiktok";
import { createYoutubeClient } from "./platforms/youtube";
import {
  ECHOED_IDENTIFIER, FB_PAGE_A, FB_PAGE_B, IG_MEDIA_REEL, IG_USER_ID, META_TOKEN, PAGE_TOKEN_A, PAGE_TOKEN_B, RIVAL_USERNAME, TIKTOK_TOKEN, YT_API_KEY,
  YT_TOKEN, YT_VIDEO_A, YT_VIDEO_B, jsonResponse, metaError, recordingFetcher, tiktokError, youtubeError,
} from "./fixtures/platform-responses";

const GRAPH = `https://graph.facebook.com/${DEFAULT_META_GRAPH_VERSION}`;

function http(handler?: Parameters<typeof recordingFetcher>[0]) {
  const fake = recordingFetcher(handler);
  return { ...fake, http: createReadOnlyFetch({ fetcher: fake.fetcher }) };
}

async function blocked(request: ReadOnlyRequest, h = http()): Promise<TrendsFetchError> {
  const error = await h.http.request(request).then(() => null, (e: unknown) => e);
  assert.ok(error instanceof TrendsFetchError, "expected TrendsFetchError");
  assert.equal(error.code, "blocked_request");
  assert.equal(h.calls.length, 0, "a blocked request must not reach the network");
  return error;
}

test("host allowlist: exact host per platform, other hosts blocked", async () => {
  await blocked({ platform: "instagram", url: "https://graph.facebook.com.evil.test/v24.0/me", token: "t" });
  await blocked({ platform: "instagram", url: "https://evil.test/graph.facebook.com/v24.0/me", token: "t" });
  await blocked({ platform: "instagram", url: "https://graph.facebook.com@evil.test/v24.0/me", token: "t" });
  await blocked({ platform: "tiktok", url: "https://graph.facebook.com/v24.0/me", token: "t" });
  await blocked({ platform: "youtube", url: "https://oauth2.googleapis.com/token", token: "t" });
  await blocked({ platform: "youtube", url: "https://googleapis.com/youtube/v3/videos", token: "t" });
  await blocked({ platform: "myspace" as never, url: "https://graph.facebook.com/x" });
  await blocked({ platform: "facebook", url: "not a url" });
  await blocked({ platform: "facebook", url: "https://graph.facebook.com:8443/v24.0/me", token: "t" });
  await blocked({ platform: "facebook", url: "https://user:pass@graph.facebook.com/v24.0/me", token: "t" });
});

test("every platform reaches only its own host", async () => {
  const expected: Record<string, string> = {
    instagram: "graph.facebook.com", facebook: "graph.facebook.com", tiktok: "open.tiktokapis.com", youtube: "www.googleapis.com",
  };
  assert.deepEqual([...TRENDS_PLATFORMS].sort(), Object.keys(expected).sort());
  for (const platform of TRENDS_PLATFORMS) {
    const h = http(() => jsonResponse({ error: { code: "ok" } }));
    await h.http.request({ platform, url: `https://${expected[platform]}/x`, token: "t" });
    assert.equal(h.calls[0].parsed.hostname, expected[platform]);
  }
});

test("http (not https) is blocked", async () => {
  await blocked({ platform: "instagram", url: "http://graph.facebook.com/v24.0/me", token: "t" });
});

test("only GET is allowed, except two TikTok read paths", async () => {
  await blocked({ platform: "instagram", url: `${GRAPH}/me`, method: "POST", body: {}, token: "t" });
  await blocked({ platform: "facebook", url: `${GRAPH}/me`, method: "POST", body: {}, token: "t" });
  await blocked({ platform: "youtube", url: "https://www.googleapis.com/youtube/v3/videos", method: "POST", body: {}, token: "t" });
  await blocked({ platform: "tiktok", url: "https://open.tiktokapis.com/v2/user/info/", method: "POST", body: {}, token: "t" });
  await blocked({ platform: "tiktok", url: "https://open.tiktokapis.com/v2/post/publish/video/init/", method: "POST", body: {}, token: "t" });
  await blocked({ platform: "tiktok", url: "https://open.tiktokapis.com/v2/video/list/", method: "DELETE" as never, body: {}, token: "t" });
  await blocked({ platform: "tiktok", url: "https://open.tiktokapis.com/v2/video/list/", method: "PUT" as never, body: {}, token: "t" });
  await blocked({ platform: "instagram", url: `${GRAPH}/me`, body: { a: 1 }, token: "t" });
  await blocked({ platform: "tiktok", url: "https://open.tiktokapis.com/v2/video/list/", method: "POST", token: "t" });
});

test("TikTok POST works on /v2/video/list/ and /v2/video/query/ only", async () => {
  for (const path of ["/v2/video/list/", "/v2/video/query/"]) {
    const h = http(() => jsonResponse({ data: {}, error: { code: "ok" } }));
    await h.http.request({ platform: "tiktok", url: `https://open.tiktokapis.com${path}?fields=id`, method: "POST", body: { max_count: 5 }, token: TIKTOK_TOKEN });
    assert.equal(h.calls[0].method, "POST");
    assert.equal(h.calls[0].body, JSON.stringify({ max_count: 5 }));
    assert.equal(h.calls[0].headers.authorization, `Bearer ${TIKTOK_TOKEN}`);
  }
});

test("redirect is an error, no cache, timeout signal set, token only in the header", async () => {
  const h = http();
  await createInstagramClient({ http: h.http, token: META_TOKEN }).ownMedia(IG_USER_ID, 3);
  const call = h.calls[0];
  assert.equal(call.redirect, "error");
  assert.equal(call.cache, "no-store");
  assert.equal(call.hasSignal, true);
  assert.equal(call.method, "GET");
  assert.equal(call.headers.authorization, `Bearer ${META_TOKEN}`);
  assert.ok(!call.url.includes(META_TOKEN), "token must not be in the URL");
  assert.ok(!call.parsed.searchParams.has("access_token"));
});

test("a URL that already carries access_token, key, client_secret or refresh_token is rejected", async () => {
  for (const key of ["access_token", "ACCESS_TOKEN", "key", "client_secret", "refresh_token"]) {
    await blocked({ platform: "instagram", url: `${GRAPH}/me?${key}=abc` });
  }
  await blocked({ platform: "youtube", url: "https://www.googleapis.com/youtube/v3/videos?key=abc", apiKey: YT_API_KEY });
});

test("bad tokens and keys are blocked before sending", async () => {
  await blocked({ platform: "instagram", url: `${GRAPH}/me`, token: "bad\r\nX-Injected: 1" });
  await blocked({ platform: "instagram", url: `${GRAPH}/me`, token: "" });
  await blocked({ platform: "instagram", url: `${GRAPH}/me`, apiKey: YT_API_KEY });
  await blocked({ platform: "youtube", url: "https://www.googleapis.com/youtube/v3/videos", apiKey: "bad key with spaces" });
  await blocked({ platform: "youtube", url: "https://www.googleapis.com/youtube/v3/videos", apiKey: YT_API_KEY, token: YT_TOKEN });
});

test("the YouTube API key is a query parameter, never a header, and is scrubbed from errors", async () => {
  const h = http(() => jsonResponse(youtubeError(403, "quotaExceeded"), 403));
  const client = createYoutubeClient({ http: h.http });
  const error = await client.videos([YT_VIDEO_A], { apiKey: YT_API_KEY }).then(() => null, (e: unknown) => e);
  assert.ok(error instanceof TrendsFetchError);
  assert.equal(h.calls[0].parsed.searchParams.get("key"), YT_API_KEY);
  assert.equal(h.calls[0].headers.authorization, undefined);
  assert.equal(error.code, "rate_limited");
  assert.equal(error.providerCode, "quotaExceeded");
  const everything = `${error.message} ${error.stack ?? ""} ${JSON.stringify(error)}`;
  assert.ok(!everything.includes(YT_API_KEY));
  assert.ok(!everything.includes(ECHOED_IDENTIFIER));
  assert.ok(!everything.includes("key="));
});

test("a network failure never leaks the URL, key or token", async () => {
  const leaky = async (url: string): Promise<Response> => { throw new Error(`connect failed for ${url} with ${YT_API_KEY}`); };
  const client = createYoutubeClient({ http: createReadOnlyFetch({ fetcher: leaky }) });
  const error = await client.videos([YT_VIDEO_A], { apiKey: YT_API_KEY }).then(() => null, (e: unknown) => e);
  assert.ok(error instanceof TrendsFetchError);
  assert.equal(error.code, "unavailable");
  assert.ok(!`${error.message}${error.stack}${JSON.stringify(error)}${String((error as { cause?: unknown }).cause)}`.includes(YT_API_KEY));
  assert.equal((error as { cause?: unknown }).cause, undefined);
});

test("Meta error JSON maps to the right codes and never keeps the provider message", async () => {
  const cases: Array<[number, number | undefined, number, string]> = [
    [190, undefined, 401, "auth_invalid"],
    [10, undefined, 403, "permission_denied"],
    [200, undefined, 403, "permission_denied"],
    [299, undefined, 400, "permission_denied"],
    [4, undefined, 400, "rate_limited"],
    [17, undefined, 400, "rate_limited"],
    [32, undefined, 400, "rate_limited"],
    [613, undefined, 400, "rate_limited"],
    [100, 33, 400, "not_found"],
    [100, undefined, 400, "unavailable"],
    [1, undefined, 500, "unavailable"],
  ];
  for (const [code, subcode, status, expected] of cases) {
    const h = http(() => jsonResponse(metaError(code, subcode), status));
    const error = await createInstagramClient({ http: h.http, token: META_TOKEN }).ownMedia(IG_USER_ID, 3).then(() => null, (e: unknown) => e);
    assert.ok(error instanceof TrendsFetchError, `code ${code}`);
    assert.equal(error.code, expected, `code ${code}/${subcode}`);
    assert.equal(error.providerCode, code);
    assert.equal(error.providerSubcode ?? undefined, subcode);
    assert.equal(error.status, status);
    const everything = `${error.message} ${JSON.stringify(error)}`;
    for (const secret of [META_TOKEN, ECHOED_IDENTIFIER, IG_USER_ID, "ownMedia", "graph.facebook.com"]) assert.ok(!everything.includes(secret), `leaked ${secret}`);
  }
});

test("HTTP status alone maps when the body has no provider code", async () => {
  const expected: Record<number, string> = { 401: "auth_invalid", 403: "permission_denied", 429: "rate_limited", 404: "not_found", 500: "unavailable", 302: "unavailable" };
  for (const [status, code] of Object.entries(expected)) {
    const h = http(() => new Response("<html>nope</html>", { status: Number(status) }));
    const error = await h.http.request({ platform: "tiktok", url: "https://open.tiktokapis.com/v2/user/info/", token: "t" }).then(() => null, (e: unknown) => e);
    assert.ok(error instanceof TrendsFetchError);
    assert.equal(error.code, code, `status ${status}`);
  }
});

test("TikTok: error.code other than ok is a failure, even on HTTP 200", async () => {
  const cases: Array<[string, string]> = [
    ["access_token_invalid", "auth_invalid"], ["scope_not_authorized", "permission_denied"], ["rate_limit_exceeded", "rate_limited"], ["something_new", "unavailable"],
  ];
  for (const [code, expected] of cases) {
    const h = http(() => jsonResponse(tiktokError(code), 200));
    const error = await createTikTokClient({ http: h.http, token: TIKTOK_TOKEN }).userInfo().then(() => null, (e: unknown) => e);
    assert.ok(error instanceof TrendsFetchError, code);
    assert.equal(error.code, expected);
    assert.equal(error.providerCode, code);
    assert.ok(!`${error.message}${JSON.stringify(error)}`.includes(ECHOED_IDENTIFIER));
  }
  const missing = http(() => jsonResponse({ data: {} }));
  const error = await createTikTokClient({ http: missing.http, token: TIKTOK_TOKEN }).userInfo().then(() => null, (e: unknown) => e);
  assert.ok(error instanceof TrendsFetchError);
  assert.equal(error.code, "invalid_response");
});

test("invalid JSON or non-object bodies are invalid_response", async () => {
  for (const body of ["not json", "[1,2]", "null", '"text"']) {
    const h = http(() => new Response(body, { status: 200 }));
    const error = await h.http.request({ platform: "facebook", url: `${GRAPH}/me`, token: "t" }).then(() => null, (e: unknown) => e);
    assert.ok(error instanceof TrendsFetchError);
    assert.equal(error.code, "invalid_response");
  }
});

test("Instagram client: paths, limits and input validation", async () => {
  const h = http();
  const client = createInstagramClient({ http: h.http, token: META_TOKEN });
  await client.listLinkedInstagramAccounts();
  await client.mediaInsights(IG_MEDIA_REEL, ["reach", "saved"]);
  await client.businessDiscovery(IG_USER_ID, RIVAL_USERNAME, 7);
  assert.equal(h.calls[0].parsed.pathname, `/${DEFAULT_META_GRAPH_VERSION}/me/accounts`);
  assert.equal(h.calls[0].parsed.searchParams.get("fields"), "id,instagram_business_account{id,username}");
  assert.equal(h.calls[1].parsed.searchParams.get("metric"), "reach,saved");
  assert.equal(h.calls[2].parsed.searchParams.get("fields"),
    `business_discovery.username(${RIVAL_USERNAME}){username,followers_count,media_count,media.limit(7){id,permalink,timestamp,media_type,media_product_type,caption,like_count,comments_count}}`);
  assert.throws(() => client.ownMedia(IG_USER_ID, 26), TrendsFetchError);
  assert.throws(() => client.ownMedia("12 34", 5), TrendsFetchError);
  assert.throws(() => client.businessDiscovery(IG_USER_ID, "bad name){id}", 5), TrendsFetchError);
  assert.throws(() => client.businessDiscovery(IG_USER_ID, "x".repeat(31), 5), TrendsFetchError);
  assert.throws(() => client.mediaInsights(IG_MEDIA_REEL, ["not_a_metric" as never]), TrendsFetchError);
  assert.throws(() => createInstagramClient({ http: h.http, token: META_TOKEN, graphVersion: "24.0" }), TrendsFetchError);
  assert.throws(() => createInstagramClient({ http: h.http, token: META_TOKEN, graphVersion: "v24.0/../x" }), TrendsFetchError);
  assert.equal(h.calls.length, 3);
  assert.equal(createInstagramClient({ http: h.http, token: META_TOKEN, graphVersion: "v25.0" }).graphVersion, "v25.0");
});

test("Instagram: access_token properties are dropped from the linked-accounts result", async () => {
  const h = http();
  const result = await createInstagramClient({ http: h.http, token: META_TOKEN }).listLinkedInstagramAccounts();
  assert.ok(!JSON.stringify(result).includes(PAGE_TOKEN_A));
  assert.ok(!JSON.stringify(result).includes("access_token"));
  assert.ok(JSON.stringify(result).includes(IG_USER_ID));
});

test("Facebook: page tokens stay private and are used only for own page posts", async () => {
  const h = http();
  const client = createFacebookClient({ http: h.http, token: META_TOKEN });
  const pages = await client.listManagedPages();
  assert.deepEqual(pages, [{ id: FB_PAGE_A, name: "Estio Demo Page" }, { id: FB_PAGE_B, name: "Estio Second Page" }]);
  const posts = await client.ownPagePosts(FB_PAGE_A, 5);
  const second = await client.ownPagePosts(FB_PAGE_B, 5);
  const serialized = JSON.stringify({ pages, posts, second, client });
  for (const secret of [PAGE_TOKEN_A, PAGE_TOKEN_B, META_TOKEN, "access_token"]) assert.ok(!serialized.includes(secret), `leaked ${secret}`);
  assert.equal(JSON.stringify(client), "{}");
  assert.ok(!Object.values(client).some(value => typeof value === "string" && value.includes("TOKEN")));
  assert.equal(h.calls[0].headers.authorization, `Bearer ${META_TOKEN}`);
  assert.equal(h.calls[1].headers.authorization, `Bearer ${PAGE_TOKEN_A}`);
  assert.equal(h.calls[2].headers.authorization, `Bearer ${PAGE_TOKEN_B}`);
  for (const call of h.calls) assert.ok(!call.url.includes("TOKEN"));
  assert.equal(h.calls[1].parsed.searchParams.get("fields"),
    "id,created_time,permalink_url,message,shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)");
});

test("Facebook: a page that was not listed has no token and makes no call", async () => {
  const h = http();
  const client = createFacebookClient({ http: h.http, token: META_TOKEN });
  assert.throws(() => client.ownPagePosts(FB_PAGE_A, 5), TrendsFetchError);
  await client.listManagedPages();
  assert.throws(() => client.ownPagePosts("999", 5), TrendsFetchError);
  assert.equal(h.calls.length, 1);
});

test("Facebook: public page uses the user token and validates the name", async () => {
  const h = http();
  const client = createFacebookClient({ http: h.http, token: META_TOKEN });
  await client.publicPage("rival.demo", 4);
  assert.equal(h.calls[0].headers.authorization, `Bearer ${META_TOKEN}`);
  assert.equal(h.calls[0].parsed.searchParams.get("fields"), "id,name,followers_count,posts.limit(4){id,created_time,permalink_url,message}");
  assert.throws(() => client.publicPage("bad/name", 4), TrendsFetchError);
  assert.throws(() => client.publicPage("a".repeat(81), 4), TrendsFetchError);
});

test("Facebook: a permission error from a public page maps to permission_denied", async () => {
  const h = http(() => jsonResponse(metaError(10), 403));
  const error = await createFacebookClient({ http: h.http, token: META_TOKEN }).publicPage("rival.demo", 4).then(() => null, (e: unknown) => e);
  assert.ok(error instanceof TrendsFetchError);
  assert.equal(error.code, "permission_denied");
});

test("TikTok client: user info is GET, video list is POST with a JSON body", async () => {
  const h = http();
  const client = createTikTokClient({ http: h.http, token: TIKTOK_TOKEN });
  await client.userInfo();
  await client.listVideos(undefined, 5);
  await client.listVideos(1764000000000, 20);
  assert.equal(h.calls[0].method, "GET");
  assert.equal(h.calls[0].parsed.searchParams.get("fields"), "open_id,display_name,follower_count,video_count");
  assert.equal(h.calls[1].method, "POST");
  assert.equal(h.calls[1].body, JSON.stringify({ max_count: 5 }));
  assert.equal(h.calls[2].body, JSON.stringify({ max_count: 20, cursor: 1764000000000 }));
  assert.equal(h.calls[1].parsed.searchParams.get("fields"), "id,title,create_time,share_url,cover_image_url,duration,view_count,like_count,comment_count,share_count");
  assert.throws(() => client.listVideos(undefined, 21), TrendsFetchError);
  assert.throws(() => client.listVideos(-1, 5), TrendsFetchError);
});

test("YouTube client: ids are validated and batched, own uploads need an access token", async () => {
  const h = http();
  const client = createYoutubeClient({ http: h.http });
  await client.videos([YT_VIDEO_A, YT_VIDEO_B, YT_VIDEO_A], { apiKey: YT_API_KEY });
  assert.equal(h.calls[0].parsed.searchParams.get("id"), `${YT_VIDEO_A},${YT_VIDEO_B}`);
  assert.equal(h.calls[0].parsed.searchParams.get("part"), "snippet,statistics,contentDetails");
  assert.throws(() => client.videos(["short"], { apiKey: YT_API_KEY }), TrendsFetchError);
  assert.throws(() => client.videos([], { apiKey: YT_API_KEY }), TrendsFetchError);
  assert.throws(() => client.videos(Array.from({ length: 51 }, (_, i) => `abcdefghi${String(i).padStart(2, "0")}`), { apiKey: YT_API_KEY }), TrendsFetchError);
  await assert.rejects(client.ownUploads({ apiKey: YT_API_KEY }), TrendsFetchError);
  const uploads = await client.ownUploads({ accessToken: YT_TOKEN });
  assert.deepEqual(uploads.videoIds, [YT_VIDEO_A, YT_VIDEO_B]);
  assert.equal(uploads.nextPageToken, "CAUQAA");
  const mine = h.calls.find(call => call.parsed.pathname.endsWith("/channels"));
  assert.equal(mine?.parsed.searchParams.get("mine"), "true");
  assert.equal(mine?.headers.authorization, `Bearer ${YT_TOKEN}`);
  assert.equal(mine?.parsed.searchParams.has("key"), false);
});

test("stripSecretKeys removes token properties at any depth without mutating the input", () => {
  const input = { a: { access_token: "x", b: [{ refresh_token: "y", keep: 1 }] }, client_secret: "z", keep: "ok" };
  const output = stripSecretKeys(input);
  assert.deepEqual(output, { a: { b: [{ keep: 1 }] }, keep: "ok" });
  assert.equal(input.a.access_token, "x");
});

test("createReadOnlyFetch needs a fetcher and a positive timeout", () => {
  assert.throws(() => createReadOnlyFetch({ fetcher: undefined as never }), TypeError);
  assert.throws(() => createReadOnlyFetch({ fetcher: async () => jsonResponse({}), timeoutMs: 0 }), TypeError);
});
