import assert from "node:assert/strict";
import test from "node:test";
import { CAPABILITY_REGISTER } from "../../capability-register";
import { MonitorAdapterError } from "../errors";
import {
  FB_PAGE, FB_RIVAL, HOUR, TOKEN, dueCheck, failureOf, fbManagedPages, fbPage, fbPublicPage, fixtureAuthority, fixtureConnection, issueGrant, jsonResponse, jsonWith,
  makeMonitor, makeRequest, metaErrorBody, path, recordingFetcher, router, type Route,
} from "../test-support";
import { facebookAdapter } from "./facebook";

const ACCOUNTS = path(/\/me\/accounts$/);
const POSTS = path(/\/posts$/);
const PUBLIC = (c: { parsed: URL }) => (c.parsed.searchParams.get("fields") ?? "").includes("followers_count,posts");
const own = (extra: Partial<Parameters<typeof makeMonitor>[0]> = {}) => makeMonitor({ platform: "facebook", scope: "own_account", externalAccountId: FB_PAGE, ...extra });
const rival = (extra: Partial<Parameters<typeof makeMonitor>[0]> = {}) => makeMonitor({ platform: "facebook", scope: "rival_public", externalAccountId: FB_RIVAL, ...extra });
const ownGrant = (a = fixtureAuthority()) => issueGrant(a, { platform: "facebook", operation: "account.read_own_media", scope: "own_account" });
const rivalGrant = (a = fixtureAuthority()) => issueGrant(a, { platform: "facebook", operation: "account.discover_public", scope: "rival_public" });
const baseRoutes = (posts: unknown): Route[] => [
  { match: ACCOUNTS, respond: () => jsonResponse(fbManagedPages) },
  { match: POSTS, respond: () => jsonResponse(posts) },
];
const run = (grant: Awaited<ReturnType<typeof ownGrant>>, monitor: ReturnType<typeof own>, routes: Route[], deps: object = {}) => {
  const fake = recordingFetcher(router(routes));
  return { fake, result: facebookAdapter(grant, makeRequest(monitor), { fetcher: fake.fetcher, token: TOKEN, ...deps }) };
};

const POSTS_OK = [
  { id: `${FB_PAGE}_9001`, ageMs: 5 * HOUR, shares: 12, reactions: 240, comments: 18 },
  { id: `${FB_PAGE}_9002`, ageMs: 30 * HOUR, shares: null, reactions: 31, comments: 2, reel: true },
];

test("managed Page: posts, reels from the permalink, shares absent is hidden never zero, two calls", async () => {
  const grant = await ownGrant();
  const { fake, result } = run(grant, own(), baseRoutes(fbPage(POSTS_OK, "FBAFTER")));
  const page = await result;
  assert.equal(page.calls, 2, "Page token lookup + posts");
  assert.equal(fake.calls.length, 2);
  assert.deepEqual(page.posts.map(p => [p.externalId, p.format, p.sponsored, p.visibility]), [[`${FB_PAGE}_9001`, "unknown", null, "visible"], [`${FB_PAGE}_9002`, "reel", null, "visible"]]);
  const shares = page.observations.filter(o => o.metric === "shares");
  assert.deepEqual(shares.map(o => [o.state, o.value]), [["observed", 12], ["hidden", null]]);
  assert.deepEqual(page.observations.filter(o => o.metric === "reactions").map(o => [o.value, o.definition, o.precision]), [[240, "facebook.reactions_total.v1", "exact"], [31, "facebook.reactions_total.v1", "exact"]]);
  assert.equal(page.hiddenCount, 1);
  assert.equal(page.nextCursor, "FBAFTER");
  assert.equal(fake.calls[1].headers.authorization, "Bearer PAGE_TOKEN_FIXTURE_SECRET", "the Page's own token reads its posts");
});

test("pagination: the saved cursor is the posts `after`", async () => {
  const grant = await ownGrant();
  const { fake, result } = run(grant, own({ cursor: "FBAFTER" }), baseRoutes(fbPage([{ id: `${FB_PAGE}_9003`, ageMs: 80 * HOUR }])));
  const page = await result;
  assert.equal(fake.calls[1].parsed.searchParams.get("after"), "FBAFTER");
  assert.equal(page.nextCursor, null);
});

test("a hidden or unpublished post changes visibility and is still counted", async () => {
  const grant = await ownGrant();
  const items = [{ id: `${FB_PAGE}_9001`, ageMs: HOUR, hidden: true }, { id: `${FB_PAGE}_9002`, ageMs: 2 * HOUR, published: false }, { id: `${FB_PAGE}_9003`, ageMs: 3 * HOUR, hidden: false, published: true }];
  const page = await run(grant, own(), baseRoutes(fbPage(items))).result;
  assert.deepEqual(page.posts.map(p => p.visibility), ["hidden", "hidden", "visible"]);
  assert.ok(page.observations.length > 0);
});

test("deleted posts: an id the newest page covers and does not return is removed (observe)", async () => {
  const grant = await ownGrant();
  const monitor = own({ mode: "observe", cursor: "SAVED", dueChecks: [dueCheck(`${FB_PAGE}_9001`, 5 * HOUR, 3), dueCheck(`${FB_PAGE}_9099`, 10 * HOUR, 6)] });
  const page = await run(grant, monitor, baseRoutes(fbPage(POSTS_OK))).result;
  assert.deepEqual(page.removedExternalIds, [`${FB_PAGE}_9099`]);
  assert.deepEqual(page.posts.map(p => p.externalId), [`${FB_PAGE}_9001`]);
  assert.equal(page.nextCursor, "SAVED");
});

test("personal profiles, groups and feeds are refused before any request", async () => {
  const grant = await ownGrant();
  const rGrant = await rivalGrant();
  const cases: Array<[string, ReturnType<typeof own>, Awaited<ReturnType<typeof ownGrant>>]> = [
    ["profile account type", own({ accountType: "facebook_profile" }), grant],
    ["profile (rival)", rival({ accountType: "facebook_profile" }), rGrant],
    ["own id that is not a Page id", own({ externalAccountId: "someone.profile" }), grant],
    ["a group", rival({ externalAccountId: "groups" }), rGrant],
    ["a feed", rival({ externalAccountId: "feed" }), rGrant],
    ["profile.php", rival({ externalAccountId: "profile.php" }), rGrant],
    ["me", rival({ externalAccountId: "me" }), rGrant],
    ["a path with a slash", rival({ externalAccountId: "groups/12345" }), rGrant],
  ];
  for (const [name, monitor, g] of cases) {
    const attempt = run(g, monitor, baseRoutes(fbPage([])));
    await assert.rejects(attempt.result, (e: unknown) => e instanceof MonitorAdapterError && e.code === "scope_refused", name);
    assert.equal(attempt.fake.calls.length, 0, name);
  }
});

test("public Pages need Page Public Content Access: without it the policy issues no grant", async () => {
  const without = fixtureConnection("facebook", { productAccess: [] });
  const authority = fixtureAuthority({ connections: { facebook: without } });
  const decision = await authority.authorize({
    app: "estio", userId: "user_owner", locationId: "loc_estio_a", platform: "facebook", accountType: "facebook_page", operation: "account.discover_public", scope: "rival_public",
    route: "api_hosted", provenance: "scheduled_monitor", connectionId: without.id, fields: [], stage: "pre_external",
  });
  assert.equal(decision.allowed, false);
  assert.equal(decision.allowed ? "" : decision.reason, "missing_product_access");
});

test("public Page (rival): posts and visibility, no metrics, no paging, one call", async () => {
  const grant = await rivalGrant();
  const { fake, result } = run(grant, rival(), [{ match: PUBLIC, respond: () => jsonResponse(fbPublicPage([{ id: "330000000000001_7001", ageMs: 4 * HOUR }])) }]);
  const page = await result;
  assert.equal(page.calls, 1);
  assert.equal(fake.calls[0].parsed.pathname.endsWith(`/${FB_RIVAL}`), true);
  assert.deepEqual(page.posts.map(p => [p.externalId, p.authorExternalId]), [["330000000000001_7001", "330000000000001"]]);
  assert.deepEqual(page.observations, [], "the phase 1 connector reads no public metrics for a Facebook Page");
  assert.equal(page.nextCursor, null);
});

test("insights stay a separate grant and are not read here", async () => {
  const authority = fixtureAuthority();
  const grant = await ownGrant(authority);
  const insightsGrant = await issueGrant(authority, { platform: "facebook", operation: "account.read_own_insights", scope: "own_account" });
  const attempt = run(grant, own(), baseRoutes(fbPage(POSTS_OK)), { insightsGrant });
  await assert.rejects(attempt.result, (e: unknown) => e instanceof MonitorAdapterError && e.code === "grant_mismatch");
  assert.equal(attempt.fake.calls.length, 0);
  assert.ok(CAPABILITY_REGISTER.find(e => e.platform === "facebook" && e.operation === "account.read_own_insights" && e.scope === "own_account"));
});

test("provider errors become classified failures", async () => {
  const grant = await ownGrant();
  const fail = (status: number, body: unknown, headers: Record<string, string> = {}, onPosts = true) =>
    failureOf(run(grant, own(), onPosts
      ? [{ match: ACCOUNTS, respond: () => jsonResponse(fbManagedPages) }, { match: POSTS, respond: () => jsonWith(body, status, headers) }]
      : [{ match: ACCOUNTS, respond: () => jsonWith(body, status, headers) }]).result);
  const limited = await fail(429, metaErrorBody(32), { "Retry-After": "300" });
  assert.deepEqual([limited.code, limited.retryAfterSeconds, limited.calls], ["rate_limited", 300, 2]);
  const expired = await fail(401, metaErrorBody(190), {}, false);
  assert.deepEqual([expired.code, expired.pauseReason, expired.calls], ["auth", "connection_needs_reconnect", 1]);
  const lost = await fail(403, metaErrorBody(200));
  assert.deepEqual([lost.code, lost.pauseReason], ["permission", "permission_denied"]);
  const outage = await fail(502, { error: { code: 1 } });
  assert.deepEqual([outage.code, outage.retryable], ["transient", true]);
  const malformed = await failureOf(run(grant, own(), [{ match: ACCOUNTS, respond: () => jsonResponse(fbManagedPages) }, { match: POSTS, respond: () => jsonResponse([1, 2, 3]) }]).result);
  assert.equal(malformed.code, "invalid");
  // The Page is not among the pages the user manages: the Page token is missing, so the request is blocked, not sent.
  const notManaged = await failureOf(run(grant, own({ externalAccountId: "220000000000999" }), baseRoutes(fbPage([]))).result);
  assert.deepEqual([notManaged.code, notManaged.retryable], ["invalid", false]);
});
