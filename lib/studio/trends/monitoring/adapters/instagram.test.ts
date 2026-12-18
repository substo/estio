import assert from "node:assert/strict";
import test from "node:test";
import { MonitorAdapterError } from "../errors";
import {
  FIXTURE_NOW, FIXTURE_REGISTER, HOUR, IG_OWN_ID, IG_RIVAL, TOKEN, dueCheck, failureOf, fixtureAuthority, igDiscoveryPage, igInsights, igOwnPage, issueGrant, jsonResponse, jsonWith, makeMonitor,
  makeRequest, metaErrorBody, path, recordingFetcher, router, type Route,
} from "../test-support";
import { instagramAdapter } from "./instagram";

const MEDIA = path(/\/media$/);
const INSIGHTS = path(/\/insights$/);
const DISCOVERY = (c: { parsed: URL }) => (c.parsed.searchParams.get("fields") ?? "").startsWith("business_discovery");
const own = (extra: Parameters<typeof makeMonitor>[0] extends infer S ? Partial<S> : never = {}) => makeMonitor({ platform: "instagram", scope: "own_account", externalAccountId: IG_OWN_ID, ...extra });
const rival = (extra: Parameters<typeof makeMonitor>[0] extends infer S ? Partial<S> : never = {}) => makeMonitor({ platform: "instagram", scope: "rival_public", externalAccountId: IG_RIVAL, ...extra });
const ownGrant = (a = fixtureAuthority()) => issueGrant(a, { platform: "instagram", operation: "account.read_own_media", scope: "own_account" });
const rivalGrant = (a = fixtureAuthority()) => issueGrant(a, { platform: "instagram", operation: "account.discover_public", scope: "rival_public" });
const run = (grant: Awaited<ReturnType<typeof ownGrant>>, monitor: ReturnType<typeof own>, routes: Route[], extra: Parameters<typeof makeRequest>[1] = {}, deps: object = {}) => {
  const fake = recordingFetcher(router(routes));
  return { fake, result: instagramAdapter(grant, makeRequest(monitor, extra), { fetcher: fake.fetcher, token: TOKEN, ...deps }) };
};

const ITEMS = [
  { id: "17900000000000011", ageMs: 5 * HOUR, product: "REELS", type: "VIDEO", likes: 4321, comments: 87 },
  { id: "17900000000000012", ageMs: 30 * HOUR, product: "FEED", type: "IMAGE", likes: 612, comments: 9 },
  { id: "17900000000000013", ageMs: 50 * HOUR, product: "FEED", type: "CAROUSEL_ALBUM", likes: null, comments: 4 },
];

test("own account, first page: formats, likes alone, a hidden like count, exact precision, one call", async () => {
  const grant = await ownGrant();
  const { fake, result } = run(grant, own(), [{ match: MEDIA, respond: () => jsonResponse(igOwnPage(ITEMS, "CURSORA")) }]);
  const page = await result;
  assert.equal(page.calls, 1);
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(page.posts.map(p => [p.externalId, p.format, p.linkKind, p.sponsored, p.visibility]), [
    ["17900000000000011", "reel", "post", null, "visible"], ["17900000000000012", "image", "post", null, "visible"], ["17900000000000013", "carousel", "post", null, "visible"],
  ]);
  const likes = page.observations.filter(o => o.metric === "likes");
  assert.deepEqual(likes.map(o => [o.externalPostId, o.state, o.value, o.precision, o.definition]), [
    ["17900000000000011", "observed", 4321, "exact", "instagram.like_count.v1"],
    ["17900000000000012", "observed", 612, "exact", "instagram.like_count.v1"],
    ["17900000000000013", "hidden", null, "exact", "instagram.like_count.v1"],
  ]);
  assert.ok(!page.observations.some(o => o.metric === "plays" || o.metric === "views"), "no plays metric without insights");
  assert.equal(page.hiddenCount, 1);
  assert.ok(!page.observations.some(o => o.state !== "observed" && o.value === 0));
  assert.equal(page.nextCursor, "CURSORA");
  assert.deepEqual(page.removedExternalIds, []);
  for (const o of page.observations) { assert.equal(o.provenance, "scheduled_monitor"); assert.equal(o.observedAt, FIXTURE_NOW.toISOString()); assert.equal(o.evidenceId, grant.evidenceId); }
  assert.ok(!JSON.stringify(page).includes(TOKEN));
});

test("pagination: the saved cursor goes into the next call; the end of the list returns a null cursor", async () => {
  const grant = await ownGrant();
  const second = run(grant, own({ cursor: "CURSORA" }), [{ match: MEDIA, respond: () => jsonResponse(igOwnPage([{ id: "17900000000000014", ageMs: 60 * HOUR }])) }]);
  const page = await second.result;
  assert.equal(second.fake.calls[0].parsed.searchParams.get("after"), "CURSORA");
  assert.equal(page.nextCursor, null);
  assert.equal(page.posts.length, 1);
});

test("a delayed page (the provider shows nothing yet) and an empty page are empty, not errors", async () => {
  const grant = await ownGrant();
  const empty = await run(grant, own(), [{ match: MEDIA, respond: () => jsonResponse({ data: [] }) }]).result;
  assert.deepEqual([empty.posts.length, empty.observations.length, empty.nextCursor, empty.calls], [0, 0, null, 1]);
  const delayed = await run(grant, own({ cursor: "CURSORA" }), [{ match: MEDIA, respond: () => jsonResponse({ data: [], paging: { cursors: { after: "CURSORB" }, next: "https://graph.facebook.com/v24.0/n" } }) }]).result;
  assert.equal(delayed.nextCursor, "CURSORB", "an empty page that has a next page keeps the cycle going");
  assert.equal(delayed.posts.length, 0);
});

test("counter corrections are reported as read: a lower count is a new value, never clamped", async () => {
  const grant = await ownGrant();
  const first = await run(grant, own(), [{ match: MEDIA, respond: () => jsonResponse(igOwnPage([{ id: "17900000000000011", ageMs: 5 * HOUR, likes: 500 }])) }]).result;
  const second = await run(grant, own(), [{ match: MEDIA, respond: () => jsonResponse(igOwnPage([{ id: "17900000000000011", ageMs: 5 * HOUR, likes: 480 }])) }]).result;
  assert.equal(first.observations.find(o => o.metric === "likes")!.value, 500);
  assert.equal(second.observations.find(o => o.metric === "likes")!.value, 480);
});

test("a post without an id or a permalink cannot be stored: it is left out and counted as missing", async () => {
  const grant = await ownGrant();
  const items = [{ id: "17900000000000011", ageMs: HOUR, permalink: null }, { id: "17900000000000012", ageMs: 2 * HOUR }];
  const page = await run(grant, own(), [{ match: MEDIA, respond: () => jsonResponse(igOwnPage(items)) }]).result;
  assert.deepEqual(page.posts.map(p => p.externalId), ["17900000000000012"]);
  assert.equal(page.observations.every(o => o.externalPostId === "17900000000000012"), true);
  assert.ok(page.missingCount >= 1);
});

test("discovery stops at the horizon: a page whose oldest post is over 30 days old ends the cycle", async () => {
  const grant = await ownGrant();
  const page = await run(grant, own(), [{ match: MEDIA, respond: () => jsonResponse(igOwnPage([{ id: "17900000000000011", ageMs: 2 * HOUR }, { id: "17900000000000012", ageMs: 40 * 24 * HOUR }], "CURSORA")) }]).result;
  assert.equal(page.nextCursor, null);
  assert.equal(page.posts.length, 2, "old posts on the page are still recorded (as backfill)");
});

test("observe: only the due ids, the newest page, and the saved discovery cursor is handed back", async () => {
  const grant = await ownGrant();
  const monitor = own({ mode: "observe", cursor: "SAVED", dueChecks: [dueCheck("17900000000000011", 5 * HOUR, 3)] });
  const { fake, result } = run(grant, monitor, [{ match: MEDIA, respond: () => jsonResponse(igOwnPage(ITEMS, "CURSORA")) }]);
  const page = await result;
  assert.equal(fake.calls[0].parsed.searchParams.get("after"), null, "observe always reads the newest page");
  assert.deepEqual(page.posts.map(p => p.externalId), ["17900000000000011"]);
  assert.deepEqual([...new Set(page.observations.map(o => o.externalPostId))], ["17900000000000011"]);
  assert.equal(page.nextCursor, "SAVED");
});

test("removed posts: an id the page covers and does not return is removed; one older than the page is left alone", async () => {
  const grant = await ownGrant();
  const checks = [dueCheck("17900000000000099", 2 * HOUR, 1), dueCheck("17900000000000088", 40 * HOUR, 24), dueCheck("17900000000000011", 5 * HOUR, 3)];
  const monitor = own({ mode: "observe", cursor: null, dueChecks: checks });
  // The page runs from 5 h to 50 h old and has an older page. 099 (2 h old) is newer than the oldest item: gone. 088 (40 h) is inside the span too.
  const page = await run(grant, monitor, [{ match: MEDIA, respond: () => jsonResponse(igOwnPage(ITEMS, "CURSORA")) }]).result;
  assert.deepEqual(page.removedExternalIds.sort(), ["17900000000000088", "17900000000000099"]);
  // A due post older than everything on the page: the page does not cover it.
  const older = own({ mode: "observe", dueChecks: [dueCheck("17900000000000077", 90 * HOUR, 72)] });
  const notCovered = await run(grant, older, [{ match: MEDIA, respond: () => jsonResponse(igOwnPage(ITEMS, "CURSORA")) }]).result;
  assert.deepEqual(notCovered.removedExternalIds, []);
  // The same post is removed when the list ends (no older page).
  const ended = await run(grant, older, [{ match: MEDIA, respond: () => jsonResponse(igOwnPage(ITEMS)) }]).result;
  assert.deepEqual(ended.removedExternalIds, ["17900000000000077"]);
  // An empty account that ends: everything due is gone.
  const emptyAccount = await run(grant, older, [{ match: MEDIA, respond: () => jsonResponse({ data: [] }) }]).result;
  assert.deepEqual(emptyAccount.removedExternalIds, ["17900000000000077"]);
});

test("rival professional account: Business Discovery with the caller's id, paging by media.after, likes only", async () => {
  const grant = await rivalGrant();
  const items = [{ id: "17900000000000021", ageMs: 3 * HOUR, likes: 8800, comments: 120 }, { id: "17900000000000022", ageMs: 20 * HOUR, product: "FEED", type: "IMAGE", likes: null }];
  const first = run(grant, rival(), [{ match: DISCOVERY, respond: () => jsonResponse(igDiscoveryPage(items, "RIVALA")) }], {}, { callerAccountId: IG_OWN_ID });
  const page = await first.result;
  const url = first.fake.calls[0].parsed;
  assert.equal(url.pathname.endsWith(`/${IG_OWN_ID}`), true);
  assert.ok(url.searchParams.get("fields")!.includes(`business_discovery.username(${IG_RIVAL})`));
  assert.ok(!url.searchParams.get("fields")!.includes(".after("), "no cursor, no after()");
  assert.equal(page.nextCursor, "RIVALA");
  assert.deepEqual(page.posts.map(p => p.format), ["reel", "image"]);
  assert.ok(page.observations.every(o => o.definition.startsWith("instagram.") && !o.definition.includes("insights")), "rival data never carries insights");
  assert.deepEqual(page.observations.filter(o => o.metric === "likes").map(o => [o.state, o.value]), [["observed", 8800], ["hidden", null]]);
  const next = run(grant, rival({ cursor: "RIVALA" }), [{ match: DISCOVERY, respond: () => jsonResponse(igDiscoveryPage([{ id: "17900000000000023", ageMs: 90 * HOUR }])) }], {}, { callerAccountId: IG_OWN_ID });
  await next.result;
  assert.ok(next.fake.calls[0].parsed.searchParams.get("fields")!.includes("media.after(RIVALA).limit(25)"));
});

test("rival account without the caller's Instagram id or with a bad username is refused before any request", async () => {
  const grant = await rivalGrant();
  const noCaller = run(grant, rival(), [], {});
  await assert.rejects(noCaller.result, (e: unknown) => e instanceof MonitorAdapterError && e.code === "missing_input");
  assert.equal(noCaller.fake.calls.length, 0);
  const badName = run(grant, rival({ externalAccountId: "not a username!" }), [], {}, { callerAccountId: IG_OWN_ID });
  await assert.rejects(badName.result, MonitorAdapterError);
  assert.equal(badName.fake.calls.length, 0);
});

test("Business Discovery requests and keeps the creator id only with an explicit field grant", async () => {
  const providerId = "17841400000000002";
  const payload = igDiscoveryPage(ITEMS) as { business_discovery: { id?: string } };
  payload.business_discovery.id = providerId;
  const routes = [{ match: DISCOVERY, respond: () => jsonResponse(payload) }];
  const deps = { callerAccountId: IG_OWN_ID };
  const omitted = run(await rivalGrant(), rival(), routes, {}, deps);
  assert.ok((await omitted.result).posts.every(post => post.authorExternalId === null));
  assert.match(omitted.fake.calls[0].parsed.searchParams.get("fields")!, /\)\{username,/);

  const register = FIXTURE_REGISTER.map(entry => entry.platform === "instagram" && entry.operation === "account.discover_public"
    ? { ...entry, allowedFields: [...entry.allowedFields, "business_discovery.id"] } : entry);
  const allowed = run(await rivalGrant(fixtureAuthority({ register })), rival(), routes, {}, deps);
  assert.ok((await allowed.result).posts.every(post => post.authorExternalId === providerId));
  assert.match(allowed.fake.calls[0].parsed.searchParams.get("fields")!, /\)\{id,username,/);
});

test("a personal account has no coverage and is refused before any request", async () => {
  const grant = await ownGrant();
  const personal = run(grant, own({ accountType: "instagram_personal" }), []);
  await assert.rejects(personal.result, (e: unknown) => e instanceof MonitorAdapterError && e.code === "scope_refused");
  assert.equal(personal.fake.calls.length, 0);
});

test("owned insights: their own grant, their own metric names, never in a rival run", async () => {
  const authority = fixtureAuthority();
  const grant = await ownGrant(authority);
  const insightsGrant = await issueGrant(authority, { platform: "instagram", operation: "account.read_own_insights", scope: "own_account" });
  const routes: Route[] = [
    { match: INSIGHTS, respond: () => jsonResponse(igInsights({ views: 9000, reach: 5000, saved: 70, likes: 4321 })) },
    { match: MEDIA, respond: () => jsonResponse(igOwnPage(ITEMS)) },
  ];
  const { fake, result } = run(grant, own(), routes, {}, { insightsGrant });
  const page = await result;
  assert.equal(page.calls, 1 + 3, "one media call and one insights call for each of at most three media");
  assert.equal(fake.calls.filter(c => INSIGHTS(c)).length, 3);
  const insights = page.observations.filter(o => o.definition.includes(".insights."));
  assert.ok(insights.length > 0);
  for (const o of insights) {
    assert.match(o.metric, /^insights_/);
    assert.equal(o.provenance, "scheduled_monitor");
    assert.equal(o.evidenceId, insightsGrant.evidenceId, "insights carry the insights evidence, not the media evidence");
    assert.notEqual(o.evidenceId, grant.evidenceId);
  }
  assert.ok(page.observations.filter(o => !o.definition.includes(".insights.")).every(o => ["likes", "comments"].includes(o.metric)));
  // Same media and the public like count do not collide in one run: the pairs (post, metric) are unique.
  const pairs = page.observations.map(o => `${o.externalPostId}:${o.metric}`);
  assert.equal(new Set(pairs).size, pairs.length);
  // An insights metric the provider did not return is unavailable, never zero.
  assert.ok(insights.some(o => o.metric === "insights_shares" && o.state === "unavailable" && o.value === null));

  // A rival monitor refuses an insights grant before any request, whoever holds it.
  const rivalRun = run(await rivalGrant(authority), rival(), routes, {}, { callerAccountId: IG_OWN_ID, insightsGrant });
  await assert.rejects(rivalRun.result, (e: unknown) => e instanceof MonitorAdapterError && e.code === "scope_refused");
  assert.equal(rivalRun.fake.calls.length, 0);
  // The insights grant must be an insights grant, and the media grant must not be passed as one.
  const wrong = run(grant, own(), routes, {}, { insightsGrant: grant });
  await assert.rejects(wrong.result, MonitorAdapterError);
  assert.equal(wrong.fake.calls.length, 0);
});

test("an insights failure keeps the public page and says so", async () => {
  const authority = fixtureAuthority();
  const grant = await ownGrant(authority);
  const insightsGrant = await issueGrant(authority, { platform: "instagram", operation: "account.read_own_insights", scope: "own_account" });
  const routes: Route[] = [
    { match: INSIGHTS, respond: () => jsonWith(metaErrorBody(10), 403) },
    { match: MEDIA, respond: () => jsonResponse(igOwnPage(ITEMS)) },
  ];
  const page = await run(grant, own(), routes, {}, { insightsGrant }).result;
  assert.equal(page.posts.length, 3);
  assert.ok(page.droppedFields.includes("insights"));
  assert.ok(!page.observations.some(o => o.definition.includes(".insights.")));
  assert.equal(page.calls, 2);
});

test("provider errors become classified failures with the calls already made", async () => {
  const grant = await ownGrant();
  const fail = (status: number, body: unknown, headers: Record<string, string> = {}) => failureOf(run(grant, own(), [{ match: MEDIA, respond: () => jsonWith(body, status, headers) }]).result);
  const limited = await fail(429, metaErrorBody(4), { "Retry-After": "120" });
  assert.deepEqual([limited.code, limited.retryable, limited.retryAfterSeconds, limited.calls], ["rate_limited", true, 120, 1]);
  const noHeader = await fail(400, metaErrorBody(17));
  assert.deepEqual([noHeader.code, noHeader.retryAfterSeconds], ["rate_limited", 3600]);
  const expired = await fail(400, metaErrorBody(190, 463));
  assert.deepEqual([expired.code, expired.retryable, expired.pauseReason], ["auth", false, "connection_needs_reconnect"]);
  const lost = await fail(403, metaErrorBody(10));
  assert.deepEqual([lost.code, lost.pauseReason], ["permission", "permission_denied"]);
  const outage = await fail(503, { error: { code: 2 } });
  assert.deepEqual([outage.code, outage.retryable], ["transient", true]);
  const malformed = await failureOf(run(grant, own(), [{ match: MEDIA, respond: () => new Response("<html>oops</html>", { status: 200 }) }]).result);
  assert.deepEqual([malformed.code, malformed.retryable], ["invalid", false]);
  const gone = await fail(400, metaErrorBody(100, 33));
  assert.equal(gone.code, "not_found");
  for (const f of [limited, expired, lost, outage, malformed, gone]) assert.ok(!JSON.stringify(f).match(/ECHOED|FIXTURE_ACCESS_TOKEN|graph\.facebook/));
});

test("a body that parses but has the wrong shape yields an empty page, never a crash or a zero", async () => {
  const grant = await ownGrant();
  const weird = await run(grant, own(), [{ match: MEDIA, respond: () => jsonResponse({ data: "nope", paging: 7 }) }]).result;
  assert.deepEqual([weird.posts.length, weird.observations.length, weird.nextCursor], [0, 0, null]);
  const junkItems = await run(grant, own(), [{ match: MEDIA, respond: () => jsonResponse({ data: [null, 5, "x", { id: 7, like_count: "abc" }] }) }]).result;
  assert.equal(junkItems.observations.filter(o => o.value === 0).length, 0);
});
