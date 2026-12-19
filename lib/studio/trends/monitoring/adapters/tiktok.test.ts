import assert from "node:assert/strict";
import test from "node:test";
import { MonitorAdapterError } from "../errors";
import {
  HOUR, TOKEN, TT_OPEN_ID, dueCheck, failureOf, fixtureAuthority, issueGrant, jsonResponse, jsonWith, makeMonitor, makeRequest, path, recordingFetcher, router, tiktokErrorBody, ttPage, type Route,
} from "../test-support";
import { tiktokAdapter } from "./tiktok";

const LIST = path(/\/v2\/video\/list\/$/);
const QUERY = path(/\/v2\/video\/query\/$/);
const own = (extra: Partial<Parameters<typeof makeMonitor>[0]> = {}) => makeMonitor({ platform: "tiktok", scope: "own_account", externalAccountId: TT_OPEN_ID, ...extra });
const ownGrant = (a = fixtureAuthority()) => issueGrant(a, { platform: "tiktok", operation: "account.read_own_media", scope: "own_account" });
const run = (grant: Awaited<ReturnType<typeof ownGrant>>, monitor: ReturnType<typeof own>, routes: Route[], extra: Parameters<typeof makeRequest>[1] = {}) => {
  const fake = recordingFetcher(router(routes));
  return { fake, result: tiktokAdapter(grant, makeRequest(monitor, extra), { fetcher: fake.fetcher, token: TOKEN }) };
};
const V1 = "7300000000000000001", V2 = "7300000000000000002", V3 = "7300000000000000003";

test("own videos: counts, hidden counts are never zero, sponsored only when the provider marks it", async () => {
  const grant = await ownGrant();
  const items = [{ id: V1, ageMs: 2 * HOUR, views: 5000, likes: 300, brand: true }, { id: V2, ageMs: 9 * HOUR, views: 800, likes: null, brand: false }, { id: V3, ageMs: 20 * HOUR }];
  const { fake, result } = run(grant, own(), [{ match: LIST, respond: () => jsonResponse(ttPage(items, 1764000000000)) }]);
  const page = await result;
  assert.equal(page.calls, 1);
  assert.equal(fake.calls[0].method, "POST");
  assert.deepEqual(page.posts.map(p => [p.externalId, p.sponsored, p.format]), [[V1, true, "unknown"], [V2, false, "unknown"], [V3, null, "unknown"]]);
  const likes = page.observations.filter(o => o.metric === "likes");
  assert.deepEqual(likes.map(o => [o.externalPostId, o.state, o.value]), [[V1, "observed", 300], [V2, "hidden", null], [V3, "observed", 50]]);
  assert.ok(page.observations.every(o => o.definition.startsWith("tiktok.") && o.precision === "exact"));
  assert.equal(page.nextCursor, "1764000000000");
  assert.ok(!page.observations.some(o => o.state !== "observed" && o.value === 0));
});

test("sponsored stays null when the grant does not name the marker", async () => {
  const authority = fixtureAuthority();
  const grant = await issueGrant(authority, { platform: "tiktok", operation: "account.read_own_media", scope: "own_account", fields: ["id", "title", "create_time", "share_url", "view_count", "like_count"] });
  const page = await run(grant, own(), [{ match: LIST, respond: () => jsonResponse(ttPage([{ id: V1, ageMs: HOUR, brand: true }])) }]).result;
  assert.equal(page.posts[0].sponsored, null);
  assert.ok(page.droppedFields.includes("brand_content_toggle"));
});

test("pagination and the horizon", async () => {
  const grant = await ownGrant();
  const second = run(grant, own({ cursor: "1764000000000" }), [{ match: LIST, respond: () => jsonResponse(ttPage([{ id: V3, ageMs: 5 * HOUR }])) }]);
  const page = await second.result;
  assert.equal(JSON.parse(second.fake.calls[0].body!).cursor, 1764000000000);
  assert.equal(page.nextCursor, null);
  const old = await run(grant, own(), [{ match: LIST, respond: () => jsonResponse(ttPage([{ id: V1, ageMs: 45 * 24 * HOUR }], 1763000000000)) }]).result;
  assert.equal(old.nextCursor, null, "past the 30 day horizon the cycle ends");
  const empty = await run(grant, own(), [{ match: LIST, respond: () => jsonResponse({ data: { videos: [], has_more: false }, error: { code: "ok" } }) }]).result;
  assert.deepEqual([empty.posts.length, empty.nextCursor], [0, null]);
});

test("observe reads the due ids by query (at most 20), removes ids that do not come back, and keeps the saved cursor", async () => {
  const grant = await ownGrant();
  const checks = [dueCheck(V1, 2 * HOUR, 1), dueCheck(V2, 9 * HOUR, 6), dueCheck(V3, 20 * HOUR, 12)];
  const { fake, result } = run(grant, own({ mode: "observe", cursor: "1764000000000", dueChecks: checks }), [
    { match: QUERY, respond: () => jsonResponse(ttPage([{ id: V1, ageMs: 2 * HOUR }, { id: V3, ageMs: 20 * HOUR }])) },
  ]);
  const page = await result;
  assert.equal(fake.calls.length, 1);
  assert.deepEqual(JSON.parse(fake.calls[0].body!), { filters: { video_ids: [V1, V2, V3] } });
  assert.deepEqual(page.removedExternalIds, [V2]);
  assert.deepEqual([...new Set(page.observations.map(o => o.externalPostId))].sort(), [V1, V3]);
  assert.equal(page.nextCursor, "1764000000000");

  const many = Array.from({ length: 30 }, (_, i) => dueCheck(`73000000000000001${String(i).padStart(2, "0")}`, 2 * HOUR, 1));
  const big = run(grant, own({ mode: "observe", dueChecks: many }), [{ match: QUERY, respond: () => jsonResponse(ttPage([])) }]);
  await big.result;
  assert.equal(JSON.parse(big.fake.calls[0].body!).filters.video_ids.length, 20, "the query endpoint reads 20 ids at most; the rest wait for the next run");

  const none = run(grant, own({ mode: "observe", dueChecks: [] }), []);
  const empty = await none.result;
  assert.deepEqual([empty.calls, none.fake.calls.length, empty.posts.length], [0, 0, 0], "nothing due, nothing read");
});

test("rival monitoring is refused before any grant check or request", async () => {
  const grant = await ownGrant();
  const rival = run(grant, own({ scope: "rival_public" }), []);
  await assert.rejects(rival.result, (e: unknown) => e instanceof MonitorAdapterError && e.code === "scope_refused");
  assert.equal(rival.fake.calls.length, 0);
  // The policy agrees: the register blocks every rival TikTok capability, so no grant exists for it.
  const decision = await fixtureAuthority().authorize({
    app: "estio", userId: "user_owner", locationId: "loc_estio_a", platform: "tiktok", accountType: "tiktok_user", operation: "account.discover_public", scope: "rival_public",
    route: "api_hosted", provenance: "scheduled_monitor", connectionId: "tiktok:estio:user_owner", fields: [], stage: "pre_external",
  });
  assert.deepEqual([decision.allowed, decision.allowed ? "" : decision.reason], [false, "capability_blocked"]);
});

test("provider errors: envelope codes, HTTP statuses and Retry-After", async () => {
  const grant = await ownGrant();
  const fail = (status: number, body: unknown, headers: Record<string, string> = {}) => failureOf(run(grant, own(), [{ match: LIST, respond: () => jsonWith(body, status, headers) }]).result);
  const limited = await fail(200, tiktokErrorBody("rate_limit_exceeded"));
  assert.deepEqual([limited.code, limited.retryable, limited.retryAfterSeconds, limited.calls], ["rate_limited", true, 60, 1]);
  const withHeader = await fail(429, tiktokErrorBody("rate_limit_exceeded"), { "Retry-After": "240" });
  assert.equal(withHeader.retryAfterSeconds, 240);
  const expired = await fail(401, tiktokErrorBody("access_token_invalid"));
  assert.deepEqual([expired.code, expired.pauseReason], ["auth", "connection_needs_reconnect"]);
  const scope = await fail(200, tiktokErrorBody("scope_not_authorized"));
  assert.deepEqual([scope.code, scope.pauseReason], ["permission", "permission_denied"]);
  const missing = await fail(200, tiktokErrorBody("resource_not_found"));
  assert.equal(missing.code, "not_found");
  const internal = await fail(200, tiktokErrorBody("internal_error"));
  assert.deepEqual([internal.code, internal.retryable], ["transient", true]);
  const outage = await fail(500, {});
  assert.equal(outage.code, "transient");
  const noEnvelope = await fail(200, { data: { videos: [] } });
  assert.equal(noEnvelope.code, "invalid");
  assert.ok(!JSON.stringify([limited, expired, scope]).match(/ECHOED|FIXTURE_ACCESS_TOKEN/));
});
