/**
 * Studio Trends phase 3 connections against a DISPOSABLE PostgreSQL 17 cluster (scripts/test-studio-trends-connections.sh):
 * the real SQL commands, the real connection sources, the real authority and actor source, the credential reader and the service.
 * Only the session and the provider (a fake fetcher) are fakes. No network, no providers, no production data.
 * Without STUDIO_TEST_DATABASE_URL every test is skipped and no client is made.
 */
import assert from "node:assert/strict";
import baseTest, { after } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../db";
import { prismaActorSource } from "../actor";
import { createTrendsAuthority, type TrendsOperationInput } from "../authority";
import { defaultConnectionSource, trendsConnectionId } from "../connection-sources";
import type { TrendsDecision, TrendsDenyReason } from "../contract";
import { LOC_ESTIO_A, NOW, TEST_REGISTER } from "../fixtures/policy-fixtures";
import { readProviderAppConfig } from "./config";
import { readTrendsCredential, TrendsCredentialError } from "./credentials";
import { createConnectionsService } from "./service";
import { clearTrendsConnection, readMemberLocations, readOwnShares, readStoredConnections, setConnectionShare, trendsOAuthRpc } from "./store";
import { fakeFetcher, TEST_ENV } from "./test-support";

const databaseUrl = process.env.STUDIO_TEST_DATABASE_URL;
const port = process.env.STUDIO_TEST_PORT;
function assertDisposableUrl(raw: string): string {
  const url = new URL(raw);
  const socket = url.searchParams.get("host");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!loopback || !socket || !socket.startsWith("/") || !socket.includes("/estio-trends-connections.") || !port || String(url.port) !== port) {
    throw new Error("Refusing to run: the database URL is not the disposable Unix-socket cluster of the connections runner.");
  }
  for (const name of ["DATABASE_URL", "DIRECT_URL"]) if (process.env[name] !== raw) throw new Error(`Refusing to run: ${name} must equal the disposable URL.`);
  return raw;
}
const enabled = Boolean(databaseUrl);
const client: PrismaClient = enabled ? new PrismaClient({ datasources: { db: { url: assertDisposableUrl(databaseUrl!) } } }) : (undefined as never);
const test = enabled ? baseTest : baseTest.skip;
const db = createStudioDb(client);
after(async () => { if (enabled) await client.$disconnect(); });

const LOC_A = "trends-est-a", LOC_B = "trends-est-b";
const config = (app: "estio" | "substo", provider: "meta" | "tiktok") => readProviderAppConfig(app, provider, TEST_ENV);
const sourceFor = () => defaultConnectionSource(db, config);
const authority = () => createTrendsAuthority({ actors: prismaActorSource(client as never, db), connections: sourceFor(), optIn: { async read() { return { enabled: true }; } }, register: TEST_REGISTER, now: () => NOW });
const who = (userId: string) => ({ app: "estio" as const, userId, sessionHash: "a".repeat(64) });
let counter = 0;
const hex = () => (++counter).toString(16).padStart(64, "0");

async function connectMeta(userId: string, types = ["instagram_professional", "facebook_page"]) {
  const state = hex();
  assert.equal(await trendsOAuthRpc(db, who(userId), "meta", "begin", state), true);
  assert.equal(await trendsOAuthRpc(db, who(userId), "meta", "consume", state), true);
  assert.equal(await trendsOAuthRpc(db, who(userId), "meta", "consume", state), false, "a state is single use");
  const stored = await trendsOAuthRpc(db, who(userId), "meta", "commit", state, {
    clientId: "meta-app-1", accessToken: `LONG-${userId}`, refreshToken: null, scopes: ["instagram_basic", "pages_show_list", "pages_read_engagement"],
    productAccess: [], accountTypes: types, accounts: [{ platform: "instagram", id: "17841", name: "IG", username: "ig_user", pageId: "111" }], providerUserId: "9001",
    expiresAt: new Date(NOW.getTime() + 60 * 86_400_000), refreshExpiresAt: null,
  }, TEST_ENV);
  assert.equal(stored, true);
}
const igInput = (userId: string, over: Partial<TrendsOperationInput> = {}): TrendsOperationInput => ({
  app: "estio", userId, locationId: LOC_A, platform: "instagram", accountType: "instagram_professional", operation: "account.discover_public", scope: "rival_public",
  route: "api_hosted", provenance: "on_demand_api", connectionId: trendsConnectionId("instagram", "estio", "tr_member_a"), fields: [], stage: "dispatch", ...over });
const allowed = (d: TrendsDecision) => { assert.ok(d.allowed, d.allowed ? "" : `${d.reason}: ${d.detail}`); return d.grant; };
const denied = (d: TrendsDecision, reason: TrendsDenyReason) => { assert.equal(d.allowed, false); if (!d.allowed) assert.equal(d.reason, reason, d.detail); };
const counts = async () => (await client.$queryRawUnsafe<Array<{ r: bigint; j: bigint }>>("select (select count(*) from studio.studio_records) r, (select count(*) from studio.studio_jobs) j"))[0];

test("connect, share, authorize, reconnect, unshare, revoke: real SQL end to end", async () => {
  const before = await counts();
  await connectMeta("tr_member_a");
  const stored = await readStoredConnections(db, "estio", "tr_member_a");
  assert.equal(stored.length, 1);
  assert.deepEqual(stored[0].accountTypes, ["instagram_professional", "facebook_page"]);
  assert.ok(!JSON.stringify(stored).includes("LONG-"), "the summary reader returns no token or ciphertext");
  const secretRows = await client.$queryRawUnsafe<Array<{ text: string }>>("select access_cipher::text as text from studio.platform_trends_connections where clerk_user_id = 'tr_member_a'");
  assert.ok(!secretRows[0].text.includes("LONG-tr_member_a"), "the stored value is ciphertext");

  // The owner uses it directly; another admin of the Location cannot until it is shared.
  allowed(await authority().authorize(igInput("tr_member_a")));
  denied(await authority().authorize(igInput("tr_admin_a")), "connection_missing");
  assert.deepEqual(await setConnectionShare(db, { locationId: LOC_A, app: "estio", userId: "tr_member_a", connectionId: trendsConnectionId("instagram", "estio", "tr_member_a"), share: true }), { shared: true, changed: true });
  const grant = allowed(await authority().authorize(igInput("tr_admin_a")));
  allowed(await authority().recheck(grant, igInput("tr_admin_a")));
  // Another Location and a non-owner share attempt.
  denied(await authority().authorize(igInput("tr_admin_b", { locationId: LOC_B })), "connection_missing");
  await assert.rejects(setConnectionShare(db, { locationId: LOC_A, app: "estio", userId: "tr_admin_a", connectionId: trendsConnectionId("instagram", "estio", "tr_member_a"), share: true }), (e: unknown) => (e as { code?: string }).code === "42501");
  await assert.rejects(setConnectionShare(db, { locationId: LOC_B, app: "estio", userId: "tr_member_a", connectionId: trendsConnectionId("instagram", "estio", "tr_member_a"), share: true }), (e: unknown) => (e as { code?: string }).code === "42501");

  // Reconnect: new version; the old grant fails at commit, the old share no longer applies.
  await connectMeta("tr_member_a");
  denied(await authority().recheck(grant, igInput("tr_admin_a")), "connection_missing");
  denied(await authority().authorize(igInput("tr_admin_a")), "connection_missing");
  await setConnectionShare(db, { locationId: LOC_A, app: "estio", userId: "tr_member_a", connectionId: trendsConnectionId("instagram", "estio", "tr_member_a"), share: true });
  const second = allowed(await authority().authorize(igInput("tr_admin_a")));
  assert.notEqual(second.connectionVersion, grant.connectionVersion);
  denied(await authority().recheck(grant, igInput("tr_admin_a")), "connection_version_changed");

  // The service lists it for the Location and for the owner.
  const service = createConnectionsService({ db, source: sourceFor(), isImpersonating: async () => false,
    getAccess: async () => ({ access: { app: "estio", userId: "tr_admin_a", locationId: LOC_A, locationName: "A", role: "ADMIN" as never }, member: true, isAdmin: true, available: true, enabled: true, settingsVersion: 1 }) });
  const listed = await service.list(LOC_A);
  assert.ok(listed.ok);
  if (listed.ok) assert.deepEqual(listed.connections.map(c => [c.id, c.relation, c.sharedWithLocation]), [["meta_instagram:estio:tr_member_a", "shared", true]]);
  assert.deepEqual((await readOwnShares(db, "estio", "tr_member_a")).map(s => s.locationId), [LOC_A]);
  assert.deepEqual((await readMemberLocations(db, "estio", "tr_member_a")).map(l => l.id).sort(), [LOC_A]);

  // Unshare, then share again, then revoke the whole connection.
  assert.deepEqual(await setConnectionShare(db, { locationId: LOC_A, app: "estio", userId: "tr_member_a", connectionId: trendsConnectionId("instagram", "estio", "tr_member_a"), share: false }), { shared: false, changed: true });
  denied(await authority().recheck(second, igInput("tr_admin_a")), "connection_missing");
  await setConnectionShare(db, { locationId: LOC_A, app: "estio", userId: "tr_member_a", connectionId: trendsConnectionId("instagram", "estio", "tr_member_a"), share: true });
  allowed(await authority().authorize(igInput("tr_admin_a")));
  assert.deepEqual(await clearTrendsConnection(db, "estio", "tr_member_a", "meta"), { cleared: true, sharesRevoked: 1 });
  denied(await authority().authorize(igInput("tr_admin_a")), "connection_missing");
  denied(await authority().authorize(igInput("tr_member_a")), "connection_missing");
  assert.deepEqual(await readOwnShares(db, "estio", "tr_member_a"), []);

  // Nothing outside the connection tables changed.
  assert.deepEqual(await counts(), before);
});

test("a removed owner's share stops applying, and the row stays for when they return", async () => {
  await connectMeta("tr_member_a2");
  const id = trendsConnectionId("instagram", "estio", "tr_member_a2");
  await setConnectionShare(db, { locationId: LOC_A, app: "estio", userId: "tr_member_a2", connectionId: id, share: true });
  const input = igInput("tr_admin_a", { connectionId: id });
  allowed(await authority().authorize(input));
  const role = await client.$queryRawUnsafe<Array<{ id: string }>>(`select id from public."UserLocationRole" where "userId" = 'estio:tr_member_a2' and "locationId" = '${LOC_A}'`);
  await client.$executeRawUnsafe(`delete from public."UserLocationRole" where id = '${role[0].id}'`);
  denied(await authority().authorize(input), "connection_missing");
  await client.$executeRawUnsafe(`insert into public."UserLocationRole"(id, "userId", "locationId", role) values (gen_random_uuid()::text, 'estio:tr_member_a2', '${LOC_A}', 'MEMBER')`);
  allowed(await authority().authorize(input));
});

test("the credential reader opens tokens, refreshes TikTok under the same version, and needs a reconnect after a revoke", async () => {
  const state = hex();
  await trendsOAuthRpc(db, who("tr_member_b"), "tiktok", "begin", state);
  await trendsOAuthRpc(db, who("tr_member_b"), "tiktok", "consume", state);
  assert.equal(await trendsOAuthRpc(db, who("tr_member_b"), "tiktok", "commit", state, {
    clientId: "tt-key-1", accessToken: "TT_ACCESS_1", refreshToken: "TT_REFRESH_1", scopes: ["user.info.basic", "video.list"], productAccess: ["display_api"], accountTypes: ["tiktok_user"],
    accounts: [{ platform: "tiktok", id: "open-1", name: "Maker", username: null, pageId: null }], providerUserId: "open-1",
    expiresAt: new Date(NOW.getTime() - 1000), refreshExpiresAt: new Date(NOW.getTime() + 300 * 86_400_000) }, TEST_ENV), true);
  const f = fakeFetcher({ "POST open.tiktokapis.com/v2/oauth/token/": { access_token: "TT_ACCESS_2", refresh_token: "TT_REFRESH_2", open_id: "open-1", scope: "user.info.basic,video.list", expires_in: 86400, refresh_expires_in: 31536000 } });
  const deps = { db, fetcher: f.fetcher, now: () => NOW, env: TEST_ENV };
  const first = await readTrendsCredential(deps, { app: "estio", ownerUserId: "tr_member_b", platform: "tiktok" });
  assert.deepEqual({ t: first.accessToken, r: first.refreshed, s: first.grantedScopes }, { t: "TT_ACCESS_2", r: true, s: ["user.info.basic", "video.list"] });
  const connection = await sourceFor().load({ app: "estio", platform: "tiktok", ownerUserId: "tr_member_b", connectionId: "tiktok:estio:tr_member_b" });
  assert.equal(connection?.version, first.version);
  assert.deepEqual(connection?.productAccess, ["display_api"]);
  assert.equal(connection?.status, "active");
  const again = await readTrendsCredential({ ...deps, fetcher: fakeFetcher({}).fetcher, now: () => new Date(NOW.getTime() + 1000) }, { app: "estio", ownerUserId: "tr_member_b", platform: "tiktok", expectedVersion: first.version });
  assert.deepEqual({ t: again.accessToken, r: again.refreshed }, { t: "TT_ACCESS_2", r: false });
  await assert.rejects(readTrendsCredential(deps, { app: "estio", ownerUserId: "tr_member_b", platform: "tiktok", expectedVersion: "00000000-0000-4000-8000-000000000000" }), (e: unknown) => e instanceof TrendsCredentialError && e.code === "version_changed");
  await clearTrendsConnection(db, "estio", "tr_member_b", "tiktok");
  await assert.rejects(readTrendsCredential(deps, { app: "estio", ownerUserId: "tr_member_b", platform: "tiktok" }), (e: unknown) => e instanceof TrendsCredentialError && e.code === "needs_reconnect");

  const revoked = await sourceFor().load({ app: "estio", platform: "tiktok", ownerUserId: "tr_member_b", connectionId: "tiktok:estio:tr_member_b" });
  assert.ok(revoked === null, "a revoked row has no account types, so it serves no platform");
});

test("the YouTube profile connection can be shared and its removal revokes the share", async () => {
  process.env.GOOGLE_CLIENT_ID = "client-1"; process.env.GOOGLE_CLIENT_SECRET = "not-a-real-secret";
  delete process.env.PLATFORM_GOOGLE_CLIENT_ID; delete process.env.PLATFORM_GOOGLE_CLIENT_SECRET;
  await client.$executeRawUnsafe(`insert into studio.platform_google_youtube_connections(app, clerk_user_id, client_id, refresh_cipher, granted_scopes)
    values ('estio','tr_member_a','client-1','{"ciphertext":"x","iv":"y","authTag":"z","keyId":"v1"}'::jsonb, array['https://www.googleapis.com/auth/youtube.readonly'])`);
  const id = "google_youtube:estio:tr_member_a";
  const input: TrendsOperationInput = { app: "estio", userId: "tr_admin_a", locationId: LOC_A, platform: "youtube", accountType: "youtube_channel", operation: "account.read_own_media",
    scope: "own_account", route: "api_hosted", provenance: "on_demand_api", connectionId: id, fields: [], stage: "dispatch" };
  denied(await authority().authorize(input), "connection_missing");
  await setConnectionShare(db, { locationId: LOC_A, app: "estio", userId: "tr_member_a", connectionId: id, share: true });
  const grant = allowed(await authority().authorize(input));
  assert.equal(grant.connectionId, id);
  await client.$executeRawUnsafe("select studio.platform_clear_youtube_connection('estio','tr_member_a')");
  denied(await authority().authorize(input), "connection_missing");
  assert.deepEqual(await readOwnShares(db, "estio", "tr_member_a"), []);
});
