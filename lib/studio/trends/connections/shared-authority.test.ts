/**
 * The phase 3 connection rules through the real authority, the real provider connection source and a fake database that applies the
 * same share rules as the SQL (active share, same connection version, owner still a same-realm member, deleted profile excluded).
 * The SQL itself is proven by studio/tests/trends-connections-assertions.sql and connections.db.test.ts.
 */
import assert from "node:assert/strict";
import test from "node:test";
import type { Prisma } from "@prisma/client";
import type { StudioDb } from "../../db";
import type { TrendsActorSource } from "../actor";
import { createTrendsAuthority, type TrendsOperationInput } from "../authority";
import { trendsConnectionId, youtubeConnectionId, defaultConnectionSource, trendsProviderConnectionSource } from "../connection-sources";
import type { CapabilityGrant, TrendsApp, TrendsDecision, TrendsDenyReason, TrendsRole } from "../contract";
import { LOC_ESTIO_A, LOC_ESTIO_B, LOC_SUBSTO_A, NOW, TEST_REGISTER } from "../fixtures/policy-fixtures";

const IG_SCOPES = ["instagram_basic", "pages_show_list", "pages_read_engagement"];
const CLIENT = "meta-app-1";
type Row = { version: string; client_id: string; granted_scopes: string[]; account_types: string[]; status: string; expires_at: string | null; refresh_expires_at: string | null };
interface Share { location: string; connectionId: string; version: string; active: boolean }

function world() {
  const roles = new Map<string, TrendsRole>(); // app|location|user
  const key = (app: string, loc: string, user: string) => `${app}|${loc}|${user}`;
  const rows = new Map<string, Row>(); // app|user|provider
  const shares: Share[] = [];
  const deletedProfiles = new Set<string>();
  const state = { config: { clientId: CLIENT, productAccess: ["page_public_content_access"] } as { clientId: string; productAccess: string[] } | null };
  const locationApps: Record<string, TrendsApp> = { [LOC_ESTIO_A]: "estio", [LOC_ESTIO_B]: "estio", [LOC_SUBSTO_A]: "substo" };
  const actors: TrendsActorSource = { async load({ app, locationId, userId }) {
    const locationApp = locationApps[locationId] ?? null;
    return { locationApp, role: locationApp === app ? roles.get(key(app, locationId, userId)) ?? null : null };
  } };
  const db: StudioDb = {
    async call<T>(fn: string, args: Record<string, unknown> = {}) {
      if (fn !== "studio_trends_connection_shared_locations") throw new Error(`unexpected ${fn}`);
      const owner = String(args.p_connection_id).split(":").slice(2).join(":");
      const app = String(args.p_app);
      return shares.filter(s => s.active && s.connectionId === args.p_connection_id && s.version === args.p_connection_version
        && locationApps[s.location] === app && roles.has(key(app, s.location, owner)) && !deletedProfiles.has(`${app}|${owner}`)).map(s => s.location).sort() as T;
    },
    async rows<T>(query: Prisma.Sql) {
      const [app, user, provider] = query.values as string[];
      const row = rows.get(`${app}|${user}|${provider}`);
      return (row ? [row] : []) as T[];
    },
    async one() { throw new Error("no"); },
  };
  const connect = (app: TrendsApp, user: string, provider: "meta" | "tiktok", over: Partial<Row> = {}) => {
    const version = `ver-${Math.random().toString(36).slice(2)}`;
    rows.set(`${app}|${user}|${provider}`, { version, client_id: CLIENT, granted_scopes: provider === "meta" ? IG_SCOPES : ["video.list"], account_types: provider === "meta" ? ["instagram_professional", "facebook_page"] : ["tiktok_user"],
      status: "active", expires_at: null, refresh_expires_at: null, ...over });
    return version;
  };
  const share = (loc: string, app: TrendsApp, user: string, platform: "instagram" | "facebook" | "tiktok", provider: "meta" | "tiktok") =>
    shares.push({ location: loc, connectionId: trendsConnectionId(platform, app, user), version: rows.get(`${app}|${user}|${provider}`)!.version, active: true });
  const authority = (register = TEST_REGISTER) => createTrendsAuthority({ actors, connections: defaultConnectionSource(db, () => state.config), optIn: { async read() { return { enabled: true }; } }, register, now: () => NOW });
  return { roles, key, rows, shares, deletedProfiles, state, connect, share, authority, db };
}
type World = ReturnType<typeof world>;
const member = (w: World, app: TrendsApp, loc: string, user: string, role: TrendsRole = "MEMBER") => w.roles.set(w.key(app, loc, user), role);

const igDiscover = (over: Partial<TrendsOperationInput> = {}): TrendsOperationInput => ({
  app: "estio", userId: "user_member", locationId: LOC_ESTIO_A, platform: "instagram", accountType: "instagram_professional",
  operation: "account.discover_public", scope: "rival_public", route: "api_hosted", provenance: "on_demand_api",
  connectionId: trendsConnectionId("instagram", "estio", "user_owner"), fields: [], stage: "dispatch", ...over,
});
const monitor = (over: Partial<TrendsOperationInput> = {}): TrendsOperationInput => igDiscover({ userId: "user_admin", provenance: "scheduled_monitor", ...over });
const allowed = (d: TrendsDecision): CapabilityGrant => { assert.ok(d.allowed, d.allowed ? "" : `${d.reason}: ${d.detail}`); return d.grant; };
const denied = (d: TrendsDecision, reason: TrendsDenyReason) => { assert.equal(d.allowed, false, "expected deny"); if (!d.allowed) assert.equal(d.reason, reason, d.detail); };

function standard(): World {
  const w = world();
  member(w, "estio", LOC_ESTIO_A, "user_owner"); member(w, "estio", LOC_ESTIO_A, "user_member"); member(w, "estio", LOC_ESTIO_A, "user_admin", "ADMIN");
  member(w, "estio", LOC_ESTIO_B, "user_b_admin", "ADMIN"); member(w, "estio", LOC_ESTIO_B, "user_owner");
  w.connect("estio", "user_owner", "meta");
  return w;
}

test("the owner uses their own connection without any share", async () => {
  const w = standard();
  const grant = allowed(await w.authority().authorize(igDiscover({ userId: "user_owner" })));
  assert.equal(grant.connectionId, "meta_instagram:estio:user_owner");
  assert.equal(grant.connectionVersion, w.rows.get("estio|user_owner|meta")!.version);
});

test("another member cannot use an unshared connection: connection_missing, not a hint that it exists", async () => {
  const w = standard();
  denied(await w.authority().authorize(igDiscover()), "connection_missing");
  denied(await w.authority().authorize(igDiscover({ connectionId: "meta_instagram:estio:nobody" })), "connection_missing");
});

test("a share lets a member of that Location use the connection (on demand), with the owner's version in the grant", async () => {
  const w = standard(); w.share(LOC_ESTIO_A, "estio", "user_owner", "instagram", "meta");
  const grant = allowed(await w.authority().authorize(igDiscover()));
  assert.equal(grant.actorUserId, "user_member");
  assert.equal(grant.connectionId, "meta_instagram:estio:user_owner");
});

test("scheduled monitors need the share for their Location, and an admin; the owner's own connection is not enough", async () => {
  const w = standard();
  denied(await w.authority(TEST_REGISTER).authorize(monitor({ userId: "user_owner" })), "role_required");
  member(w, "estio", LOC_ESTIO_A, "user_owner", "ADMIN");
  denied(await w.authority(TEST_REGISTER).authorize(monitor({ userId: "user_owner" })), "connection_not_shared_with_location");
  w.share(LOC_ESTIO_A, "estio", "user_owner", "instagram", "meta");
  allowed(await w.authority(TEST_REGISTER).authorize(monitor()));
  allowed(await w.authority(TEST_REGISTER).authorize(monitor({ userId: "user_owner" })));
});

test("cross-Location: a share with Location A gives Location B nothing", async () => {
  const w = standard(); w.share(LOC_ESTIO_A, "estio", "user_owner", "instagram", "meta");
  member(w, "estio", LOC_ESTIO_B, "user_b_member");
  denied(await w.authority().authorize(igDiscover({ userId: "user_b_member", locationId: LOC_ESTIO_B })), "connection_missing");
  denied(await w.authority().authorize(igDiscover({ userId: "user_b_admin", locationId: LOC_ESTIO_B })), "connection_missing");
  // A member of A who asks in the name of Location B is not a member there.
  denied(await w.authority().authorize(igDiscover({ locationId: LOC_ESTIO_B })), "not_member");
});

test("cross-app: a substo account cannot reach an estio connection, shared or not", async () => {
  const w = standard(); w.share(LOC_ESTIO_A, "estio", "user_owner", "instagram", "meta");
  member(w, "substo", LOC_SUBSTO_A, "user_member");
  denied(await w.authority().authorize(igDiscover({ app: "substo", locationId: LOC_SUBSTO_A })), "connection_missing");
  denied(await w.authority().authorize(igDiscover({ app: "substo", locationId: LOC_ESTIO_A })), "cross_app");
  // The same Clerk id in the other app is a different principal: its own connection id names substo.
  w.connect("substo", "user_owner", "meta");
  member(w, "substo", LOC_SUBSTO_A, "user_owner");
  const g = allowed(await w.authority().authorize(igDiscover({ app: "substo", locationId: LOC_SUBSTO_A, userId: "user_owner", connectionId: "meta_instagram:substo:user_owner" })));
  assert.equal(g.connectionId, "meta_instagram:substo:user_owner");
});

test("a removed owner ends the share's effect, and a returning owner restores it", async () => {
  const w = standard(); w.share(LOC_ESTIO_A, "estio", "user_owner", "instagram", "meta");
  allowed(await w.authority().authorize(igDiscover()));
  w.roles.delete(w.key("estio", LOC_ESTIO_A, "user_owner"));
  denied(await w.authority().authorize(igDiscover()), "connection_missing");
  member(w, "estio", LOC_ESTIO_A, "user_owner");
  allowed(await w.authority().authorize(igDiscover()));
  w.deletedProfiles.add("estio|user_owner");
  denied(await w.authority().authorize(igDiscover()), "connection_missing");
});

test("a revoked share stops working at the next check, including at commit", async () => {
  const w = standard(); w.share(LOC_ESTIO_A, "estio", "user_owner", "instagram", "meta");
  const a = w.authority();
  const grant = allowed(await a.authorize(igDiscover()));
  allowed(await a.recheck(grant, igDiscover()));
  w.shares[0].active = false;
  denied(await a.recheck(grant, igDiscover()), "connection_missing");
  denied(await a.authorize(igDiscover()), "connection_missing");
});

test("a reconnect changes the version: grants fail at commit and the old share stops applying until the owner shares again", async () => {
  const w = standard(); w.share(LOC_ESTIO_A, "estio", "user_owner", "instagram", "meta");
  const a = w.authority();
  const grant = allowed(await a.authorize(igDiscover()));
  w.connect("estio", "user_owner", "meta"); // reconnect: new version, the share keeps the old one
  denied(await a.recheck(grant, igDiscover()), "connection_missing");
  w.share(LOC_ESTIO_A, "estio", "user_owner", "instagram", "meta"); // owner shares again (a new row for the new version)
  w.shares[0].active = false;
  denied(await a.recheck(grant, igDiscover()), "connection_version_changed");
  allowed(await a.authorize(igDiscover()));
  // The owner's own on-demand grant is bound to the version too.
  const own = allowed(await a.authorize(igDiscover({ userId: "user_owner" })));
  w.connect("estio", "user_owner", "meta");
  denied(await a.recheck(own, igDiscover({ userId: "user_owner" })), "connection_version_changed");
});

test("an expired grant is connection_expired; a revoked or needs_reconnect row is denied", async () => {
  const w = standard(); w.share(LOC_ESTIO_A, "estio", "user_owner", "instagram", "meta");
  w.connect("estio", "user_owner", "meta", { expires_at: new Date(NOW.getTime() - 1000).toISOString() }); w.shares[0].version = w.rows.get("estio|user_owner|meta")!.version;
  denied(await w.authority().authorize(igDiscover()), "connection_expired");
  w.connect("estio", "user_owner", "meta", { status: "needs_reconnect" }); w.shares[0].version = w.rows.get("estio|user_owner|meta")!.version;
  denied(await w.authority().authorize(igDiscover()), "connection_needs_reconnect");
  w.connect("estio", "user_owner", "meta", { status: "revoked" });
  denied(await w.authority().authorize(igDiscover({ userId: "user_owner" })), "connection_revoked");
});

test("a tiktok refresh-token expiry decides the grant end, not the short access expiry", async () => {
  const w = standard();
  const soon = new Date(NOW.getTime() - 1000).toISOString();
  const later = new Date(NOW.getTime() + 86_400_000).toISOString();
  w.connect("estio", "user_owner", "tiktok", { expires_at: soon, refresh_expires_at: later });
  const source = trendsProviderConnectionSource(w.db, () => w.state.config);
  const c = await source.load({ app: "estio", platform: "tiktok", ownerUserId: "user_owner", connectionId: "tiktok:estio:user_owner" });
  assert.equal(c?.expiresAt, later);
  assert.equal(c?.status, "active");
  w.connect("estio", "user_owner", "tiktok", { expires_at: soon, refresh_expires_at: soon });
  assert.equal((await source.load({ app: "estio", platform: "tiktok", ownerUserId: "user_owner", connectionId: "tiktok:estio:user_owner" }))?.expiresAt, soon);
});

test("missing or changed app configuration is needs_reconnect; product access comes from the configuration", async () => {
  const w = standard();
  w.state.config = null;
  denied(await w.authority().authorize(igDiscover({ userId: "user_owner" })), "connection_needs_reconnect");
  w.state.config = { clientId: "another-app", productAccess: [] };
  denied(await w.authority().authorize(igDiscover({ userId: "user_owner" })), "connection_needs_reconnect");
  w.state.config = { clientId: CLIENT, productAccess: [] };
  // Facebook rival reads need page_public_content_access, which only the configuration can grant.
  const fb = (): TrendsOperationInput => ({ app: "estio", userId: "user_owner", locationId: LOC_ESTIO_A, platform: "facebook", accountType: "facebook_page", operation: "account.discover_public",
    scope: "rival_public", route: "api_hosted", provenance: "on_demand_api", connectionId: "meta_facebook:estio:user_owner", fields: [], stage: "dispatch" });
  denied(await w.authority().authorize(fb()), "missing_product_access");
  w.state.config = { clientId: CLIENT, productAccess: ["page_public_content_access"] };
  allowed(await w.authority().authorize(fb()));
});

test("platform and account type: an instagram request cannot use the facebook id, and a row without the account type does not load", async () => {
  const w = standard();
  denied(await w.authority().authorize(igDiscover({ userId: "user_owner", connectionId: "meta_facebook:estio:user_owner" })), "connection_missing");
  w.connect("estio", "user_owner", "meta", { account_types: ["facebook_page"] });
  denied(await w.authority().authorize(igDiscover({ userId: "user_owner" })), "connection_missing");
});

test("a shared YouTube profile connection works the same way (id google_youtube:<app>:<user>)", async () => {
  const w = standard();
  const youtubeRows = [{ version: "yt-1", client_id: "yt-client", granted_scopes: ["https://www.googleapis.com/auth/youtube.readonly"], connected_at: "2026-12-01T00:00:00Z" }];
  let shared = false;
  const db: StudioDb = { async call<T>() { return (shared ? [LOC_ESTIO_A] : []) as T; }, async rows<T>() { return youtubeRows as T[]; }, async one() { return null; } };
  const { youtubeProfileConnectionSource } = await import("../connection-sources");
  const a = createTrendsAuthority({ actors: { async load({ app, locationId, userId }) { return { locationApp: locationId === LOC_ESTIO_A ? "estio" : null, role: w.roles.get(w.key(app, locationId, userId)) ?? null } as never; } },
    connections: youtubeProfileConnectionSource(db, () => "yt-client"), optIn: { async read() { return { enabled: true }; } }, register: TEST_REGISTER, now: () => NOW });
  const input: TrendsOperationInput = { app: "estio", userId: "user_member", locationId: LOC_ESTIO_A, platform: "youtube", accountType: "youtube_channel", operation: "account.read_own_media",
    scope: "own_account", route: "api_hosted", provenance: "on_demand_api", connectionId: youtubeConnectionId("estio", "user_owner"), fields: [], stage: "dispatch" };
  denied(await a.authorize(input), "connection_missing");
  shared = true;
  // Loaded through the share: the policy still requires the request's account to match for own_account reads.
  const decision = await a.authorize(input);
  assert.ok(decision.allowed || decision.reason !== "connection_missing", "the shared YouTube connection loads");
});
