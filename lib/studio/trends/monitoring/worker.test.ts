import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import type { StudioDb } from "../../db";
import { StudioDbError } from "../../db";
import { StudioJobError } from "../../worker/handlers";
import type { StudioJob } from "../../worker/queue";
import { createTrendsAuthority, type TrendsAuthority } from "../authority";
import { CAPABILITY_REGISTER } from "../capability-register";
import { resolveMonitorCredentials } from "./credentials";
import { createTrendsMonitorHandler, type TrendsMonitorDeps } from "./worker";
import {
  FIXTURE_NOW, HOUR, IG_OWN_ID, LOC_ESTIO_A, TOKEN, USER_OWNER, YT_API_KEY, YT_CHANNEL, fixtureAuthority, igOwnPage, jsonResponse, jsonWith, makeMonitor, path as route,
  recordingFetcher, router, youtubeErrorBody, ytPlaylist, ytVideosRoute, type FakeHandler, type MonitorSpec, type YtItem,
} from "./test-support";

const RUN = "11111111-aaaa-4aaa-8aaa-111111111111";
const MON = "22222222-bbbb-4bbb-8bbb-222222222222";
const JOB = "33333333-cccc-4ccc-8ccc-333333333333";
const LEASE = "44444444-dddd-4ddd-8ddd-444444444444";
const sqlError = (code: string) => new StudioDbError(500, code);

type Handlers = Record<string, (args: Record<string, unknown>) => unknown>;
function fakeDb(handlers: Handlers) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const db = {
    async call(fn: string, args: Record<string, unknown> = {}) {
      calls.push({ fn, args });
      const handler = handlers[fn];
      if (!handler) throw new Error(`unhandled ${fn}`);
      return handler(args);
    },
    async rows() { return []; },
    async one() { return null; },
  } as unknown as StudioDb;
  return { db, calls, names: () => calls.map(c => c.fn) };
}

const ready = (spec: MonitorSpec, over: Record<string, unknown> = {}) => ({ outcome: "ready", ...makeMonitor(spec), runId: RUN, monitorId: MON, ...over });
const CATALOG: YtItem[] = [
  { id: "vid00000001", ageMs: 2 * HOUR, views: 15000, likes: 900, comments: 41 },
  { id: "vid00000002", ageMs: 26 * HOUR, views: 220, likes: null, comments: 3 },
];
const PLAYLIST = route(/\/youtube\/v3\/playlistItems$/);
const ytRoutes = [{ match: PLAYLIST, respond: () => jsonResponse(ytPlaylist(["vid00000001", "vid00000002"], "NEXT")) }, ytVideosRoute(CATALOG)];
const rivalSpec: MonitorSpec = { platform: "youtube", scope: "rival_public", externalAccountId: YT_CHANNEL };

const job = (over: Partial<StudioJob> = {}): StudioJob => ({
  id: JOB, location_id: LOC_ESTIO_A, kind: "studio.trends_monitor", payload: { runId: RUN, monitorId: MON }, lease_token: LEASE, attempts: 1, max_attempts: 3, ...over });

interface World {
  before?: (args: Record<string, unknown>) => unknown; begin?: () => unknown; commit?: (args: Record<string, unknown>) => unknown; fail?: (args: Record<string, unknown>) => unknown;
  authority?: TrendsAuthority; fetch?: FakeHandler; credentials?: TrendsMonitorDeps["credentials"]; controller?: AbortController; pendingVideoIds?: TrendsMonitorDeps["pendingVideoIds"];
  spec?: MonitorSpec; monitor?: Record<string, unknown>;
}
function setup(w: World = {}) {
  const { db, calls, names } = fakeDb({
    studio_trends_before_request: w.before ?? (() => true),
    studio_trends_begin_run: w.begin ?? (() => ready(w.spec ?? rivalSpec, w.monitor)),
    studio_trends_commit_page: w.commit ?? (() => ({ outcome: "committed" })),
    studio_trends_fail_run: w.fail ?? (() => ({ outcome: "failed" })),
  });
  const provider = recordingFetcher(w.fetch ?? router(ytRoutes));
  const controller = w.controller ?? new AbortController();
  const deps: TrendsMonitorDeps = {
    db, authority: w.authority ?? fixtureAuthority(), fetcher: provider.fetcher, now: () => FIXTURE_NOW,
    credentials: w.credentials ?? (async () => ({ apiKey: YT_API_KEY })), ...(w.pendingVideoIds ? { pendingVideoIds: w.pendingVideoIds } : {}),
  };
  const handler = createTrendsMonitorHandler(deps);
  const run = () => handler(job(), { signal: controller.signal, workerId: "worker-1" });
  return { run, db, calls, names, provider, controller };
}
const failArgs = (calls: Array<{ fn: string; args: Record<string, unknown> }>) => calls.find(c => c.fn === "studio_trends_fail_run")!.args;
const throwing = (message = "load failed"): TrendsAuthority => ({
  authorize: async () => { throw new Error(message); }, recheck: async () => { throw new Error(message); }, authorizeManualLink: async () => { throw new Error(message); },
});
const rejects = async (run: () => Promise<unknown>, code: string, retryable?: boolean) => {
  const error = await run().then(() => null, (e: unknown) => e);
  assert.ok(error instanceof StudioJobError, `expected StudioJobError, got ${String(error)}`);
  assert.equal(error.code, code);
  if (retryable !== undefined) assert.equal(error.retryable, retryable);
  return error;
};

test("a full run: begin, authorize, read one page, recheck, commit with the cursor version, nothing else", async () => {
  const t = setup();
  const result = await t.run();
  assert.deepEqual(t.names(), ["studio_trends_begin_run", ...Array(3).fill("studio_trends_before_request"), "studio_trends_commit_page"]);
  assert.equal(result.outcome, "committed");
  const commit = t.calls.at(-1)!.args;
  assert.deepEqual({ loc: commit.p_location, run: commit.p_run, job: commit.p_job, worker: commit.p_worker, lease: commit.p_lease }, { loc: LOC_ESTIO_A, run: RUN, job: JOB, worker: "worker-1", lease: LEASE });
  assert.equal(commit.p_expected_cursor_version, 1);
  assert.equal(commit.p_next_cursor, "NEXT");
  assert.deepEqual((commit.p_posts as Array<{ externalId: string }>).map(p => p.externalId), ["vid00000001", "vid00000002"]);
  assert.ok((commit.p_observations as unknown[]).length >= 4);
  assert.equal(commit.p_calls, 3);
  assert.ok(t.provider.calls.length === 3 && t.provider.calls.every(c => c.parsed.hostname === "www.googleapis.com" && c.method === "GET"));
  // The queue and SQL never see a grant, a key or a token.
  const text = JSON.stringify(t.calls);
  for (const secret of [YT_API_KEY, "trends_capability_grant", "allowedFields"]) assert.ok(!text.includes(secret), secret);
});

test("a second attempt after a commit that was recorded does no read and no write", async () => {
  const t = setup({ begin: () => ({ outcome: "already_committed" }) });
  assert.deepEqual(await t.run(), { runId: RUN, outcome: "already_committed" });
  assert.deepEqual(t.names(), ["studio_trends_begin_run"]);
  assert.equal(t.provider.calls.length, 0);
});

test("a stale cursor or an already committed answer at commit is success without a new write", async () => {
  for (const answer of [{ outcome: "already_committed" }, { outcome: "already_committed", reason: "stale_cursor" }]) {
    const t = setup({ commit: () => answer });
    const result = await t.run();
    assert.equal(result.outcome, "already_committed");
    assert.ok(!t.names().includes("studio_trends_fail_run"));
  }
});

test("retry after a crash before commit reads again and commits once; the same job after a commit is a no-op", async () => {
  let committed = false;
  const t = setup({ begin: () => (committed ? { outcome: "already_committed" } : ready(rivalSpec)), commit: () => { committed = true; return { outcome: "committed" }; } });
  assert.equal((await t.run()).outcome, "committed");
  assert.equal((await t.run()).outcome, "already_committed");
  assert.equal(t.names().filter(n => n === "studio_trends_commit_page").length, 1);
});

test("an invalid payload does nothing", async () => {
  const t = setup();
  const handler = createTrendsMonitorHandler({ db: t.db, authority: fixtureAuthority(), fetcher: t.provider.fetcher, credentials: async () => ({}) });
  await rejects(() => handler(job({ payload: { runId: "not-a-uuid", monitorId: MON } }), { signal: t.controller.signal, workerId: "w" }), "invalid_job_payload", false);
  assert.equal(t.calls.length, 0);
});

test("production register: every grant is denied before any credential or provider call; the monitor is paused with the reason", async () => {
  const authority = fixtureAuthority({ register: CAPABILITY_REGISTER });
  const specs: MonitorSpec[] = [rivalSpec, { platform: "youtube", scope: "own_account", externalAccountId: YT_CHANNEL },
    { platform: "instagram", scope: "own_account", externalAccountId: IG_OWN_ID }, { platform: "instagram", scope: "rival_public", externalAccountId: "rival_demo.studio" },
    { platform: "facebook", scope: "rival_public", externalAccountId: "220000000000001" }, { platform: "tiktok", scope: "own_account", externalAccountId: "open-id-fixture-0001" }];
  for (const spec of specs) {
    let credentialReads = 0;
    const t = setup({ authority, spec, credentials: async () => { credentialReads += 1; return {}; } });
    await rejects(t.run, "trends_permission", false);
    const args = failArgs(t.calls);
    assert.equal(args.p_code, "permission");
    assert.ok(["capability_unverified", "monitor_not_permitted"].includes(String(args.p_pause_reason)), `${spec.platform}/${spec.scope}: ${String(args.p_pause_reason)}`);
    assert.equal(args.p_calls, 0);
    assert.equal(t.provider.calls.length, 0, "no provider request");
    assert.equal(credentialReads, 0, "no stored secret read");
  }
});

test("an unavailable authority is unconfirmed: a retryable failure, never a pause", async () => {
  const t = setup({ authority: throwing() });
  await rejects(t.run, "trends_transient", false);
  const args = failArgs(t.calls);
  assert.deepEqual([args.p_code, args.p_retryable, args.p_pause_reason], ["transient", true, null]);
  assert.equal(t.provider.calls.length, 0);
});

test("a TikTok rival monitor is refused as out of scope before any check or request", async () => {
  const t = setup({ spec: { platform: "tiktok", scope: "rival_public", externalAccountId: "open-id-fixture-0001" } });
  await rejects(t.run, "trends_permission");
  assert.deepEqual([failArgs(t.calls).p_code, failArgs(t.calls).p_pause_reason], ["permission", "scope_not_permitted"]);
  assert.equal(t.provider.calls.length, 0);
});

test("missing operations or evidence refuses the run before credentials", async () => {
  for (const monitor of [{ operations: ["monitor.schedule"] }, { evidenceIds: ["stale"] }]) {
    const t = setup({ monitor, credentials: async () => assert.fail("Credential read without consent") });
    await rejects(t.run, "trends_permission", false);
    assert.equal(failArgs(t.calls).p_pause_reason, "consent_changed");
    assert.equal(t.provider.calls.length, 0);
  }
});

test("a SQL fence stops subsequent HTTP calls when consent, quota or the lease changes", async () => {
  for (const [sqlState, code] of [["42501", "trends_authority_lost"], ["55000", "trends_authority_lost"],
    ["TR001", "trends_consent_changed"], ["TR002", "trends_budget_exhausted"], ["40001", "worker_lease_lost"]]) {
    let calls = 0;
    const t = setup({ before: () => { if (++calls === 2) throw sqlError(sqlState); return true; } });
    await rejects(t.run, code);
    assert.equal(t.provider.calls.length, 1, sqlState);
    assert.ok(!t.names().includes("studio_trends_commit_page"));
    if (sqlState !== "40001") assert.equal(failArgs(t.calls).p_calls, 1);
  }
});

test("revoked authority between provider calls stops the page even when the lease still holds", async () => {
  let revoked = false;
  const real = fixtureAuthority();
  const t = setup({
    authority: { ...real, authorize: input => revoked
      ? Promise.resolve({ allowed: false, reason: "connection_revoked", detail: "revoked" })
      : real.authorize(input) },
    fetch: () => { revoked = true; return jsonResponse(ytPlaylist(["vid00000001"])); },
  });
  await rejects(t.run, "trends_permission", false);
  assert.equal(t.provider.calls.length, 1);
  assert.equal(failArgs(t.calls).p_pause_reason, "connection_revoked");
});

test("a missing API key is a permanent not_configured pause and no request", async () => {
  const credentials: TrendsMonitorDeps["credentials"] = (monitor, requirements) => resolveMonitorCredentials({ db: setup().db, env: {} }, monitor, requirements);
  const t = setup({ credentials });
  await rejects(t.run, "trends_auth", false);
  assert.deepEqual([failArgs(t.calls).p_code, failArgs(t.calls).p_pause_reason], ["auth", "not_configured"]);
  assert.equal(t.provider.calls.length, 0);
});

test("provider failures map to fail_run: rate limit backs off, auth pauses, 5xx retries; the job is a recorded failure", async () => {
  const cases: Array<[string, FakeHandler, Record<string, unknown>]> = [
    ["rate limit", () => jsonWith(youtubeErrorBody(403, "quotaExceeded"), 403), { p_code: "rate_limited", p_retryable: true }],
    ["retry-after header", () => jsonWith({}, 429, { "Retry-After": "300" }), { p_code: "rate_limited", p_retryable: true, p_retry_after_seconds: 300 }],
    ["rejected key", () => jsonWith(youtubeErrorBody(401, "keyInvalid"), 401), { p_code: "auth", p_retryable: false, p_pause_reason: "credential_invalid" }],
    ["server error", () => jsonWith({}, 503), { p_code: "transient", p_retryable: true, p_pause_reason: null }],
    ["gone target", () => jsonWith(youtubeErrorBody(404, "notFound"), 404), { p_code: "not_found", p_retryable: false }],
  ];
  for (const [label, handler, want] of cases) {
    const t = setup({ fetch: handler });
    await rejects(t.run, `trends_${String(want.p_code)}`, false);
    const args = failArgs(t.calls);
    for (const [key, value] of Object.entries(want)) assert.equal(args[key], value, `${label}: ${key}`);
    assert.ok(Number(args.p_calls) >= 1, `${label}: the call that failed is counted`);
    assert.ok(!t.names().includes("studio_trends_commit_page"), label);
  }
});

test("lease loss during the read: no commit and no failure report", async () => {
  const controller = new AbortController();
  const t = setup({ controller, fetch: router([{ match: () => true, respond: () => { controller.abort(); return jsonResponse(ytPlaylist([])); } }]) });
  await rejects(t.run, "worker_lease_lost", true);
  assert.deepEqual(t.names(), ["studio_trends_begin_run", "studio_trends_before_request"]);
});

test("lease loss before begin: nothing is called", async () => {
  const controller = new AbortController(); controller.abort();
  const t = setup({ controller });
  await rejects(t.run, "worker_lease_lost");
  assert.equal(t.calls.length, 0);
});

test("lease lost in SQL (40001) at begin and at commit: the job stops quietly for the runner", async () => {
  const atBegin = setup({ begin: () => { throw sqlError("40001"); } });
  await rejects(atBegin.run, "worker_lease_lost");
  assert.deepEqual(atBegin.names(), ["studio_trends_begin_run"]);
  const atCommit = setup({ commit: () => { throw sqlError("40001"); } });
  await rejects(atCommit.run, "worker_lease_lost");
  assert.ok(!atCommit.names().includes("studio_trends_fail_run"));
});

test("authority lost in SQL at begin (42501, TR001) closes the run without a read", async () => {
  for (const [code, want] of [["42501", "authority_lost"], ["TR001", "consent_changed"]] as const) {
    const t = setup({ begin: () => { throw sqlError(code); } });
    await rejects(t.run, `trends_${want}`, false);
    assert.deepEqual([failArgs(t.calls).p_code, failArgs(t.calls).p_pause_reason], [want, null]);
    assert.equal(t.provider.calls.length, 0);
  }
});

test("a grant that no longer holds at commit time stops the write: nothing is stored", async () => {
  const real = fixtureAuthority();
  const authority: TrendsAuthority = { ...real, recheck: async () => ({ allowed: false, reason: "connection_revoked", detail: "revoked" }) };
  const t = setup({ authority });
  await rejects(t.run, "trends_permission");
  assert.deepEqual([failArgs(t.calls).p_code, failArgs(t.calls).p_pause_reason], ["permission", "connection_revoked"]);
  assert.ok(!t.names().includes("studio_trends_commit_page"));
  assert.equal(failArgs(t.calls).p_calls, 3, "the calls already made are still counted");
});

test("an unavailable recheck is unconfirmed: a retryable failure and no commit", async () => {
  const real = fixtureAuthority();
  const t = setup({ authority: { ...real, recheck: async () => { throw new Error("down"); } } });
  await rejects(t.run, "trends_transient");
  assert.deepEqual([failArgs(t.calls).p_code, failArgs(t.calls).p_retryable, failArgs(t.calls).p_pause_reason], ["transient", true, null]);
  assert.ok(!t.names().includes("studio_trends_commit_page"));
});

test("commit errors: budget, consent and authority are recorded; an unknown outcome retries the job without a failure record", async () => {
  for (const [code, want] of [["TR002", "budget_exhausted"], ["TR001", "consent_changed"], ["42501", "authority_lost"], ["22023", "invalid"]] as const) {
    const t = setup({ commit: () => { throw sqlError(code); } });
    await rejects(t.run, `trends_${want}`, false);
    assert.equal(failArgs(t.calls).p_code, want);
    assert.equal(failArgs(t.calls).p_calls, 3);
  }
  const unknown = setup({ commit: () => { throw new Error("connection reset"); } });
  const error = await rejects(unknown.run, "trends_commit_unconfirmed", true);
  assert.equal(error.retryAfterSeconds, 60);
  assert.ok(!unknown.names().includes("studio_trends_fail_run"), "the run stays open: the retry finds the commit or makes it");
});

test("a failure that cannot be recorded keeps the run open and the job retryable", async () => {
  const t = setup({ fetch: () => jsonWith({}, 503), fail: () => { throw new Error("db down"); } });
  const error = await rejects(t.run, "trends_failure_unrecorded", true);
  assert.equal(error.retryAfterSeconds, 60);
});

test("fail_run says the run had committed: that is success", async () => {
  const t = setup({ fetch: () => jsonWith({}, 503), fail: () => ({ outcome: "already_committed" }) });
  assert.equal((await t.run()).outcome, "already_committed");
});

test("a bug in an adapter is an invalid failure, not a retry loop", async () => {
  const { db, calls } = fakeDb({ studio_trends_begin_run: () => ready(rivalSpec), studio_trends_fail_run: () => ({ outcome: "failed" }) });
  const handler = createTrendsMonitorHandler({
    db, authority: fixtureAuthority(), fetcher: async () => jsonResponse({}), credentials: async () => ({ apiKey: YT_API_KEY }), now: () => FIXTURE_NOW,
    adapters: { youtube: async () => { throw new TypeError("bug"); }, instagram: async () => { throw new Error(); }, facebook: async () => { throw new Error(); }, tiktok: async () => { throw new Error(); } },
  });
  await rejects(() => handler(job(), { signal: new AbortController().signal, workerId: "w" }), "trends_invalid", false);
  assert.deepEqual([failArgs(calls).p_code, failArgs(calls).p_retryable, failArgs(calls).p_pause_reason], ["invalid", false, null]);
});

test("Meta: the token reaches only a header; the caller account comes from the credential step", async () => {
  const spec: MonitorSpec = { platform: "instagram", scope: "rival_public", externalAccountId: "rival_demo.studio" };
  const t = setup({
    spec, credentials: async () => ({ token: TOKEN, callerAccountId: IG_OWN_ID }),
    fetch: router([{ match: () => true, respond: () => jsonResponse({ business_discovery: { username: "rival_demo.studio", media: { data: [], paging: { cursors: {} } } }, id: IG_OWN_ID }) }]),
  });
  assert.equal((await t.run()).outcome, "committed");
  assert.ok(t.provider.calls.length >= 1);
  assert.ok(t.provider.calls.every(c => !c.url.includes(TOKEN) && Object.values(c.headers).some(v => v.includes(TOKEN))));
  assert.ok(t.provider.calls[0].url.includes(IG_OWN_ID), "Business Discovery is called as the connected professional account");
});

test("Instagram own monitor: the consent's operations decide whether insights are requested", async () => {
  const spec: MonitorSpec = { platform: "instagram", scope: "own_account", externalAccountId: IG_OWN_ID };
  const media = router([{ match: route(/\/media$/), respond: () => jsonResponse(igOwnPage([{ id: "17900000000000001", ageMs: 2 * HOUR }])) }]);
  const without = setup({ spec, credentials: async () => ({ token: TOKEN }), fetch: media });
  await without.run();
  assert.ok(without.provider.calls.every(c => !/insights/.test(c.parsed.pathname)), "no insights without consent");
});

test("WebSub notifications are merged into a YouTube read, and a failure to read them does not stop the run", async () => {
  const seen: string[] = [];
  const routes = [{ match: PLAYLIST, respond: () => jsonResponse(ytPlaylist(["vid00000001"])) },
    { match: route(/\/youtube\/v3\/videos$/), respond: (call: { parsed: URL }) => { seen.push(call.parsed.searchParams.get("id") ?? ""); return jsonResponse({ kind: "youtube#videoListResponse", items: [] }); } }];
  const t = setup({ fetch: router(routes), pendingVideoIds: async () => ["NOTIFIED001"] });
  await t.run();
  assert.ok(seen.some(ids => ids.includes("NOTIFIED001")), "the notified id is read in this run");
  const broken = setup({ pendingVideoIds: async () => { throw new Error("db"); } });
  assert.equal((await broken.run()).outcome, "committed");
});

// ---- Static rules ---------------------------------------------------------------------------------------------------------

function monitoringSources(): Array<{ file: string; code: string }> {
  const root = path.join(__dirname);
  const files = [
    ...readdirSync(root).filter(f => f.endsWith(".ts")).map(f => path.join(root, f)),
    ...readdirSync(path.join(root, "adapters")).filter(f => f.endsWith(".ts")).map(f => path.join(root, "adapters", f)),
    path.join(__dirname, "..", "..", "..", "..", "app", "api", "webhooks", "youtube-trends", "route.ts"),
  ].filter(f => !f.endsWith(".test.ts") && !f.endsWith("test-support.ts"));
  return files.map(file => ({ file: path.relative(root, file), code: readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1") }));
}

test("the monitoring code calls no legacy save, discovery completion, import, transcription, summary, Knowledge or model provider", () => {
  const forbidden = /studio_save_youtube_bookmark|studio_finish_youtube_discovery|enqueueDiscoveredVideos|studio_attach_youtube_knowledge_intake|importStudioLibrary|studio_save_record|studio_trends_import_link|studio_enqueue_job|transcri|(?:^|[^a-z])summar|knowledge|openai|anthropic|gemini|generateText|chat\.completions/i;
  for (const { file, code } of monitoringSources()) assert.ok(!forbidden.test(code), `${file} mentions a forbidden operation: ${forbidden.exec(code)?.[0]}`);
});

test("the monitoring code only reads tables; every write goes through a monitoring SQL command", () => {
  for (const { file, code } of monitoringSources()) {
    assert.ok(!/\b(insert\s+into|delete\s+from|update\s+studio\.|truncate)\b/i.test(code), `${file} writes a table directly`);
    for (const match of code.matchAll(/["'`](studio_[a-z_]+)["'`]\s*,\s*\{/g)) {
      assert.ok(/^studio_trends_|^platform_trends_/.test(match[1]), `${file} calls ${match[1]}`);
    }
  }
});

test("no fixture mode: runtime code reads no switch that grants a capability", () => {
  for (const { file, code } of monitoringSources()) {
    assert.ok(!/fixture|STUDIO_TRENDS_(TEST|FIXTURE|BYPASS|VERIFIED|FORCE)/i.test(code), `${file} names a fixture or bypass switch`);
  }
});
