import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { CAPABILITY_REGISTER } from "../../capability-register";
import type { CapabilityGrant, TrendsOperation, TrendsPlatform, TrendsScope } from "../../contract";
import { PLATFORM_ACCOUNT_TYPES, TRENDS_PLATFORMS, TRENDS_SCOPES } from "../../contract";
import { MonitorAdapterError, MonitorRunError } from "../errors";
import {
  CONNECTION_IDS, FB_PAGE, FB_RIVAL, IG_OWN_ID, IG_RIVAL, TOKEN, TT_OPEN_ID, YT_API_KEY, YT_CHANNEL, fixtureAuthority, igOwnPage, issueGrant, jsonResponse, makeMonitor, makeRequest,
  recordingFetcher, router, type MonitorSpec,
} from "../test-support";
import { MONITOR_ADAPTERS, adapterFor, grantFieldsFor, grantRequirements } from "./index";

const READ_AND_MONITOR: TrendsOperation[] = [
  "post.read_public_metadata", "post.read_public_metrics", "account.read_own_media", "account.read_own_insights", "account.discover_public", "monitor.schedule",
];

test("with the PRODUCTION register every monitoring capability is denied, so nothing runs unapproved", async () => {
  const authority = fixtureAuthority({ register: CAPABILITY_REGISTER });
  let checked = 0;
  for (const platform of TRENDS_PLATFORMS) {
    for (const accountType of PLATFORM_ACCOUNT_TYPES[platform]) {
      for (const scope of TRENDS_SCOPES) {
        for (const operation of READ_AND_MONITOR) {
          for (const stage of ["dispatch", "pre_external"] as const) {
            const decision = await authority.authorize({
              app: "estio", userId: "user_owner", locationId: "loc_estio_a", platform, accountType, operation, scope, route: "api_hosted", provenance: "scheduled_monitor",
              connectionId: CONNECTION_IDS[platform], fields: [], stage,
            });
            assert.equal(decision.allowed, false, `${platform} ${accountType} ${scope} ${operation} ${stage}`);
            checked += 1;
          }
        }
      }
    }
  }
  assert.equal(checked, 144);
  // The register itself: nothing that calls a provider is verified.
  assert.equal(CAPABILITY_REGISTER.filter(e => e.operation !== "link.manual_submit" && e.status === "verified").length, 0);
});

test("with the production register no grant exists, so no adapter can be driven and no request is made", async () => {
  const fake = recordingFetcher(router([]));
  const decision = await fixtureAuthority({ register: CAPABILITY_REGISTER }).authorize({
    app: "estio", userId: "user_owner", locationId: "loc_estio_a", platform: "instagram", accountType: "instagram_professional", operation: "account.read_own_media", scope: "own_account",
    route: "api_hosted", provenance: "scheduled_monitor", connectionId: CONNECTION_IDS.instagram, fields: [], stage: "pre_external",
  });
  assert.deepEqual([decision.allowed, decision.allowed ? "" : decision.reason], [false, "capability_unverified"]);
  assert.equal(fake.calls.length, 0);
});

test("monitoring needs an admin, an opted-in Location and a connection shared with it", async () => {
  const deny = async (world: Parameters<typeof fixtureAuthority>[0]) => (await fixtureAuthority(world).authorize({
    app: "estio", userId: "user_owner", locationId: "loc_estio_a", platform: "instagram", accountType: "instagram_professional", operation: "account.read_own_media", scope: "own_account",
    route: "api_hosted", provenance: "scheduled_monitor", connectionId: CONNECTION_IDS.instagram, fields: [], stage: "pre_external",
  }));
  const member = await deny({ role: "MEMBER" });
  assert.equal(member.allowed ? "" : member.reason, "role_required");
  const off = await deny({ optIn: false });
  assert.equal(off.allowed ? "" : off.reason, "feature_disabled");
  const stranger = await deny({ role: null });
  assert.equal(stranger.allowed ? "" : stranger.reason, "not_member");
});

interface Case { name: string; spec: MonitorSpec; grant: () => Promise<CapabilityGrant>; deps: object }
const AUTH = () => fixtureAuthority();
const CASES: Case[] = [
  { name: "instagram own", spec: { platform: "instagram", scope: "own_account", externalAccountId: IG_OWN_ID }, deps: { token: TOKEN },
    grant: () => issueGrant(AUTH(), { platform: "instagram", operation: "account.read_own_media", scope: "own_account" }) },
  { name: "instagram rival", spec: { platform: "instagram", scope: "rival_public", externalAccountId: IG_RIVAL }, deps: { token: TOKEN, callerAccountId: IG_OWN_ID },
    grant: () => issueGrant(AUTH(), { platform: "instagram", operation: "account.discover_public", scope: "rival_public" }) },
  { name: "facebook own", spec: { platform: "facebook", scope: "own_account", externalAccountId: FB_PAGE }, deps: { token: TOKEN },
    grant: () => issueGrant(AUTH(), { platform: "facebook", operation: "account.read_own_media", scope: "own_account" }) },
  { name: "facebook rival", spec: { platform: "facebook", scope: "rival_public", externalAccountId: FB_RIVAL }, deps: { token: TOKEN },
    grant: () => issueGrant(AUTH(), { platform: "facebook", operation: "account.discover_public", scope: "rival_public" }) },
  { name: "tiktok own", spec: { platform: "tiktok", scope: "own_account", externalAccountId: TT_OPEN_ID }, deps: { token: TOKEN },
    grant: () => issueGrant(AUTH(), { platform: "tiktok", operation: "account.read_own_media", scope: "own_account" }) },
  { name: "youtube own", spec: { platform: "youtube", scope: "own_account", externalAccountId: YT_CHANNEL }, deps: { token: TOKEN },
    grant: () => issueGrant(AUTH(), { platform: "youtube", operation: "account.read_own_media", scope: "own_account" }) },
  { name: "youtube rival", spec: { platform: "youtube", scope: "rival_public", externalAccountId: YT_CHANNEL }, deps: { apiKey: YT_API_KEY },
    grant: () => issueGrant(AUTH(), { platform: "youtube", operation: "post.read_public_metrics", scope: "rival_public", connectionId: null }) },
];

test("a forged, unfrozen, serialized, wrong-stage or missing grant is refused before any request, by every adapter", async () => {
  for (const c of CASES) {
    const good = await c.grant();
    const stageGrants = await Promise.all((["dispatch", "commit"] as const).map(stage => issueGrantAtStage(c, stage)));
    const bad: Array<[string, unknown]> = [
      ["unfrozen copy", { ...good }],
      ["frozen forgery", Object.freeze({ ...good, allowedFields: Object.freeze([...good.allowedFields]) })],
      ["JSON copy", JSON.parse(JSON.stringify(good))],
      ["null", null],
      ["dispatch stage", stageGrants[0]],
      ["commit stage", stageGrants[1]],
      ["manual route", Object.freeze({ ...good, route: "manual", allowedFields: good.allowedFields })],
    ];
    for (const [label, grant] of bad) {
      const fake = recordingFetcher(router([{ match: () => true, respond: () => jsonResponse(igOwnPage([])) }]));
      const monitor = makeMonitor(c.spec);
      const error = await MONITOR_ADAPTERS[c.spec.platform](grant as CapabilityGrant, makeRequest(monitor), { fetcher: fake.fetcher, ...c.deps }).then(() => null, (e: unknown) => e);
      assert.ok(error instanceof Error, `${c.name} ${label}: must be refused`);
      assert.ok(error instanceof MonitorAdapterError || error instanceof MonitorRunError || (error as { name?: string }).name === "TrendsConnectorError", `${c.name} ${label}: ${(error as Error).name}`);
      assert.equal(fake.calls.length, 0, `${c.name} ${label}: no request`);
    }
  }
});

async function issueGrantAtStage(c: Case, stage: "dispatch" | "commit"): Promise<CapabilityGrant> {
  const operation = c.spec.scope === "own_account" ? "account.read_own_media" : c.spec.platform === "youtube" ? "post.read_public_metrics" : "account.discover_public";
  return issueGrant(AUTH(), { platform: c.spec.platform, operation, scope: c.spec.scope, stage, ...(c.spec.platform === "youtube" && c.spec.scope === "rival_public" ? { connectionId: null } : {}) });
}

test("a grant for another operation, scope, platform, provenance or connection version is refused by the adapter", async () => {
  const authority = fixtureAuthority();
  const igOwn = await issueGrant(authority, { platform: "instagram", operation: "account.read_own_media", scope: "own_account" });
  const igRival = await issueGrant(authority, { platform: "instagram", operation: "account.discover_public", scope: "rival_public" });
  const ytOwn = await issueGrant(authority, { platform: "youtube", operation: "account.read_own_media", scope: "own_account" });
  const attempts: Array<[string, CapabilityGrant, MonitorSpec, object]> = [
    ["own grant on a rival monitor", igOwn, { platform: "instagram", scope: "rival_public", externalAccountId: IG_RIVAL }, { token: TOKEN, callerAccountId: IG_OWN_ID }],
    ["rival grant on an own monitor", igRival, { platform: "instagram", scope: "own_account", externalAccountId: IG_OWN_ID }, { token: TOKEN }],
    ["another platform's grant", ytOwn, { platform: "instagram", scope: "own_account", externalAccountId: IG_OWN_ID }, { token: TOKEN }],
  ];
  for (const [name, grant, spec, deps] of attempts) {
    const fake = recordingFetcher(router([]));
    await assert.rejects(MONITOR_ADAPTERS[spec.platform](grant, makeRequest(makeMonitor(spec)), { fetcher: fake.fetcher, ...deps }), MonitorAdapterError, name);
    assert.equal(fake.calls.length, 0, name);
  }
  // A grant issued for another connection version.
  const fake = recordingFetcher(router([]));
  const monitor = { ...makeMonitor({ platform: "instagram", scope: "own_account", externalAccountId: IG_OWN_ID }), connectionVersion: "99999999-9999-4999-8999-999999999999" };
  await assert.rejects(MONITOR_ADAPTERS.instagram(igOwn, makeRequest(monitor), { fetcher: fake.fetcher, token: TOKEN }), MonitorAdapterError);
  assert.equal(fake.calls.length, 0);
  // A grant issued for on-demand use, not for scheduled monitoring: the policy gives it another provenance.
  const onDemand = await authority.authorize({
    app: "estio", userId: "user_owner", locationId: "loc_estio_a", platform: "instagram", accountType: "instagram_professional", operation: "account.read_own_media", scope: "own_account",
    route: "api_hosted", provenance: "on_demand_api", connectionId: CONNECTION_IDS.instagram, fields: [], stage: "pre_external",
  });
  assert.ok(onDemand.allowed);
  await assert.rejects(MONITOR_ADAPTERS.instagram(onDemand.grant, makeRequest(makeMonitor({ platform: "instagram", scope: "own_account", externalAccountId: IG_OWN_ID })), { fetcher: fake.fetcher, token: TOKEN }), MonitorAdapterError);
  assert.equal(fake.calls.length, 0);
});

test("a request that does not match its monitor is refused before any request", async () => {
  const grant = await issueGrant(fixtureAuthority(), { platform: "instagram", operation: "account.read_own_media", scope: "own_account" });
  const monitor = makeMonitor({ platform: "instagram", scope: "own_account", externalAccountId: IG_OWN_ID });
  const fake = recordingFetcher(router([]));
  const bad = [
    makeRequest(monitor, { mode: "observe" }),
    makeRequest(monitor, { now: new Date("nope") }),
    makeRequest(monitor, { dueExternalIds: ["a", "a"] }),
    makeRequest(monitor, { dueExternalIds: [""] }),
    makeRequest(makeMonitor({ platform: "tiktok", scope: "own_account", externalAccountId: TT_OPEN_ID })),
  ];
  for (const request of bad) await assert.rejects(MONITOR_ADAPTERS.instagram(grant, request, { fetcher: fake.fetcher, token: TOKEN }), MonitorAdapterError);
  await assert.rejects(MONITOR_ADAPTERS.instagram(grant, makeRequest(monitor), { token: TOKEN } as never), MonitorAdapterError);
  assert.equal(fake.calls.length, 0);
});

test("grant requirements per monitor, and the monitors no adapter may serve", () => {
  const req = (platform: TrendsPlatform, scope: TrendsScope, accountType: Parameters<typeof grantRequirements>[0]["accountType"], externalAccountId = "x") => grantRequirements({ platform, scope, accountType, externalAccountId });
  assert.deepEqual(req("instagram", "own_account", "instagram_professional", IG_OWN_ID).grants.map(g => [g.slot, g.operation, g.need]), [["grant", "account.read_own_media", "required"], ["insightsGrant", "account.read_own_insights", "optional"]]);
  assert.equal(req("instagram", "own_account", "instagram_professional", IG_OWN_ID).needsCallerAccountId, false);
  assert.equal(req("instagram", "own_account", "instagram_professional", "a_username").needsCallerAccountId, true);
  assert.deepEqual(req("instagram", "rival_public", "instagram_professional", IG_RIVAL).grants.map(g => g.operation), ["account.discover_public"]);
  assert.equal(req("instagram", "rival_public", "instagram_professional", IG_RIVAL).needsCallerAccountId, true);
  assert.deepEqual(req("youtube", "rival_public", "youtube_channel").grants.map(g => [g.slot, g.operation]), [["grant", "post.read_public_metrics"], ["metadataGrant", "post.read_public_metadata"]]);
  assert.equal(req("youtube", "rival_public", "youtube_channel").credential, "apiKey");
  assert.equal(req("youtube", "own_account", "youtube_channel").credential, "token");
  assert.deepEqual(req("tiktok", "own_account", "tiktok_user").grants.map(g => g.operation), ["account.read_own_media"]);
  assert.deepEqual(req("facebook", "rival_public", "facebook_page").grants.map(g => g.operation), ["account.discover_public"]);
  for (const bad of [
    () => req("tiktok", "rival_public", "tiktok_user"), () => req("facebook", "own_account", "facebook_profile"), () => req("instagram", "own_account", "instagram_personal"),
    () => req("youtube", "own_account", "tiktok_user"), () => grantRequirements({ platform: "myspace" as never, scope: "own_account", accountType: "tiktok_user", externalAccountId: "x" }),
  ]) assert.throws(bad, MonitorAdapterError);
});

test("monitor fields map to a grant's fields; fields that do not apply mean no grant, never 'all fields'", () => {
  assert.deepEqual(grantFieldsFor([], ["a", "b"]), [], "no restriction listed: the policy treats [] as every allowed field");
  assert.deepEqual(grantFieldsFor(["a", "z"], ["a", "b"]), ["a"]);
  assert.equal(grantFieldsFor(["z"], ["a", "b"]), null);
  assert.deepEqual(grantFieldsFor(["a", "a"], ["a"]), ["a"]);
});

test("the registry holds one adapter per platform", () => {
  for (const platform of TRENDS_PLATFORMS) assert.equal(adapterFor(platform), MONITOR_ADAPTERS[platform]);
  assert.throws(() => adapterFor("myspace"), MonitorAdapterError);
  assert.throws(() => adapterFor("constructor"), MonitorAdapterError);
  assert.ok(Object.isFrozen(MONITOR_ADAPTERS));
});

test("the monitoring code has no grant override or fixture mode", () => {
  const dir = join(__dirname, "..");
  const files = [...readdirSync(dir), ...readdirSync(join(dir, "adapters")).map(f => join("adapters", f))].filter(f => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith("test-support.ts"));
  assert.ok(files.length >= 10);
  const runtimeFiles = new Set(["credentials.ts", "dispatch.ts", "websub.ts", "worker.ts"]);
  for (const file of files) {
    const text = readFileSync(join(dir, file), "utf8");
    assert.ok(runtimeFiles.has(file) || !/process\.env|import\.meta\.env/.test(text), `${file} reads the environment`);
    assert.ok(!/fixture[\s_-]?mode/i.test(text) && !/FIXTURE_|STUDIO_TRENDS_(?:TEST|FORCE|BYPASS)/.test(text), `${file} has a fixture switch`);
  }
});
