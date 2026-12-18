import assert from "node:assert/strict";
import test from "node:test";
import { failure, type TrendsFailure } from "./inbox-policy";
import { createTrendsRouteHandlers } from "./route-handlers";

const LOC = "loc_a";
const ID = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";
const KEY = "03ac0352-c927-4f10-908c-1e87f4d3fa32";
const ORIGIN = "https://estio.co";

function fake(overrides: Record<string, unknown> = {}) {
  const calls: Array<{ fn: string; args: unknown[] }> = [];
  const track = (fn: string, value: unknown) => async (...args: unknown[]) => { calls.push({ fn, args }); return typeof value === "function" ? (value as (...a: unknown[]) => unknown)(...args) : value;};
  const inbox = {
    listContenders: track("list", { ok: true, items: [], nextCursor: null, facets: { topics: [], languages: [], markets: [], platforms: [] } }),
    getContender: track("get", { ok: true, contender: { id: ID } }),
    submitContender: track("submit", { ok: true, contenderId: ID, created: true, state: "new", version: 1, item: null }),
    decideContender: track("decide", { ok: true, state: "shortlisted", version: 2, item: null }),
    importContenderLink: track("import", { ok: true, recordId: ID, reused: false, state: "imported", version: 3, item: null }),
    markContendersSeen: track("seen", { ok: true, marked: 1 }),
    setTrendsEnabled: track("settings", { ok: true, enabled: true, version: 1 }),
  };
  for (const [name, value] of Object.entries(overrides)) (inbox as Record<string, unknown>)[name] = track(name, value);
  return { calls, handlers: createTrendsRouteHandlers(inbox as never) };
}

function post(body: unknown, options: { origin?: string | null; site?: string; raw?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", host: "estio.co", "sec-fetch-site": options.site ?? "same-origin" };
  if (options.origin !== null) headers.origin = options.origin ?? ORIGIN;
  return new Request("https://estio.co/api/studio/trends/x", { method: "POST", headers, body: options.raw ?? JSON.stringify(body) });
}
const json = async (response: Response) => response.json() as Promise<Record<string, unknown>>;
const intake = { url: "https://www.instagram.com/reel/Cabc12/", origin: "paste", idempotencyKey: KEY, destinationLocationId: LOC };

test("every response is no-store, success and failure", async () => {
  const { handlers } = fake({ listContenders: { ok: false, error: failure(403, "trends_disabled", "Trends is turned off for this Location.") } });
  const list = await handlers.list(new Request("https://estio.co/api/studio/trends/contenders"), LOC);
  assert.equal(list.headers.get("cache-control"), "no-store");
  assert.equal((await handlers.intake(post(intake, { origin: null }), LOC)).headers.get("cache-control"), "no-store");
});

test("list parses filters, cursor and limit from the query and returns items, nextCursor and facets", async () => {
  const { calls, handlers } = fake();
  const response = await handlers.list(new Request("https://estio.co/api/studio/trends/contenders?state=all&platform=tiktok&q=maker&since=7d&limit=999&cursor=abc"), LOC);
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(await json(response)), ["items", "nextCursor", "facets"]);
  const [location, filters, cursor, limit] = calls[0].args as [string, Record<string, unknown>, string, number];
  assert.equal(location, LOC);
  assert.deepEqual(filters, { state: "all", platform: "tiktok", q: "maker", since: "7d", topic: null, language: null, market: null });
  assert.deepEqual([cursor, limit], ["abc", 50]);
});

test("disabled is 403 with reason trends_disabled; a conflict is 409 with current", async () => {
  const disabled = fake({ listContenders: { ok: false, error: failure(403, "trends_disabled", "Trends is turned off for this Location.") } });
  const response = await disabled.handlers.list(new Request("https://estio.co/api/studio/trends/contenders"), LOC);
  assert.equal(response.status, 403);
  assert.deepEqual(await json(response), { error: "Trends is turned off for this Location.", reason: "trends_disabled" });
  const conflict: TrendsFailure = { ...failure(409, "conflict", "A teammate changed this. The latest state is shown."), current: { state: "dismissed", version: 7 } };
  const { handlers } = fake({ decideContender: { ok: false, error: conflict } });
  const result = await handlers.decide(post({ action: "shortlist", expectedVersion: 1 }), LOC, ID);
  assert.equal(result.status, 409);
  assert.deepEqual(await json(result), { error: conflict.message, reason: "conflict", current: { state: "dismissed", version: 7 } });
});

test("mutations need a verified Origin: missing, cross-site or foreign origins are 403 and run nothing", async () => {
  const { calls, handlers } = fake();
  for (const request of [post(intake, { origin: null }), post(intake, { origin: "https://evil.example" }), post(intake, { site: "cross-site" })]) {
    const response = await handlers.intake(request, LOC);
    assert.equal(response.status, 403);
    assert.equal((await json(response)).reason, "origin_blocked");
  }
  for (const request of [post({ ids: [] }, { origin: null }), post({ enabled: true, expectedVersion: 0 }, { origin: null })]) {
    assert.equal((await handlers.seen(request, LOC)).status, 403);
  }
  assert.equal((await handlers.decide(post({ action: "dismiss", expectedVersion: 1 }, { origin: null }), LOC, ID)).status, 403);
  assert.equal((await handlers.importLink(post({ expectedVersion: 1 }, { origin: null }), LOC, ID)).status, 403);
  assert.equal((await handlers.settings(post({ enabled: true, expectedVersion: 0 }, { origin: null }), LOC)).status, 403);
  assert.equal(calls.length, 0);
});

test("bodies over 8 KiB are 413, bad JSON and unknown or missing fields are 400, and nothing runs", async () => {
  const { calls, handlers } = fake();
  assert.equal((await handlers.intake(post({ ...intake, topic: "x".repeat(9000) }), LOC)).status, 413);
  assert.equal((await handlers.intake(post(null, { raw: "{not json" }), LOC)).status, 400);
  assert.equal((await handlers.intake(post({ ...intake, userId: "attacker" }), LOC)).status, 400);
  assert.equal((await handlers.intake(post({ ...intake, role: "ADMIN" }), LOC)).status, 400);
  assert.equal((await handlers.intake(post({ ...intake, origin: "api" }), LOC)).status, 400);
  assert.equal((await handlers.intake(post({ ...intake, idempotencyKey: "nope" }), LOC)).status, 400);
  assert.equal((await handlers.intake(post({ url: intake.url }), LOC)).status, 400);
  assert.equal((await handlers.decide(post({ action: "delete", expectedVersion: 1 }), LOC, ID)).status, 400);
  assert.equal((await handlers.decide(post({ action: "dismiss", expectedVersion: 0 }), LOC, ID)).status, 400);
  assert.equal((await handlers.decide(post({ action: "dismiss", expectedVersion: 1, reason: "boring" }), LOC, ID)).status, 400);
  assert.equal((await handlers.importLink(post({ expectedVersion: "1" }), LOC, ID)).status, 400);
  assert.equal((await handlers.seen(post({ ids: ["x"] }), LOC)).status, 400);
  assert.equal((await handlers.seen(post({ ids: Array.from({ length: 101 }, () => ID) }), LOC)).status, 400);
  assert.equal((await handlers.settings(post({ enabled: "yes", expectedVersion: 0 }), LOC)).status, 400);
  assert.equal((await handlers.settings(post({ enabled: true, expectedVersion: -1 }), LOC)).status, 400);
  assert.equal(calls.length, 0);
  assert.equal((await handlers.intake(new Request("https://estio.co/x", { method: "POST", headers: { origin: ORIGIN, host: "estio.co" } }), LOC)).status, 400);
});

test("intake: 201 for a new contender, 200 for an existing one, and only the session Location is passed", async () => {
  const created = fake();
  const first = await created.handlers.intake(post({ ...intake, topic: "Villas" }), LOC);
  assert.equal(first.status, 201);
  assert.deepEqual(await json(first), { contenderId: ID, created: true, state: "new", version: 1, item: null });
  assert.equal(created.calls[0].args[0], LOC);
  assert.deepEqual(created.calls[0].args[1], { ...intake, topic: "Villas" });
  const again = fake({ submitContender: { ok: true, contenderId: ID, created: false, state: "shortlisted", version: 2, item: null } });
  assert.equal((await again.handlers.intake(post(intake), LOC)).status, 200);
});

test("intake refusals keep the link reason so the dialog can explain it", async () => {
  const { handlers } = fake({ submitContender: { ok: false, error: failure(400, "invalid_link", "Trends accepts links from Instagram, TikTok, Facebook and YouTube.", "unsupported_platform") } });
  const response = await handlers.intake(post({ ...intake, url: "https://example.com/x" }), LOC);
  assert.equal(response.status, 400);
  assert.deepEqual(await json(response), { error: "Trends accepts links from Instagram, TikTok, Facebook and YouTube.", reason: "invalid_link", linkReason: "unsupported_platform" });
});

test("detail, decision, import, seen and settings pass the validated values through", async () => {
  const { calls, handlers } = fake();
  assert.equal((await handlers.detail(new Request("https://estio.co/x"), LOC, ID)).status, 200);
  assert.equal((await handlers.detail(new Request("https://estio.co/x"), LOC, "not-a-uuid")).status, 404);
  const decision = await handlers.decide(post({ action: "dismiss", expectedVersion: 4, reason: "off_topic" }), LOC, ID);
  assert.deepEqual(await json(decision), { state: "shortlisted", version: 2, item: null });
  assert.deepEqual(calls.find(c => c.fn === "decide")!.args, [LOC, ID, { action: "dismiss", expectedVersion: 4, reason: "off_topic" }]);
  assert.equal((await handlers.decide(post({ action: "dismiss", expectedVersion: 4 }), LOC, "bad")).status, 404);
  assert.deepEqual(await json(await handlers.importLink(post({ expectedVersion: 2 }), LOC, ID)), { recordId: ID, reused: false, state: "imported", version: 3, item: null });
  assert.deepEqual(await json(await handlers.seen(post({ ids: [ID] }), LOC)), { marked: 1 });
  assert.deepEqual(calls.find(c => c.fn === "seen")!.args, [LOC, [ID]]);
  assert.deepEqual(await json(await handlers.settings(post({ enabled: true, expectedVersion: 0 }), LOC)), { enabled: true, version: 1 });
});

test("an unexpected error is a plain 503 without its text", async () => {
  const { handlers } = fake({ listContenders: () => { throw new Error("password=hunter2 at postgres://db"); } });
  const response = await handlers.list(new Request("https://estio.co/api/studio/trends/contenders"), LOC);
  assert.equal(response.status, 503);
  assert.equal(JSON.stringify(await json(response)).includes("hunter2"), false);
});
