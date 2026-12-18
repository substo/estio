import assert from "node:assert/strict";
import test from "node:test";
import { CAPABILITY_REGISTER } from "./capability-register";
import { decideTrendsCapability } from "./capability-policy";
import type { CapabilityEvidence, CapabilityGrant, TrendsCheckStage, TrendsConnection, TrendsOperation, TrendsPlatform, TrendsScope } from "./contract";
import { PLATFORM_ACCOUNT_TYPES } from "./contract";
import { TrendsConnectorError, runTrendsConnector, type TrendsConnectorInput } from "./connectors";
import { TrendsFetchError } from "./http/read-only-fetch";
import { ACTOR_OWNER, LOC_ESTIO_A, NOW, USER_OWNER } from "./fixtures/policy-fixtures";
import {
  FB_PAGE_A, FB_RIVAL_PAGE, IG_MEDIA_CAROUSEL, IG_MEDIA_REEL, IG_USER_ID, META_TOKEN, PAGE_TOKEN_A, RIVAL_USERNAME, TIKTOK_TOKEN, YT_API_KEY, YT_CHANNEL_ID,
  YT_TOKEN, YT_VIDEO_A, YT_VIDEO_B, jsonResponse, metaError, recordingFetcher,
} from "./fixtures/platform-responses";

/** The real register with every non-blocked API entry marked verified, so the real policy issues grants. */
const VERIFIED_REGISTER_ALL: readonly CapabilityEvidence[] = CAPABILITY_REGISTER.map(e => (e.status === "blocked" ? e : { ...e, status: "verified" as const }));

function grantFor(
  platform: TrendsPlatform, operation: TrendsOperation, scope: TrendsScope,
  options: { fields?: string[]; stage?: TrendsCheckStage; route?: "api_hosted" | "manual"; register?: readonly CapabilityEvidence[] } = {},
): CapabilityGrant {
  const VERIFIED_REGISTER = options.register ?? VERIFIED_REGISTER_ALL;
  const accountType = PLATFORM_ACCOUNT_TYPES[platform][0];
  const entry = VERIFIED_REGISTER.find(e => e.platform === platform && e.accountType === accountType && e.operation === operation && e.scope === scope && e.routes.includes(options.route ?? "api_hosted"));
  assert.ok(entry, `register entry for ${platform} ${operation} ${scope}`);
  const connection: TrendsConnection = {
    id: "conn_1", app: "estio", platform, ownerUserId: USER_OWNER, accountType, grantedPermissions: [...entry.requiredGrant.permissions],
    productAccess: [...entry.requiredGrant.productAccess], status: "active", expiresAt: null, version: "v1", sharedLocationIds: [],
  };
  const decision = decideTrendsCapability({
    app: "estio", locationId: LOC_ESTIO_A, actor: ACTOR_OWNER, platform, accountType, operation, scope, route: options.route ?? "api_hosted",
    provenance: options.route === "manual" ? "manual_link" : "on_demand_api", connectionId: entry.connection === "required" ? "conn_1" : null, fields: options.fields ?? [], stage: options.stage ?? "pre_external",
  }, { now: NOW, locationApp: "estio", optIn: { enabled: true }, connection, register: VERIFIED_REGISTER });
  assert.ok(decision.allowed, decision.allowed ? "" : `${decision.reason}: ${decision.detail}`);
  return decision.grant;
}

const NOW_FN = () => new Date("2026-12-18T12:00:00.000Z");

function run(grant: CapabilityGrant, input: TrendsConnectorInput, creds: { token?: string; apiKey?: string } = { token: META_TOKEN }) {
  const fake = recordingFetcher();
  const promise = runTrendsConnector(grant, input, { fetcher: fake.fetcher, now: NOW_FN, ...creds });
  return { fake, promise };
}

async function refused(grant: CapabilityGrant, code: string, input: TrendsConnectorInput = {}) {
  const { fake, promise } = run(grant, input);
  const error = await promise.then(() => null, (e: unknown) => e);
  assert.ok(error instanceof TrendsConnectorError, "expected TrendsConnectorError");
  assert.equal(error.code, code);
  assert.equal(fake.calls.length, 0, "no network call before the checks pass");
}

// ---- Grant checks ------------------------------------------------------------

test("a frozen, well-formed grant the policy did not issue is refused", async () => {
  const good = grantFor("instagram", "account.read_own_media", "own_account");
  await refused(Object.freeze({ ...good }), "grant_invalid");
});

test("grant checks: unfrozen, forged, wrong stage, wrong route and wrong scope make zero fetch calls", async () => {
  const good = grantFor("instagram", "account.read_own_media", "own_account");
  await refused({ ...good }, "grant_invalid");
  await refused(JSON.parse(JSON.stringify(good)) as CapabilityGrant, "grant_invalid");
  await refused(Object.freeze({ ...good, kind: "something_else" }) as unknown as CapabilityGrant, "grant_invalid");
  await refused(null as never, "grant_invalid");
  await refused(Object.freeze({ ...good, allowedFields: [...good.allowedFields] }), "grant_invalid");
  await refused(grantFor("instagram", "account.read_own_media", "own_account", { stage: "dispatch" }), "grant_invalid");
  await refused(grantFor("instagram", "account.read_own_media", "own_account", { stage: "commit" }), "grant_invalid");
  await refused(Object.freeze({ ...good, route: "manual" as const, allowedFields: good.allowedFields }), "grant_invalid");
  await refused(Object.freeze({ ...good, route: "local_browser" as const, allowedFields: good.allowedFields }), "grant_invalid");
  await refused(Object.freeze({ ...good, scope: "rival_public" as const, allowedFields: good.allowedFields }), "grant_invalid");
});

test("a manual-link grant cannot drive a connector", async () => {
  const manual = grantFor("instagram", "link.manual_submit", "rival_public", { route: "manual" });
  await refused(manual, "grant_invalid");
});

test("unsupported (platform, operation) pairs throw before any network call", async () => {
  const pairs: Array<[TrendsPlatform, TrendsOperation, TrendsScope]> = [
    ["instagram", "post.read_public_metrics", "rival_public"],
    ["facebook", "post.read_public_metrics", "rival_public"],
    ["facebook", "account.read_own_insights", "own_account"],
    ["youtube", "account.read_own_insights", "own_account"],
  ];
  for (const [platform, operation, scope] of pairs) await refused(grantFor(platform, operation, scope), "unsupported_operation");
});

test("a missing credential or input stops before any network call", async () => {
  const insta = grantFor("instagram", "account.read_own_media", "own_account");
  const noToken = recordingFetcher();
  await assert.rejects(runTrendsConnector(insta, { igUserId: IG_USER_ID }, { fetcher: noToken.fetcher }), (e: unknown) => e instanceof TrendsConnectorError && e.code === "missing_credential");
  assert.equal(noToken.calls.length, 0);
  await refused(insta, "invalid_input", {});
  await refused(grantFor("youtube", "post.read_public_metrics", "rival_public"), "missing_credential", { videoIds: [YT_VIDEO_A] });
  const yt = recordingFetcher();
  await assert.rejects(runTrendsConnector(grantFor("youtube", "post.read_public_metrics", "rival_public"), { videoIds: [YT_VIDEO_A] }, { fetcher: yt.fetcher, token: YT_TOKEN }),
    (e: unknown) => e instanceof TrendsConnectorError && e.code === "missing_credential");
  assert.equal(yt.calls.length, 0);
});

// ---- Instagram -----------------------------------------------------------------

test("Instagram own media: posts, formats, observations, deleteBy from observation time", async () => {
  const grant = grantFor("instagram", "account.read_own_media", "own_account");
  const { fake, promise } = run(grant, { igUserId: IG_USER_ID });
  const result = await promise;
  assert.equal(fake.calls.length, 1);
  assert.equal(result.grantEvidenceId, grant.evidenceId);
  assert.deepEqual(result.posts.map(p => [p.externalId, p.format]), [[IG_MEDIA_REEL, "reel"], ["17900000000000012", "image"], [IG_MEDIA_CAROUSEL, "carousel"]]);
  assert.equal(result.posts[0].canonicalUrl, "https://www.instagram.com/reel/FixtureReel01/");
  assert.equal(result.posts[0].publishedAt, "2026-12-10T09:30:00.000Z");
  assert.equal(result.posts[0].authorExternalId, IG_USER_ID);
  assert.equal(result.posts[0].fields.caption, "Secret caption text about launch week");
  assert.equal(result.posts[0].fields.thumbnail_url, "https://scontent.cdninstagram.com/fixture/reel-thumb.jpg");
  const likes = result.observations.filter(o => o.metric === "likes");
  assert.deepEqual(likes.map(o => [o.externalPostId, o.state, o.value]), [[IG_MEDIA_REEL, "observed", 4321], ["17900000000000012", "observed", 612], [IG_MEDIA_CAROUSEL, "hidden", null]]);
  assert.equal(likes[0].definition, "instagram.like_count.v1");
  assert.equal(result.observations.find(o => o.metric === "comments")?.definition, "instagram.comments_count.v1");
  for (const o of result.observations) {
    assert.equal(o.observedAt, "2026-12-18T12:00:00.000Z");
    assert.equal(o.provenance, grant.provenance);
    assert.equal(o.evidenceId, grant.evidenceId);
    assert.equal(o.deleteBy, "2027-03-18T12:00:00.000Z", "observedAt + 90 days");
  }
  assert.equal(result.nextCursor, "QVFIUjFixtureAfter");
  assert.deepEqual(result.droppedFields, []);
  assert.ok(!JSON.stringify(result).includes(META_TOKEN));
  assert.equal(fake.calls[0].headers.authorization, `Bearer ${META_TOKEN}`);
});

test("hidden Instagram like_count is a hidden observation with a null value, never 0", async () => {
  const { promise } = run(grantFor("instagram", "account.read_own_media", "own_account"), { igUserId: IG_USER_ID });
  const result = await promise;
  const hidden = result.observations.find(o => o.externalPostId === IG_MEDIA_CAROUSEL && o.metric === "likes");
  assert.ok(hidden);
  assert.equal(hidden.state, "hidden");
  assert.equal(hidden.value, null);
  assert.ok(!result.observations.some(o => o.state !== "observed" && o.value === 0));
});

test("an explicit null count is hidden too, and a non-number is unavailable", async () => {
  const fake = recordingFetcher(() => jsonResponse({ data: [{ id: "1", like_count: null, comments_count: "lots" }] }));
  const result = await runTrendsConnector(grantFor("instagram", "account.read_own_media", "own_account"), { igUserId: IG_USER_ID }, { fetcher: fake.fetcher, token: META_TOKEN, now: NOW_FN });
  assert.deepEqual(result.observations.map(o => [o.metric, o.state, o.value]), [["likes", "hidden", null], ["comments", "unavailable", null]]);
});

test("allowedFields filtering: only requested fields are kept, the rest are listed by name", async () => {
  const grant = grantFor("instagram", "account.read_own_media", "own_account", { fields: ["id", "permalink", "like_count"] });
  assert.deepEqual([...grant.allowedFields], ["id", "permalink", "like_count"]);
  const { promise } = run(grant, { igUserId: IG_USER_ID });
  const result = await promise;
  assert.deepEqual(Object.keys(result.posts[0].fields), ["permalink"]);
  assert.equal(result.posts[0].fields.caption, undefined);
  assert.equal(result.posts[0].publishedAt, null, "timestamp was not allowed");
  assert.equal(result.posts[0].format, "unknown", "media_type was not allowed, so no format");
  assert.deepEqual(result.observations.map(o => o.metric), ["likes", "likes", "likes"]);
  assert.deepEqual(result.droppedFields, ["caption", "comments_count", "media_product_type", "media_type", "thumbnail_url", "timestamp"]);
  assert.ok(!JSON.stringify(result).includes("Secret caption"));
});

test("a provider field the connector does not model is dropped by name, never kept", async () => {
  const fake = recordingFetcher(() => jsonResponse({ data: [{ id: "1", like_count: 5, owner: { id: "2" }, video_url: "https://x.test/v.mp4" }] }));
  const result = await runTrendsConnector(grantFor("instagram", "account.read_own_media", "own_account"), { igUserId: IG_USER_ID }, { fetcher: fake.fetcher, token: META_TOKEN, now: NOW_FN });
  assert.deepEqual(result.droppedFields, ["owner", "video_url"]);
  assert.equal(JSON.stringify(result).includes("mp4"), false);
});

test("a retention of null stores nothing: deleteBy is null", async () => {
  const register = VERIFIED_REGISTER_ALL.map(e => e.platform === "instagram" && e.operation === "account.read_own_media"
    ? { ...e, retention: { ...e.retention, maxDays: null } } : e);
  const grant = grantFor("instagram", "account.read_own_media", "own_account", { register });
  assert.equal(grant.retentionMaxDays, null);
  const { promise } = run(grant, { igUserId: IG_USER_ID });
  assert.ok((await promise).observations.every(o => o.deleteBy === null));
});

test("Instagram discovery uses prefixed media fields and records hidden rival likes", async () => {
  const grant = grantFor("instagram", "account.discover_public", "rival_public");
  const { fake, promise } = run(grant, { igUserId: IG_USER_ID, username: RIVAL_USERNAME, limit: 2 });
  const result = await promise;
  assert.equal(fake.calls.length, 1);
  assert.equal(result.posts.length, 2);
  assert.equal(result.posts[0].format, "reel");
  assert.equal(result.posts[1].format, "image");
  assert.equal(result.posts[0].authorExternalId, null);
  assert.equal(result.posts[0].fields.username, RIVAL_USERNAME);
  assert.equal(result.posts[0].fields.followers_count, 25000);
  assert.equal(result.posts[0].fields["media.caption"], "Rival invented caption one");
  assert.deepEqual(result.observations.filter(o => o.metric === "likes").map(o => [o.state, o.value]), [["observed", 8800], ["hidden", null]]);
  assert.equal(result.nextCursor, null);
});

test("Instagram discovery: media fields not in allowedFields are dropped under their prefixed name", async () => {
  const grant = grantFor("instagram", "account.discover_public", "rival_public", { fields: ["username", "media.id", "media.permalink", "media.like_count"] });
  const { promise } = run(grant, { igUserId: IG_USER_ID, username: RIVAL_USERNAME });
  const result = await promise;
  assert.deepEqual(Object.keys(result.posts[0].fields).sort(), ["media.permalink", "username"]);
  assert.deepEqual(result.droppedFields, ["followers_count", "media.caption", "media.comments_count", "media.media_product_type", "media.media_type", "media.timestamp", "media_count"]);
  assert.deepEqual(result.observations.map(o => o.metric), ["likes", "likes"]);
});

test("Instagram insights: observed values, unavailable for metrics the provider did not return", async () => {
  const grant = grantFor("instagram", "account.read_own_insights", "own_account");
  const { fake, promise } = run(grant, { mediaIds: [IG_MEDIA_REEL] });
  const result = await promise;
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(result.posts, []);
  const byMetric = Object.fromEntries(result.observations.map(o => [o.metric, [o.state, o.value]]));
  assert.deepEqual(byMetric, {
    views: ["observed", 98765], reach: ["observed", 54321], saved: ["observed", 765], likes: ["observed", 4321], comments: ["observed", 87],
    shares: ["unavailable", null], total_interactions: ["unavailable", null],
  });
  assert.equal(result.observations[0].definition, "instagram.insights.views.v1");
  await refused(grant, "invalid_input", { mediaIds: [] });
  await refused(grant, "invalid_input", { mediaIds: Array.from({ length: 11 }, (_, i) => String(1000 + i)) });
});

test("Instagram rate limit and permission errors from the provider surface as TrendsFetchError", async () => {
  const fake = recordingFetcher(() => jsonResponse(metaError(4), 400));
  const error = await runTrendsConnector(grantFor("instagram", "account.read_own_media", "own_account"), { igUserId: IG_USER_ID }, { fetcher: fake.fetcher, token: META_TOKEN }).then(() => null, (e: unknown) => e);
  assert.ok(error instanceof TrendsFetchError);
  assert.equal(error.code, "rate_limited");
});

// ---- Facebook ------------------------------------------------------------------

test("Facebook own posts: observations from summaries, shares absent is hidden, page token never in the result", async () => {
  const grant = grantFor("facebook", "account.read_own_media", "own_account");
  const { fake, promise } = run(grant, { pageId: FB_PAGE_A });
  const result = await promise;
  assert.equal(fake.calls.length, 2);
  assert.equal(fake.calls[1].headers.authorization, `Bearer ${PAGE_TOKEN_A}`);
  assert.deepEqual(result.posts.map(p => p.format), ["unknown", "unknown"]);
  assert.equal(result.posts[0].canonicalUrl, "https://www.facebook.com/estio.demo/posts/9001");
  assert.equal(result.posts[0].authorExternalId, FB_PAGE_A);
  const shares = result.observations.filter(o => o.metric === "shares");
  assert.deepEqual(shares.map(o => [o.state, o.value]), [["observed", 12], ["hidden", null]]);
  assert.deepEqual(result.observations.filter(o => o.metric === "reactions").map(o => o.value), [240, 31]);
  assert.deepEqual(result.observations.filter(o => o.metric === "comments").map(o => o.definition), ["facebook.comments_total.v1", "facebook.comments_total.v1"]);
  assert.equal(result.nextCursor, "FbAfterFixture");
  const text = JSON.stringify(result);
  for (const secret of [PAGE_TOKEN_A, META_TOKEN, "access_token"]) assert.ok(!text.includes(secret));
});

test("Facebook own posts for a page the user does not manage is refused without a data call", async () => {
  const { fake, promise } = run(grantFor("facebook", "account.read_own_media", "own_account"), { pageId: "999999999" });
  const error = await promise.then(() => null, (e: unknown) => e);
  assert.ok(error instanceof TrendsFetchError);
  assert.equal(error.code, "blocked_request");
  assert.equal(fake.calls.length, 1, "only the page list call was made");
});

test("Facebook discovery: account fields ride on each post, posts. prefix gates post fields", async () => {
  const grant = grantFor("facebook", "account.discover_public", "rival_public", { fields: ["id", "name", "posts.id", "posts.permalink_url"] });
  const { fake, promise } = run(grant, { page: "rival.demo" });
  const result = await promise;
  assert.equal(fake.calls.length, 1);
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].authorExternalId, FB_RIVAL_PAGE);
  assert.deepEqual(Object.keys(result.posts[0].fields).sort(), ["name", "posts.permalink_url"]);
  assert.deepEqual(result.droppedFields, ["followers_count", "posts.created_time", "posts.message"]);
  assert.equal(result.posts[0].canonicalUrl, "https://www.facebook.com/rival.demo/posts/7001");
  assert.equal(result.posts[0].publishedAt, null);
  assert.deepEqual(result.observations, []);
});

// ---- TikTok --------------------------------------------------------------------

test("TikTok own videos: epoch time, absent counts hidden, cursor only when has_more", async () => {
  const grant = grantFor("tiktok", "account.read_own_media", "own_account");
  const { fake, promise } = run(grant, { limit: 5 }, { token: TIKTOK_TOKEN });
  const result = await promise;
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].method, "POST");
  assert.equal(result.posts[0].publishedAt, "2025-12-10T07:50:00.000Z");
  assert.equal(result.posts[0].format, "unknown");
  assert.equal(result.posts[0].canonicalUrl, "https://www.tiktok.com/@demo/video/7300000000000000001");
  const second = result.observations.filter(o => o.externalPostId === "7300000000000000002");
  assert.deepEqual(second.map(o => [o.metric, o.state, o.value]), [["views", "observed", 800], ["likes", "hidden", null], ["comments", "observed", 1], ["shares", "hidden", null]]);
  assert.equal(result.observations[0].definition, "tiktok.view_count.v1");
  assert.equal(result.nextCursor, "1764000000000");
  const next = await runTrendsConnector(grant, { cursor: result.nextCursor }, { fetcher: fake.fetcher, token: TIKTOK_TOKEN, now: NOW_FN });
  assert.equal(next.posts.length, 2);
  assert.equal(fake.calls[1].body, JSON.stringify({ max_count: 20, cursor: 1764000000000 }));
  await refused(grant, "invalid_input", { cursor: "not-a-number" });
});

test("TikTok: cover image URL is a field only when allowed; no thumbnail is fetched", async () => {
  const withFields = grantFor("tiktok", "account.read_own_media", "own_account", { fields: ["id", "title"] });
  const { fake, promise } = run(withFields, {}, { token: TIKTOK_TOKEN });
  const result = await promise;
  assert.deepEqual(Object.keys(result.posts[0].fields), ["title"]);
  assert.ok(result.droppedFields.includes("cover_image_url"));
  assert.equal(JSON.stringify(result).includes("tiktokcdn"), false);
  assert.ok(fake.calls.every(call => call.parsed.hostname === "open.tiktokapis.com"), "no media or image host is called");
});

// ---- YouTube ---------------------------------------------------------------------

test("YouTube public metrics: counts parsed from strings, hidden likes, watch URL, format stays unknown", async () => {
  const grant = grantFor("youtube", "post.read_public_metrics", "rival_public");
  const { fake, promise } = run(grant, { videoIds: [YT_VIDEO_A, YT_VIDEO_B] }, { apiKey: YT_API_KEY });
  const result = await promise;
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].parsed.searchParams.get("key"), YT_API_KEY);
  assert.deepEqual(result.posts.map(p => [p.externalId, p.canonicalUrl, p.format]), [
    [YT_VIDEO_A, `https://www.youtube.com/watch?v=${YT_VIDEO_A}`, "unknown"], [YT_VIDEO_B, `https://www.youtube.com/watch?v=${YT_VIDEO_B}`, "unknown"],
  ]);
  const b = result.observations.filter(o => o.externalPostId === YT_VIDEO_B);
  assert.deepEqual(b.map(o => [o.metric, o.state, o.value]), [["views", "observed", 220], ["likes", "hidden", null], ["comments", "observed", 3]]);
  assert.equal(b[0].definition, "youtube.viewCount.v1");
  assert.equal(b[0].deleteBy, "2027-01-17T12:00:00.000Z", "observedAt + 30 days");
  // This grant allows counts only: metadata names are dropped, and none are stored.
  assert.deepEqual(result.posts[0].fields, {});
  for (const name of ["title", "channelId", "channelTitle", "publishedAt", "thumbnailUrl", "duration", "liveBroadcastContent", "description", "tags", "categoryId", "localized", "favoriteCount", "dimension"]) {
    assert.ok(result.droppedFields.includes(name), `${name} should be dropped`);
  }
  assert.ok(!JSON.stringify(result).includes("Secret description"));
  assert.ok(!JSON.stringify(result).includes(YT_API_KEY));
  assert.equal(result.nextCursor, null);
});

test("YouTube metadata grant keeps metadata and drops counts by name", async () => {
  const grant = grantFor("youtube", "post.read_public_metadata", "rival_public");
  const { promise } = run(grant, { videoIds: [YT_VIDEO_A] }, { apiKey: YT_API_KEY });
  const result = await promise;
  assert.equal(result.posts[0].fields.title, "Invented video title A");
  assert.equal(result.posts[0].fields.duration, "PT45S");
  assert.equal(result.posts[0].fields.thumbnailUrl, "https://i.ytimg.com/vi/abcDEF12345/hqdefault.jpg");
  assert.equal(result.posts[0].authorExternalId, YT_CHANNEL_ID);
  assert.equal(result.posts[0].publishedAt, "2026-12-01T10:00:00.000Z");
  assert.deepEqual(result.observations, []);
  for (const name of ["viewCount", "likeCount", "commentCount", "description"]) assert.ok(result.droppedFields.includes(name), name);
});

test("YouTube: a short is a short only when the caller says the URL was /shorts/, never by duration", async () => {
  const grant = grantFor("youtube", "post.read_public_metadata", "rival_public");
  const plain = await run(grant, { videoIds: [YT_VIDEO_A, YT_VIDEO_B] }, { apiKey: YT_API_KEY }).promise;
  assert.deepEqual(plain.posts.map(p => p.format), ["unknown", "unknown"], "PT45S is short enough to tempt a guess, and must stay unknown");
  const hinted = await run(grant, { videoIds: [YT_VIDEO_A, YT_VIDEO_B], shortsVideoIds: [YT_VIDEO_B] }, { apiKey: YT_API_KEY }).promise;
  assert.deepEqual(hinted.posts.map(p => p.format), ["unknown", "short"]);
  await refused(grant, "invalid_input", { videoIds: [YT_VIDEO_A], shortsVideoIds: ["bad"] });
});

test("YouTube own uploads: token, uploads playlist, then statistics; next page token returned", async () => {
  const grant = grantFor("youtube", "account.read_own_media", "own_account");
  const { fake, promise } = run(grant, {}, { token: YT_TOKEN });
  const result = await promise;
  assert.deepEqual(fake.calls.map(call => call.parsed.pathname), ["/youtube/v3/channels", "/youtube/v3/playlistItems", "/youtube/v3/videos"]);
  for (const call of fake.calls) { assert.equal(call.headers.authorization, `Bearer ${YT_TOKEN}`); assert.equal(call.parsed.searchParams.has("key"), false); }
  assert.equal(result.nextCursor, "CAUQAA");
  assert.equal(result.posts.length, 2);
  assert.ok(!JSON.stringify(result).includes(YT_TOKEN));
  const missing = await runTrendsConnector(grant, {}, { fetcher: fake.fetcher, apiKey: YT_API_KEY }).then(() => null, (e: unknown) => e);
  assert.ok(missing instanceof TrendsConnectorError && missing.code === "missing_credential");
});

test("YouTube: a private or removed id returns no post and no observation", async () => {
  const fake = recordingFetcher(() => jsonResponse({ kind: "youtube#videoListResponse", items: [] }));
  const result = await runTrendsConnector(grantFor("youtube", "post.read_public_metrics", "rival_public"), { videoIds: ["zzzGONE0000"] }, { fetcher: fake.fetcher, apiKey: YT_API_KEY, now: NOW_FN });
  assert.deepEqual([result.posts, result.observations], [[], []]);
});

test("YouTube input limits", async () => {
  const grant = grantFor("youtube", "post.read_public_metrics", "rival_public");
  const run2 = (input: TrendsConnectorInput) => {
    const fake = recordingFetcher();
    return { fake, promise: runTrendsConnector(grant, input, { fetcher: fake.fetcher, apiKey: YT_API_KEY }) };
  };
  for (const input of [{}, { videoIds: [] }, { videoIds: Array.from({ length: 51 }, (_, i) => `abcdefghi${String(i).padStart(2, "0")}`) }]) {
    const { fake, promise } = run2(input as TrendsConnectorInput);
    await assert.rejects(promise, (e: unknown) => e instanceof TrendsConnectorError && e.code === "invalid_input");
    assert.equal(fake.calls.length, 0);
  }
});
