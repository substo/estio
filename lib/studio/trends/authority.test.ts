import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import type { StudioDb } from "../db";
import { prismaActorSource, type TrendsActorPrisma, type TrendsActorSource } from "./actor";
import { createTrendsAuthority, type TrendsOperationInput } from "./authority";
import { isIssuedGrant } from "./capability-policy";
import { CAPABILITY_REGISTER } from "./capability-register";
import { youtubeProfileConnectionSource, type TrendsConnectionSource } from "./connection-sources";
import type { CapabilityGrant, TrendsApp, TrendsDecision, TrendsDenyReason, TrendsRole } from "./contract";
import { envOptInSource, type TrendsOptInSource } from "./opt-in";
import { LOC_ESTIO_A, LOC_ESTIO_B, LOC_SUBSTO_A, NOW, TEST_REGISTER } from "./fixtures/policy-fixtures";

const SCOPE = "https://www.googleapis.com/auth/youtube.readonly";

/** Fake world: Location apps, memberships and opt-in are mutable so tests can revoke. */
function world() {
  const locationApps: Record<string, TrendsApp> = { [LOC_ESTIO_A]: "estio", [LOC_ESTIO_B]: "estio", [LOC_SUBSTO_A]: "substo" };
  const roles = new Map<string, TrendsRole>(); // key: `${app}|${loc}|${user}`
  const optedIn = new Set<string>([LOC_ESTIO_A, LOC_ESTIO_B, LOC_SUBSTO_A]);
  const state = { throwActor: false, throwConnection: false, ytVersion: "ver-1", ytClient: "client-1", ytRow: true, ytScopes: [SCOPE], shared: [] as string[] };
  const key = (app: TrendsApp, loc: string, user: string) => `${app}|${loc}|${user}`;
  const actors: TrendsActorSource = {
    async load({ app, locationId, userId }) {
      if (state.throwActor) throw new Error("secret database detail postgres://user:pw@host");
      const locationApp = locationApps[locationId] ?? null;
      const role = locationApp === app ? roles.get(key(app, locationId, userId)) ?? null : null;
      return { locationApp, role };
    },
  };
  const optIn: TrendsOptInSource = { async read(_app, loc) { return { enabled: optedIn.has(loc) }; } };
  const db: StudioDb = {
    async call<T>(fn: string) { if (fn === "studio_trends_connection_shared_locations") return state.shared as T; throw new Error("no"); }, async one() { throw new Error("no"); },
    async rows<T>(_q: Prisma.Sql) {
      if (state.throwConnection) throw new Error("connection pool exhausted at 10.0.0.1");
      return (state.ytRow ? [{ version: state.ytVersion, client_id: state.ytClient, granted_scopes: state.ytScopes, connected_at: "2026-12-01T00:00:00Z" }] : []) as T[];
    },
  };
  const connections: TrendsConnectionSource = youtubeProfileConnectionSource(db, () => "client-1");
  return { state, roles, optedIn, key, actors, optIn, connections };
}

type World = ReturnType<typeof world>;
const authorityFor = (w: World, register = TEST_REGISTER) =>
  createTrendsAuthority({ actors: w.actors, connections: w.connections, optIn: w.optIn, register, now: () => NOW });

const member = (w: World, app: TrendsApp, loc: string, user: string, role: TrendsRole = "MEMBER") => w.roles.set(w.key(app, loc, user), role);

const link = (loc = LOC_ESTIO_A, user = "user_m", app: TrendsApp = "estio") => ({ app, userId: user, locationId: loc });
const POST = "https://www.instagram.com/reel/Cabc123xyz/";

const ytOwn = (over: Partial<TrendsOperationInput> = {}): TrendsOperationInput => ({
  app: "estio", userId: "user_o", locationId: LOC_ESTIO_A, platform: "youtube", accountType: "youtube_channel",
  operation: "account.read_own_media", scope: "own_account", route: "api_hosted", provenance: "on_demand_api",
  connectionId: "google_youtube:estio:user_o", fields: [], stage: "dispatch", ...over,
});

function allowed(d: TrendsDecision): CapabilityGrant {
  assert.ok(d.allowed, d.allowed ? "" : `${d.reason}: ${d.detail}`);
  return d.grant;
}
function denied(d: TrendsDecision, reason: TrendsDenyReason) {
  assert.equal(d.allowed, false, "expected deny");
  if (!d.allowed) assert.equal(d.reason, reason, d.detail);
}

test("Trends is off by default: the env-free opt-in source denies even a manual link", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_m");
  const authority = createTrendsAuthority({ actors: w.actors, connections: w.connections, optIn: envOptInSource({}), now: () => NOW });
  assert.deepEqual(await authority.authorizeManualLink(link(), POST), { ok: false, reason: "feature_disabled" });
});

test("manual link is allowed for a member of an opted-in estio Location, with the real register", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_m");
  const res = await createTrendsAuthority({ actors: w.actors, connections: w.connections, optIn: w.optIn, now: () => NOW }).authorizeManualLink(link(), POST);
  assert.ok(res.ok);
  if (res.ok) {
    assert.equal(res.link.platform, "instagram");
    assert.equal(res.grant.operation, "link.manual_submit");
    assert.equal(res.grant.connectionId, null);
    assert.ok(isIssuedGrant(res.grant));
    assert.deepEqual(res.implies, { monitoring: false, media: false, score: false, processing: false });
  }
});

test("manual link is allowed for a substo member", async () => {
  const w = world(); member(w, "substo", LOC_SUBSTO_A, "user_s");
  assert.ok((await authorityFor(w).authorizeManualLink(link(LOC_SUBSTO_A, "user_s", "substo"), POST)).ok);
});

test("invalid links fail before any lookup", async () => {
  const w = world(); w.state.throwActor = true;
  assert.deepEqual(await authorityFor(w).authorizeManualLink(link(), "not a url"), { ok: false, reason: "invalid_url" });
  assert.deepEqual(await authorityFor(w).authorizeManualLink(link(), "https://example.com/x"), { ok: false, reason: "unsupported_platform" });
});

test("cross-tenant: a member of Location A asking for Location B is not_member", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_m");
  assert.deepEqual(await authorityFor(w).authorizeManualLink(link(LOC_ESTIO_B), POST), { ok: false, reason: "not_member" });
});

test("cross-app: a substo account asking for an estio Location is cross_app", async () => {
  const w = world(); member(w, "substo", LOC_ESTIO_A, "user_m"); // even a stray row does not help
  assert.deepEqual(await authorityFor(w).authorizeManualLink(link(LOC_ESTIO_A, "user_m", "substo"), POST), { ok: false, reason: "cross_app" });
});

test("a deleted profile or removed member is not_member (the actor source returns no role)", async () => {
  const w = world();
  assert.deepEqual(await authorityFor(w).authorizeManualLink(link(), POST), { ok: false, reason: "not_member" });
});

test("another user's connection id never loads: connection_missing", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o"); member(w, "estio", LOC_ESTIO_A, "user_x");
  const d = await authorityFor(w).authorize(ytOwn({ userId: "user_x", connectionId: "google_youtube:estio:user_o" }));
  denied(d, "connection_missing");
});

test("an unparsable connection id or a platform/app mismatch is connection_missing", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o");
  const a = authorityFor(w);
  denied(await a.authorize(ytOwn({ connectionId: "conn_ig_1" })), "connection_missing");
  denied(await a.authorize(ytOwn({ connectionId: "google_youtube:substo:user_o" })), "connection_missing");
});

test("youtube own connection: allowed with a verified test entry, scopes mapped", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o");
  const g = allowed(await authorityFor(w).authorize(ytOwn()));
  assert.equal(g.connectionId, "google_youtube:estio:user_o");
  assert.equal(g.connectionVersion, "ver-1");
});

test("youtube own connection without the scope is missing_permission", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o"); w.state.ytScopes = [];
  denied(await authorityFor(w).authorize(ytOwn()), "missing_permission");
});

test("youtube client mismatch gives needs_reconnect, which the policy denies", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o"); w.state.ytClient = "old-client";
  denied(await authorityFor(w).authorize(ytOwn()), "connection_needs_reconnect");
});

test("no stored youtube connection is connection_missing", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o"); w.state.ytRow = false;
  denied(await authorityFor(w).authorize(ytOwn()), "connection_missing");
});

test("instagram, facebook and tiktok connections do not exist: connection_missing", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o");
  const a = authorityFor(w);
  denied(await a.authorize({
    ...ytOwn(), platform: "instagram", accountType: "instagram_professional", operation: "account.discover_public", scope: "rival_public",
    connectionId: "conn_ig_1",
  }), "connection_missing");
  denied(await a.authorize({
    ...ytOwn(), platform: "facebook", accountType: "facebook_page", operation: "account.discover_public", scope: "rival_public",
    connectionId: "google_youtube:estio:user_o",
  }), "connection_missing");
  const tiktokRegister = TEST_REGISTER.map(e => e.id === "t.tiktok.own.expired" ? { ...e, reviewExpiresOn: "2027-06-18" } : e);
  denied(await authorityFor(w, tiktokRegister).authorize({
    ...ytOwn(), platform: "tiktok", accountType: "tiktok_user", operation: "account.read_own_media", scope: "own_account",
    connectionId: "google_youtube:estio:user_o",
  }), "connection_missing");
});

test("real register: youtube own read_own_media is capability_unverified even with a perfect connection", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o");
  denied(await authorityFor(w, CAPABILITY_REGISTER).authorize(ytOwn()), "capability_unverified");
});

test("revocation at commit: authorize passes, then the role is removed, recheck is not_member", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o");
  const a = authorityFor(w);
  const input = ytOwn();
  const g = allowed(await a.authorize(input));
  allowed(await a.recheck(g, input));
  w.roles.clear();
  denied(await a.recheck(g, input), "not_member");
});

test("connection version change (reconnect) is connection_version_changed at commit", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o");
  const a = authorityFor(w);
  const g = allowed(await a.authorize(ytOwn()));
  w.state.ytVersion = "ver-2";
  denied(await a.recheck(g, ytOwn()), "connection_version_changed");
});

test("opt-in turned off is feature_disabled at commit", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o");
  const a = authorityFor(w);
  const g = allowed(await a.authorize(ytOwn()));
  w.optedIn.delete(LOC_ESTIO_A);
  denied(await a.recheck(g, ytOwn()), "feature_disabled");
});

test("a loader error denies with a generic detail and no error text", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o");
  w.state.throwActor = true;
  const d = await authorityFor(w).authorize(ytOwn());
  assert.deepEqual(d, { allowed: false, reason: "invalid_request", detail: "Trends authority could not be checked." });
  w.state.throwActor = false; w.state.throwConnection = true;
  const d2 = await authorityFor(w).authorize(ytOwn());
  assert.deepEqual(d2, { allowed: false, reason: "invalid_request", detail: "Trends authority could not be checked." });
  assert.ok(!JSON.stringify(d2).includes("pool"));
});

test("a loader error at recheck also denies generically", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o");
  const a = authorityFor(w);
  const g = allowed(await a.authorize(ytOwn()));
  w.state.throwActor = true;
  assert.deepEqual(await a.recheck(g, ytOwn()), { allowed: false, reason: "invalid_request", detail: "Trends authority could not be checked." });
});

test("a non-issued grant is grant_mismatch", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_o");
  const a = authorityFor(w);
  const g = allowed(await a.authorize(ytOwn()));
  const forged = Object.freeze({ ...g }) as CapabilityGrant;
  denied(await a.recheck(forged, ytOwn()), "grant_mismatch");
  denied(await a.recheck(null as never, ytOwn()), "grant_mismatch");
});

test("monitor.schedule by a MEMBER is role_required", async () => {
  const w = world(); member(w, "estio", LOC_ESTIO_A, "user_m");
  const d = await authorityFor(w).authorize({
    app: "estio", userId: "user_m", locationId: LOC_ESTIO_A, platform: "youtube", accountType: "youtube_channel",
    operation: "monitor.schedule", scope: "rival_public", route: "api_hosted", provenance: "scheduled_monitor",
    connectionId: null, fields: [], stage: "dispatch",
  });
  denied(d, "role_required");
});

test("bad input shape is invalid_request without lookups", async () => {
  const w = world(); w.state.throwActor = true;
  const a = authorityFor(w);
  denied(await a.authorize({ ...ytOwn(), userId: "" }), "invalid_request");
  denied(await a.authorize(null as never), "invalid_request");
  denied(await a.authorize({ ...ytOwn(), app: "other" as never }), "invalid_request");
});

// ---- prisma actor source -------------------------------------------------------------------------

function fakePrisma(opts: { locationRealm?: string | null; userRealm?: string | null; role?: string | null }) {
  const calls: unknown[] = [];
  const prisma: TrendsActorPrisma = {
    location: { async findUnique(args) { calls.push(args); return opts.locationRealm == null ? null : { authRealm: opts.locationRealm }; } },
    user: {
      async findUnique(args) {
        calls.push(args);
        if (opts.userRealm == null) return null;
        return { authRealm: opts.userRealm, locationRoles: opts.role == null ? [] : [{ role: opts.role }] };
      },
    },
  };
  return { prisma, calls };
}
const studioFake = (deleted = false): StudioDb => ({
  async call() { throw new Error("no"); }, async rows() { throw new Error("no"); },
  async one<T>() { return (deleted ? { clerk_user_id: "u" } : null) as T | null; },
});
const q = (app: TrendsApp = "estio") => ({ app, locationId: "loc", userId: "u" });

test("prisma actor source: ADMIN and other roles map to ADMIN / MEMBER", async () => {
  assert.deepEqual(await prismaActorSource(fakePrisma({ locationRealm: "estio", userRealm: "estio", role: "ADMIN" }).prisma, studioFake()).load(q()), { locationApp: "estio", role: "ADMIN" });
  assert.deepEqual(await prismaActorSource(fakePrisma({ locationRealm: "estio", userRealm: "estio", role: "MEMBER" }).prisma, studioFake()).load(q()), { locationApp: "estio", role: "MEMBER" });
  assert.deepEqual(await prismaActorSource(fakePrisma({ locationRealm: "estio", userRealm: "estio", role: "SOMETHING" }).prisma, studioFake()).load(q()), { locationApp: "estio", role: "MEMBER" });
});

test("prisma actor source: realm mismatch, missing rows and deleted profile give no role", async () => {
  const load = (o: Parameters<typeof fakePrisma>[0], deleted = false, app: TrendsApp = "estio") => prismaActorSource(fakePrisma(o).prisma, studioFake(deleted)).load(q(app));
  assert.deepEqual(await load({ locationRealm: "substo", userRealm: "estio", role: "ADMIN" }), { locationApp: "substo", role: null });
  assert.deepEqual(await load({ locationRealm: "estio", userRealm: "substo", role: "ADMIN" }), { locationApp: "estio", role: null });
  assert.deepEqual(await load({ locationRealm: null }), { locationApp: null, role: null });
  assert.deepEqual(await load({ locationRealm: "weird", userRealm: "estio", role: "ADMIN" }), { locationApp: null, role: null });
  assert.deepEqual(await load({ locationRealm: "estio", userRealm: null }), { locationApp: "estio", role: null });
  assert.deepEqual(await load({ locationRealm: "estio", userRealm: "estio", role: null }), { locationApp: "estio", role: null });
  assert.deepEqual(await load({ locationRealm: "estio", userRealm: "estio", role: "ADMIN" }, true), { locationApp: "estio", role: null });
});

test("prisma actor source: the user lookup uses the per-app Clerk id key", async () => {
  const { prisma, calls } = fakePrisma({ locationRealm: "substo", userRealm: "substo", role: "MEMBER" });
  await prismaActorSource(prisma, studioFake()).load(q("substo"));
  assert.deepEqual((calls[1] as { where: unknown }).where, { authRealm_clerkId: { authRealm: "substo", clerkId: "u" } });
});
