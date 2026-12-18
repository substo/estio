import assert from "node:assert/strict";
import test from "node:test";
import { MonitorAdapterError } from "../errors";
import { selectDueIds } from "../planner";
import {
  HOUR, TOKEN, YT_API_KEY, YT_CHANNEL, dueCheck, failureOf, fixtureAuthority, issueGrant, jsonResponse, jsonWith, makeMonitor, makeRequest, path, recordingFetcher, router,
  youtubeErrorBody, ytChannelsMine, ytPlaylist, ytVideo, ytVideosRoute, type Route, type YtItem,
} from "../test-support";
import { MAX_NOTIFIED_IDS, mergeNotifiedVideoIds, youtubeAdapter } from "./youtube";

const PLAYLIST = path(/\/youtube\/v3\/playlistItems$/);
const CHANNELS = path(/\/youtube\/v3\/channels$/);
const VIDEOS = path(/\/youtube\/v3\/videos$/);
const id = (n: number) => `vid${String(n).padStart(8, "0")}`; // 11 characters
const rival = (extra: Partial<Parameters<typeof makeMonitor>[0]> = {}) => makeMonitor({ platform: "youtube", scope: "rival_public", externalAccountId: YT_CHANNEL, ...extra });
const own = (extra: Partial<Parameters<typeof makeMonitor>[0]> = {}) => makeMonitor({ platform: "youtube", scope: "own_account", externalAccountId: YT_CHANNEL, ...extra });
async function rivalGrants(authority = fixtureAuthority()) {
  return {
    grant: await issueGrant(authority, { platform: "youtube", operation: "post.read_public_metrics", scope: "rival_public", connectionId: null }),
    metadataGrant: await issueGrant(authority, { platform: "youtube", operation: "post.read_public_metadata", scope: "rival_public", connectionId: null }),
  };
}
const ownGrant = (a = fixtureAuthority()) => issueGrant(a, { platform: "youtube", operation: "account.read_own_media", scope: "own_account" });

const CATALOG: YtItem[] = [
  { id: id(1), ageMs: 2 * HOUR, views: 15000, likes: 900, comments: 41 },
  { id: id(2), ageMs: 26 * HOUR, views: 220, likes: null, comments: 3 },
  { id: id(3), ageMs: 50 * HOUR, views: 80, likes: 4, comments: 0, live: "live" },
];

function execute(grants: { grant: Awaited<ReturnType<typeof ownGrant>>; metadataGrant?: Awaited<ReturnType<typeof ownGrant>> }, monitor: ReturnType<typeof rival>, routes: Route[], extra: Parameters<typeof makeRequest>[1] = {}, deps: object = { apiKey: YT_API_KEY }) {
  const fake = recordingFetcher(router(routes));
  return { fake, result: youtubeAdapter(grants.grant, makeRequest(monitor, extra), { fetcher: fake.fetcher, ...(grants.metadataGrant ? { metadataGrant: grants.metadataGrant } : {}), ...deps }) };
}

test("public channel, discover: uploads playlist, metadata, then counts, three calls; formats never from duration", async () => {
  const grants = await rivalGrants();
  const { fake, result } = execute(grants, rival(), [{ match: PLAYLIST, respond: () => jsonResponse(ytPlaylist([id(1), id(2), id(3)], "NEXTPAGE")) }, ytVideosRoute(CATALOG)]);
  const page = await result;
  assert.equal(page.calls, 3);
  assert.deepEqual(fake.calls.map(c => c.parsed.pathname.split("/").pop()), ["playlistItems", "videos", "videos"]);
  assert.equal(fake.calls[0].parsed.searchParams.get("playlistId"), "UUfixtureChannel00000001", "UU + the channel id without UC");
  assert.ok(fake.calls.every(c => c.parsed.searchParams.get("key") === YT_API_KEY && !c.headers.authorization), "the app's key, no user token");
  assert.deepEqual(page.posts.map(p => [p.externalId, p.format, p.canonicalUrl, p.visibility, p.sponsored]), [
    [id(1), "unknown", `https://www.youtube.com/watch?v=${id(1)}`, "visible", null],
    [id(2), "unknown", `https://www.youtube.com/watch?v=${id(2)}`, "visible", null],
    [id(3), "live", `https://www.youtube.com/watch?v=${id(3)}`, "visible", null],
  ]);
  assert.ok(page.posts.every(p => p.publishedAt !== null && p.authorExternalId === YT_CHANNEL));
  const views = page.observations.filter(o => o.metric === "views");
  assert.deepEqual(views.map(o => [o.externalPostId, o.value, o.definition, o.precision]), [
    [id(1), 15000, "youtube.viewCount.v1", "exact"], [id(2), 220, "youtube.viewCount.v1", "exact"], [id(3), 80, "youtube.viewCount.v1", "exact"],
  ]);
  assert.deepEqual(page.observations.filter(o => o.metric === "likes").map(o => [o.state, o.value]), [["observed", 900], ["hidden", null], ["observed", 4]]);
  assert.equal(page.hiddenCount, 1);
  assert.equal(page.observations.find(o => o.externalPostId === id(3) && o.metric === "comments")!.value, 0, "a real zero from the provider stays zero");
  assert.equal(page.nextCursor, "NEXTPAGE");
  // Fields allowed by either grant are not reported as dropped.
  assert.ok(!page.droppedFields.includes("viewCount") && !page.droppedFields.includes("title"));
  assert.ok(!JSON.stringify(page).includes(YT_API_KEY));
});

test("short only from a verified /shorts/ signal; a 45 second video is still unknown", async () => {
  const grants = await rivalGrants();
  const page = await execute(grants, rival(), [{ match: PLAYLIST, respond: () => jsonResponse(ytPlaylist([id(1), id(2)])) }, ytVideosRoute(CATALOG)], { shortsVideoIds: [id(2)] }).result;
  assert.deepEqual(page.posts.map(p => [p.externalId, p.format]), [[id(1), "unknown"], [id(2), "short"]]);
  assert.equal(page.nextCursor, null);
});

test("pagination: the saved page token continues the uploads list", async () => {
  const grants = await rivalGrants();
  const { fake, result } = execute(grants, rival({ cursor: "TOKEN2" }), [{ match: PLAYLIST, respond: () => jsonResponse(ytPlaylist([id(2)])) }, ytVideosRoute(CATALOG)]);
  await result;
  assert.equal(fake.calls[0].parsed.searchParams.get("pageToken"), "TOKEN2");
});

test("an empty or private-only page makes no video calls", async () => {
  const grants = await rivalGrants();
  const empty = execute(grants, rival(), [{ match: PLAYLIST, respond: () => jsonResponse(ytPlaylist([])) }, ytVideosRoute(CATALOG)]);
  const page = await empty.result;
  assert.deepEqual([page.calls, page.posts.length, page.nextCursor], [1, 0, null]);
});

test("discovery needs the metadata grant (publication time and URL) and the app's key: refused before any request", async () => {
  const grants = await rivalGrants();
  const noMeta = execute({ grant: grants.grant }, rival(), [{ match: PLAYLIST, respond: () => jsonResponse(ytPlaylist([id(1)])) }, ytVideosRoute(CATALOG)]);
  await assert.rejects(noMeta.result, (e: unknown) => e instanceof MonitorAdapterError && e.code === "missing_input");
  assert.equal(noMeta.fake.calls.length, 0);
  const noKey = execute(grants, rival(), [{ match: PLAYLIST, respond: () => jsonResponse(ytPlaylist([id(1)])) }], {}, {});
  const failure = await failureOf(noKey.result);
  assert.deepEqual([failure.code, failure.pauseReason, failure.calls], ["auth", "credential_missing", 0]);
  assert.equal(noKey.fake.calls.length, 0);
  const wrongMeta = execute({ grant: grants.grant, metadataGrant: grants.grant }, rival(), []);
  await assert.rejects(wrongMeta.result, (e: unknown) => e instanceof MonitorAdapterError && e.code === "grant_mismatch");
  assert.equal(wrongMeta.fake.calls.length, 0);
});

test("observe reads counts for the due ids in one batch of at most 50; videos the provider does not return are removed", async () => {
  const grants = await rivalGrants();
  const checks = [dueCheck(id(1), 2 * HOUR, 1), dueCheck(id(2), 26 * HOUR, 24), dueCheck(id(9), 5 * HOUR, 3)];
  const { fake, result } = execute(grants, rival({ mode: "observe", cursor: "SAVED", dueChecks: checks }), [ytVideosRoute(CATALOG)]);
  const page = await result;
  assert.equal(page.calls, 1);
  assert.equal(fake.calls[0].parsed.searchParams.get("id"), [id(1), id(2), id(9)].join(","));
  assert.deepEqual(page.posts, [], "observe does not rewrite display fields");
  assert.deepEqual([...new Set(page.observations.map(o => o.externalPostId))], [id(1), id(2)]);
  assert.deepEqual(page.removedExternalIds, [id(9)]);
  assert.equal(page.nextCursor, "SAVED");
  assert.ok(page.observations.every(o => o.state !== "observed" || o.value !== null));
});

test("a full batch is 50 ids in one call; more than 50 cannot be passed", async () => {
  const grants = await rivalGrants();
  const ids = Array.from({ length: 50 }, (_, i) => id(i));
  const catalog = ids.map(i => ({ id: i, ageMs: HOUR }));
  const checks = ids.map(i => dueCheck(i, HOUR, 1));
  const { fake, result } = execute(grants, rival({ mode: "observe", dueChecks: checks }), [ytVideosRoute(catalog)]);
  const page = await result;
  assert.equal(fake.calls.length, 1);
  assert.equal(fake.calls[0].parsed.searchParams.get("id")!.split(",").length, 50);
  assert.equal(page.observations.length, 150);
  const tooMany = execute(grants, rival({ mode: "observe" }), [], { dueExternalIds: Array.from({ length: 51 }, (_, i) => id(i)) });
  await assert.rejects(tooMany.result, MonitorAdapterError);
  assert.equal(tooMany.fake.calls.length, 0);
  // The planner never hands the adapter more than 50.
  const many = Array.from({ length: 80 }, (_, i) => dueCheck(id(i), HOUR, 1));
  assert.equal(selectDueIds(many, new Date(Date.now()), { batchSize: 50 }).ids.length <= 50, true);
});

test("WebSub notifications are merged, deduped and read in the same run", async () => {
  const base = makeRequest(rival({ mode: "observe", dueChecks: [dueCheck(id(1), 2 * HOUR, 1)] }));
  const merged = mergeNotifiedVideoIds(base, [id(1), id(7), id(7), "not a video id", id(8)]);
  assert.deepEqual(merged.notifiedVideoIds, [id(7), id(8)], "the due id, the duplicate and the malformed id are dropped");
  assert.deepEqual(base.notifiedVideoIds, undefined, "the request is not changed");
  assert.deepEqual(mergeNotifiedVideoIds(merged, [id(8), id(9)]).notifiedVideoIds, [id(7), id(8), id(9)], "merging twice does not repeat");
  const discover = mergeNotifiedVideoIds(makeRequest(rival()), Array.from({ length: 80 }, (_, i) => id(i)));
  assert.equal(discover.notifiedVideoIds!.length, MAX_NOTIFIED_IDS);
  const nearlyFull = mergeNotifiedVideoIds({ ...base, dueExternalIds: Array.from({ length: 48 }, (_, i) => id(100 + i)) }, [id(7), id(8), id(9)]);
  assert.equal(nearlyFull.notifiedVideoIds!.length, 2, "due ids and notified ids together stay within 50");

  const grants = await rivalGrants();
  const catalog = [...CATALOG, { id: id(7), ageMs: 600_000, views: 5 }];
  const run = execute(grants, merged.mode === "observe" ? makeMonitorWith(merged) : rival(), [ytVideosRoute(catalog)], { notifiedVideoIds: [id(7), id(8)] });
  const page = await run.result;
  // id(1) is due and tracked; id(7) is new: metadata (its own call) and counts; id(8) is unknown to the provider: removed.
  assert.equal(page.calls, 2);
  assert.deepEqual(page.posts.map(p => p.externalId), [id(7)]);
  assert.ok(page.observations.some(o => o.externalPostId === id(7)) && page.observations.some(o => o.externalPostId === id(1)));
  assert.deepEqual(page.removedExternalIds, [id(8)]);
  function makeMonitorWith(req: typeof merged) { return req.monitor; }
});

test("a discover run with a notification the playlist does not list yet reads it as well (three calls at most)", async () => {
  const grants = await rivalGrants();
  const catalog = [...CATALOG, { id: id(7), ageMs: 300_000, views: 1 }];
  const { fake, result } = execute(grants, rival(), [{ match: PLAYLIST, respond: () => jsonResponse(ytPlaylist([id(1)])) }, ytVideosRoute(catalog)], { notifiedVideoIds: [id(1), id(7)] });
  const page = await result;
  assert.equal(page.calls, 3);
  assert.deepEqual(page.posts.map(p => p.externalId).sort(), [id(1), id(7)]);
  assert.equal(fake.calls[0].parsed.searchParams.get("maxResults"), "48", "the page shrinks by the notified ids so one call stays within 50 ids");
  const seen = fake.calls.filter(c => VIDEOS(c)).flatMap(c => c.parsed.searchParams.get("id")!.split(","));
  assert.equal(seen.filter(x => x === id(1)).length, 2, "id(1) is read once for metadata and once for counts, never twice in one batch");
});

test("the adapter refuses provider videos that belong to a different channel", async () => {
  const grants = await rivalGrants();
  const other = { ...ytVideo(CATALOG[0]), snippet: { channelId: "UC" + "x".repeat(22) } };
  const page = await execute(grants, rival(), [
    { match: PLAYLIST, respond: () => jsonResponse(ytPlaylist([])) },
    { match: VIDEOS, respond: () => jsonResponse({ items: [other] }) },
  ], { notifiedVideoIds: [id(1)] }).result;
  assert.equal(page.posts.length, 0);
  assert.equal(page.observations.length, 0);
});

test("own channel: the owner's OAuth, uploads then videos in one grant; observe by id", async () => {
  const grant = await ownGrant();
  const routes: Route[] = [{ match: CHANNELS, respond: () => jsonResponse(ytChannelsMine) }, { match: PLAYLIST, respond: () => jsonResponse(ytPlaylist([id(1), id(2)], "OWNNEXT")) }, ytVideosRoute(CATALOG)];
  const first = execute({ grant }, own(), routes, {}, { token: TOKEN });
  const page = await first.result;
  assert.equal(page.calls, 3);
  assert.ok(first.fake.calls.every(c => c.headers.authorization === `Bearer ${TOKEN}` && !c.parsed.searchParams.has("key")));
  assert.deepEqual(page.posts.map(p => p.externalId), [id(1), id(2)]);
  assert.equal(page.nextCursor, "OWNNEXT");
  const observe = execute({ grant }, own({ mode: "observe", cursor: "OWNNEXT", dueChecks: [dueCheck(id(2), 26 * HOUR, 24), dueCheck(id(9), 5 * HOUR, 3)] }), routes, {}, { token: TOKEN });
  const seen = await observe.result;
  assert.equal(seen.calls, 1);
  assert.deepEqual(seen.removedExternalIds, [id(9)]);
  assert.equal(seen.nextCursor, "OWNNEXT");
});

test("the discovery horizon ends the cycle", async () => {
  const grants = await rivalGrants();
  const page = await execute(grants, rival(), [{ match: PLAYLIST, respond: () => jsonResponse(ytPlaylist([id(1), id(2)], "NEXTPAGE")) }, ytVideosRoute([{ id: id(1), ageMs: HOUR }, { id: id(2), ageMs: 60 * 24 * HOUR }])]).result;
  assert.equal(page.nextCursor, null);
});

test("quota, key and outage errors", async () => {
  const grants = await rivalGrants();
  const fail = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    failureOf(execute(grants, rival(), [{ match: PLAYLIST, respond: () => jsonWith(body, status, headers) }]).result);
  const quota = await fail(403, youtubeErrorBody(403, "quotaExceeded"));
  assert.deepEqual([quota.code, quota.retryable, quota.retryAfterSeconds, quota.calls], ["rate_limited", true, 20 * 3600, 1], "waits for the next Pacific midnight: 04:00 there at 12:00 UTC");
  const perMinute = await fail(403, youtubeErrorBody(403, "rateLimitExceeded"));
  assert.equal(perMinute.retryAfterSeconds, 60);
  const withHeader = await fail(429, youtubeErrorBody(429, "rateLimitExceeded"), { "Retry-After": "90" });
  assert.equal(withHeader.retryAfterSeconds, 90);
  const badKey = await fail(400, youtubeErrorBody(400, "keyInvalid"));
  assert.deepEqual([badKey.code, badKey.pauseReason], ["auth", "credential_invalid"]);
  const forbidden = await fail(403, youtubeErrorBody(403, "forbidden"));
  assert.deepEqual([forbidden.code, forbidden.pauseReason], ["permission", "permission_denied"]);
  const gone = await fail(404, youtubeErrorBody(404, "playlistNotFound"));
  assert.equal(gone.code, "not_found");
  const outage = await fail(503, { error: { code: 503 } });
  assert.deepEqual([outage.code, outage.retryable], ["transient", true]);
  const malformed = await failureOf(execute(grants, rival(), [{ match: PLAYLIST, respond: () => new Response("not json", { status: 200 }) }]).result);
  assert.equal(malformed.code, "invalid");
  assert.ok(!JSON.stringify([quota, badKey]).includes(YT_API_KEY));
});

test("a channel id that is not a channel id is refused before any request", async () => {
  const grants = await rivalGrants();
  const attempt = execute(grants, rival({ externalAccountId: "@somehandle" }), []);
  await assert.rejects(attempt.result, (e: unknown) => e instanceof MonitorAdapterError && e.code === "missing_input");
  assert.equal(attempt.fake.calls.length, 0);
});
