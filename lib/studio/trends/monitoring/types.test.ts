import assert from "node:assert/strict";
import test from "node:test";
import { FIXTURE_NOW, FIXTURE_REGISTER, fixtureAuthority, igDiscoveryPage, igOwnPage, issueGrant, makeMonitor, makeRequest, IG_OWN_ID, TOKEN, jsonResponse, recordingFetcher, router, path } from "./test-support";
import { instagramAdapter } from "./adapters/instagram";
import {
  MonitorPayloadError, parseMonitorRunInput, toCommitArgs, validateCommitArgs, type CommitPageArgs, type MonitorPage,
} from "./types";

const beginRun = {
  outcome: "ready", runId: "r1", monitorId: "m1", mode: "observe", app: "estio", platform: "youtube", accountType: "youtube_channel", scope: "rival_public",
  externalAccountId: "UCfixtureChannel00000001", connectionId: null, connectionVersion: null, route: "api_hosted", fields: ["viewCount"], languages: ["en"], markets: [], topics: [],
  cadenceMinutes: 60, dailyCallBudget: 100, consentVersion: 2, startedBy: "mn_admin_a2", evidenceIds: ["t.evidence.youtube"], operations: ["monitor.schedule"],
  cursor: null, cursorVersion: 1, reservedCalls: 4,
  dueChecks: [{ externalId: "VIDOBSERV01", checkpointHours: 1, dueAt: "2026-12-18T12:00:00+00:00", contenderId: "11111111-1111-4111-8111-111111111111" }],
};

test("the run input mirrors the begin_run answer", () => {
  const input = parseMonitorRunInput(beginRun);
  assert.ok(input);
  assert.equal(input.runId, "r1");
  assert.equal(input.dueChecks[0].checkpointHours, 1);
  assert.equal(input.connectionId, null);
  assert.equal(parseMonitorRunInput({ outcome: "already_committed" }), null);
  assert.equal(parseMonitorRunInput({ ...beginRun, platform: "myspace" }), null);
  assert.equal(parseMonitorRunInput({ ...beginRun, accountType: "instagram_professional" }), null, "account type must belong to the platform");
  assert.equal(parseMonitorRunInput({ ...beginRun, route: "local_browser" }), null);
  assert.equal(parseMonitorRunInput({ ...beginRun, mode: "later" }), null);
  assert.equal(parseMonitorRunInput({ ...beginRun, dueChecks: Array.from({ length: 51 }, () => beginRun.dueChecks[0]) }), null);
  assert.equal(parseMonitorRunInput({ ...beginRun, dueChecks: [{ ...beginRun.dueChecks[0], dueAt: "nope" }] }), null);
  assert.equal(parseMonitorRunInput({ ...beginRun, consentVersion: "2" }), null);
  assert.equal(parseMonitorRunInput(null), null);
  assert.equal(parseMonitorRunInput("x"), null);
});

async function realPage(): Promise<{ page: MonitorPage; ctx: Parameters<typeof toCommitArgs>[1] }> {
  const authority = fixtureAuthority();
  const grant = await issueGrant(authority, { platform: "instagram", operation: "account.read_own_media", scope: "own_account" });
  const fake = recordingFetcher(router([{ match: path(/\/media$/), respond: () => jsonResponse(igOwnPage([{ id: "17900000000000011", ageMs: 6 * 3_600_000, likes: null }, { id: "17900000000000012", ageMs: 1_800_000, product: "FEED", type: "IMAGE" }])) }]));
  const monitor = makeMonitor({ platform: "instagram", scope: "own_account", externalAccountId: IG_OWN_ID });
  const page = await instagramAdapter(grant, makeRequest(monitor), { fetcher: fake.fetcher, token: TOKEN });
  return { page, ctx: { platform: "instagram", grant, now: FIXTURE_NOW, expectedCursorVersion: 1 } };
}

test("a page serializes to exactly the JSON commit_page accepts", async () => {
  const { page, ctx } = await realPage();
  const args = toCommitArgs(page, ctx);
  assert.deepEqual(Object.keys(args).sort(), ["p_calls", "p_expected_cursor_version", "p_meta", "p_next_cursor", "p_observations", "p_posts"]);
  assert.equal(args.p_expected_cursor_version, 1);
  assert.equal(args.p_calls, 1);
  const post = args.p_posts[0];
  assert.deepEqual(Object.keys(post).sort(), ["author", "authorExternalId", "canonicalUrl", "deleteBy", "displayFields", "evidenceId", "externalId", "format", "publishedAt", "visibility"]);
  assert.equal(post.format, "reel");
  assert.equal(post.visibility, "visible");
  assert.equal(post.deleteBy, "2027-03-18T12:00:00.000Z", "observation time + the grant's 90 days");
  assert.equal(post.evidenceId, ctx.grant.evidenceId);
  const hidden = args.p_observations.find(o => o.externalId === "17900000000000011" && o.metric === "likes")!;
  assert.deepEqual(hidden, {
    externalId: "17900000000000011", metric: "likes", value: null, state: "hidden", precision: "exact", definition: "instagram.like_count.v1",
    observedAt: "2026-12-18T12:00:00.000Z", deleteBy: "2027-03-18T12:00:00.000Z", evidenceId: ctx.grant.evidenceId,
  });
  assert.deepEqual(Object.keys(args.p_meta).sort(), ["droppedFields", "hiddenCount", "missingCount", "removedExternalIds"]);
  assert.equal(args.p_meta.hiddenCount, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(args)), args, "plain JSON");
  assert.deepEqual(validateCommitArgs(args, { now: FIXTURE_NOW, allowedFields: ctx.grant.allowedFields }), []);
});

test("display fields are limited to the grant's allowed fields", async () => {
  const { page, ctx } = await realPage();
  const dirty: MonitorPage = { ...page, posts: page.posts.map(p => ({ ...p, fields: { ...p.fields, secret_field: "x", message: "not allowed" } })) };
  const args = toCommitArgs(dirty, ctx);
  for (const p of args.p_posts) {
    for (const key of Object.keys(p.displayFields ?? {})) assert.ok(ctx.grant.allowedFields.includes(key), key);
    assert.ok(!("secret_field" in (p.displayFields ?? {})) && !("message" in (p.displayFields ?? {})));
  }
  const handBuilt = JSON.parse(JSON.stringify(args)) as CommitPageArgs;
  (handBuilt.p_posts[0].displayFields as Record<string, unknown>).secret_field = "x";
  assert.ok(validateCommitArgs(handBuilt, { now: FIXTURE_NOW, allowedFields: ctx.grant.allowedFields }).some(p => p.includes("displayFields.secret_field")));
});

test("the validator rejects anything SQL would reject, and unknown keys", async () => {
  const { page, ctx } = await realPage();
  const good = toCommitArgs(page, ctx);
  const clone = (): CommitPageArgs => JSON.parse(JSON.stringify(good));
  const opts = { now: FIXTURE_NOW };
  const mutations: Array<[string, (a: CommitPageArgs) => void, string]> = [
    ["http url", a => { a.p_posts[0].canonicalUrl = "http://www.instagram.com/x"; }, "canonicalUrl"],
    ["missing url", a => { a.p_posts[0].canonicalUrl = ""; }, "canonicalUrl"],
    ["empty id", a => { a.p_posts[0].externalId = ""; }, "externalId"],
    ["control character in id", a => { a.p_posts[0].externalId = "a\nb"; }, "externalId"],
    ["unknown format", a => { (a.p_posts[0] as { format: string }).format = "video"; }, "format"],
    ["unknown visibility", a => { (a.p_posts[0] as { visibility: string }).visibility = "gone"; }, "visibility"],
    ["published in the future", a => { a.p_posts[0].publishedAt = "2026-12-19T12:00:00.000Z"; }, "publishedAt"],
    ["published before 2005", a => { a.p_posts[0].publishedAt = "2004-12-31T00:00:00.000Z"; }, "publishedAt"],
    ["delete-by in the past", a => { a.p_posts[0].deleteBy = "2026-12-18T11:00:00.000Z"; }, "deleteBy"],
    ["delete-by over 400 days", a => { a.p_posts[0].deleteBy = "2028-06-01T00:00:00.000Z"; }, "deleteBy"],
    ["extra post key", a => { (a.p_posts[0] as unknown as Record<string, unknown>).caption = "x"; }, "p_posts[0].caption"],
    ["extra observation key", a => { (a.p_observations[0] as unknown as Record<string, unknown>).raw = {}; }, "raw"],
    ["extra meta key", a => { (a.p_meta as unknown as Record<string, unknown>).provider = "x"; }, "p_meta.provider"],
    ["extra argument", a => { (a as unknown as Record<string, unknown>).p_secret = 1; }, "args.p_secret"],
    ["duplicate post", a => { a.p_posts.push(a.p_posts[0]); }, "duplicate"],
    ["duplicate observation", a => { a.p_observations.push(a.p_observations[0]); }, "duplicate"],
    ["bad metric name", a => { a.p_observations[0].metric = "Likes"; }, "metric"],
    ["observed without a value", a => { const o = a.p_observations.find(x => x.state === "observed")!; o.value = null; }, "value"],
    ["hidden with a value (a hidden count is never a number)", a => { const o = a.p_observations.find(x => x.state === "hidden")!; o.value = 0; }, "value"],
    ["negative value", a => { const o = a.p_observations.find(x => x.state === "observed")!; o.value = -1; }, "value"],
    ["unknown precision", a => { (a.p_observations[0] as { precision: string }).precision = "approx"; }, "precision"],
    ["observed in the future", a => { a.p_observations[0].observedAt = "2026-12-18T12:05:00.000Z"; }, "observedAt"],
    ["delete-by before observation", a => { a.p_observations[0].deleteBy = "2026-12-17T00:00:00.000Z"; }, "deleteBy"],
    ["calls out of range", a => { a.p_calls = 1001; }, "p_calls"],
    ["negative calls", a => { a.p_calls = -1; }, "p_calls"],
    ["cursor version 0", a => { a.p_expected_cursor_version = 0; }, "p_expected_cursor_version"],
    ["cursor with a control character", a => { a.p_next_cursor = "a\u0000b"; }, "p_next_cursor"],
    ["201 posts", a => { a.p_posts = Array.from({ length: 201 }, (_, i) => ({ ...a.p_posts[0], externalId: `p${i}` })); }, "p_posts"],
    ["201 removed ids", a => { a.p_meta.removedExternalIds = Array.from({ length: 201 }, (_, i) => `r${i}`); }, "removedExternalIds"],
  ];
  for (const [name, mutate, needle] of mutations) {
    const bad = clone();
    mutate(bad);
    const problems = validateCommitArgs(bad, opts);
    assert.ok(problems.length > 0 && problems.some(p => p.includes(needle)), `${name}: ${JSON.stringify(problems)}`);
  }
  assert.deepEqual(validateCommitArgs(clone(), opts), []);
  assert.ok(validateCommitArgs(null).length > 0);
});

test("an observation older than the run by more than 5 minutes is rejected when the run time is known", async () => {
  const { page, ctx } = await realPage();
  const args = toCommitArgs(page, ctx);
  assert.deepEqual(validateCommitArgs(args, { now: FIXTURE_NOW, runCreatedAt: new Date(FIXTURE_NOW.getTime() - 60_000) }), []);
  assert.ok(validateCommitArgs(args, { now: FIXTURE_NOW, runCreatedAt: new Date(FIXTURE_NOW.getTime() + 10 * 60_000) }).some(p => p.includes("observedAt")));
});

test("a page that mixes providers or provenances is rejected before commit", async () => {
  const { page, ctx } = await realPage();
  const mixed: MonitorPage = { ...page, observations: [...page.observations, { ...page.observations[0], metric: "views", definition: "tiktok.view_count.v1" }] };
  assert.throws(() => toCommitArgs(mixed, ctx), (e: unknown) => e instanceof MonitorPayloadError && e.problems.includes("definitions.mixed_providers"));
  const otherProvenance: MonitorPage = { ...page, observations: page.observations.map(o => ({ ...o, provenance: "on_demand_api" as const })) };
  assert.throws(() => toCommitArgs(otherProvenance, ctx), (e: unknown) => e instanceof MonitorPayloadError && e.problems.includes("observations.provenance"));
});

test("a grant that allows no storage cannot produce a commit", async () => {
  const { page, ctx } = await realPage();
  assert.throws(() => toCommitArgs(page, { ...ctx, grant: { ...ctx.grant, retentionMaxDays: null } as never }), MonitorPayloadError);
});

test("errors carry problem paths only, never values", async () => {
  const { page, ctx } = await realPage();
  const bad: MonitorPage = { ...page, posts: page.posts.map(p => ({ ...p, canonicalUrl: "http://secret.example/SECRET_VALUE" })) };
  try { toCommitArgs(bad, ctx); assert.fail("must throw"); } catch (e) {
    assert.ok(e instanceof MonitorPayloadError);
    assert.ok(!JSON.stringify(e.problems).includes("SECRET_VALUE"));
    assert.ok(!e.message.includes("SECRET_VALUE"));
  }
  assert.ok(FIXTURE_REGISTER.length > 0 && igDiscoveryPage([]) !== undefined);
});
