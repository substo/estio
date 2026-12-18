/**
 * Studio Trends review inbox service against a DISPOSABLE PostgreSQL 17 cluster (scripts/test-studio-trends-inbox.sh).
 * Real SQL for every read and write, the real phase 1 authority (parser, actor source, opt-in), synthetic Locations and people.
 * Only the session (who is signed in, impersonation) is a fake. No network, no providers, no production data.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import baseTest, { after, before } from "node:test";
import { Prisma, PrismaClient } from "@prisma/client";
import { createStudioDb } from "../db";
import { prismaActorSource } from "./actor";
import { createTrendsAuthority } from "./authority";
import { decodeInboxCursor, DEFAULT_INBOX_FILTERS, parseInboxFilters, type InboxFilters } from "./inbox-policy";
import { createTrendsInbox, type ContenderItem, type InboxFacets } from "./inbox-service";
import { combinedOptInSource, envOptInSource, studioOptInSource } from "./opt-in";

// ---- Safety: only the disposable cluster this runner created -------------------------------------------------------
const databaseUrl = process.env.STUDIO_TEST_DATABASE_URL;
const fixtureUrl = process.env.STUDIO_TEST_FIXTURE_DATABASE_URL;
const port = process.env.STUDIO_TEST_PORT;
function assertDisposableUrl(raw: string): string {
  const url = new URL(raw);
  const socket = url.searchParams.get("host");
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  // Prisma requires a hostname in the URL. The socket connects to the runner's temp directory.
  if (!loopback || !socket || !socket.startsWith("/") || !socket.includes("/estio-trends-inbox.") || !port || String(url.port) !== port) {
    throw new Error("Refusing to run: the database URL is not the disposable Unix-socket cluster of the Trends runner.");
  }
  for (const name of ["DATABASE_URL", "DIRECT_URL"]) {
    if (process.env[name] !== raw) throw new Error(`Refusing to run: ${name} must equal the disposable URL.`);
  }
  return raw;
}
// Without STUDIO_TEST_DATABASE_URL (a plain `tsx --test lib/studio/trends/*.test.ts`) every test here is skipped and no client is made.
// With it, the URL must be the runner's disposable cluster or the file refuses to load.
const enabled = Boolean(databaseUrl);
const client: PrismaClient = enabled
  ? new PrismaClient({ datasources: { db: { url: assertDisposableUrl(databaseUrl!) } } })
  : (undefined as never);
// The runtime client never uses the fixture login. Fixture writes need the owner.
function fixtureDatabaseUrl(raw: string): string {
  const expected = new URL(assertDisposableUrl(databaseUrl!));
  assert.equal(expected.username, "estio_app");
  expected.username = "studio_test";
  assert.equal(raw, expected.href, "fixture login must use the same disposable socket and database");
  return raw;
}
const fixtures = enabled && fixtureUrl
  ? new PrismaClient({ datasources: { db: { url: fixtureDatabaseUrl(fixtureUrl) } } })
  : client;
const test = enabled ? baseTest : baseTest.skip;
const db = createStudioDb(client);

// ---- Fakes: only the session and the env kill switch -------------------------------------------------------------------
type App = "estio" | "substo";
const session: { app: App; userId: string; impersonating: boolean } = { app: "estio", userId: "tr_member_a", impersonating: false };
const env: Record<string, string | undefined> = {};
const setEnv = (...locationIds: string[]) => { env.STUDIO_TRENDS_ENABLED = "1"; env.STUDIO_TRENDS_LOCATION_IDS = locationIds.join(","); };

const envOptIn = envOptInSource(env);
const actors = prismaActorSource(client as never, db);
const inbox = createTrendsInbox({
  db,
  getAccess: async locationId => session.userId
    ? { app: session.app, userId: session.userId, locationId, locationName: locationId, role: "USER" as never }
    : null,
  isImpersonating: async () => session.impersonating,
  actors,
  authority: createTrendsAuthority({ actors, connections: { load: async () => null }, optIn: combinedOptInSource(envOptIn, studioOptInSource(db)) }),
  envOptIn,
});
/** Sign in as this person in this realm (the next call uses them). */
const as = (userId: string, app: App = "estio") => { session.userId = userId; session.app = app; session.impersonating = false; return inbox; };

const q = <T>(sql: Prisma.Sql) => db.rows<T>(sql);
const one = async <T>(sql: Prisma.Sql) => (await db.one<T>(sql)) as T;
const counts = () => one<{ records: number; jobs: number; events: number; notices: number }>(Prisma.sql`select
  (select count(*)::int from studio.studio_records) as records, (select count(*)::int from studio.studio_jobs) as jobs,
  (select count(*)::int from studio.studio_job_events) as events, (select count(*)::int from public."UserNotification") as notices`);
/** Runs an action and requires no job, job event or notice; returns the record delta. */
async function watched<T>(label: string, action: () => Promise<T>, records = 0): Promise<T> {
  const before = await counts();
  const result = await action();
  const after = await counts();
  assert.equal(after.records - before.records, records, `${label}: studio_records delta`);
  assert.equal(after.jobs, before.jobs, `${label}: studio_jobs unchanged`);
  assert.equal(after.events, before.events, `${label}: studio_job_events unchanged`);
  assert.equal(after.notices, before.notices, `${label}: notices unchanged`);
  return result;
}
function ok<T extends { ok: boolean }>(result: T): Extract<T, { ok: true }> {
  assert.equal(result.ok, true, JSON.stringify(result));
  return result as Extract<T, { ok: true }>;
}
function bad<T extends { ok: boolean }>(result: T, status: number, code: string): Extract<T, { ok: false }> {
  assert.equal(result.ok, false, "expected a failure");
  const failed = result as Extract<T, { ok: false }> & { error: { status: number; code: string } };
  assert.deepEqual([failed.error.status, failed.error.code], [status, code]);
  return failed;
}
const key = () => randomUUID();
type SendExtra = Partial<{ origin: "paste" | "share"; topic: string; language: string; market: string; idempotencyKey: string }>;
/** Submits as the signed-in person (whoever `as` chose last). */
const sendCurrent = (loc: string, url: unknown, extra: SendExtra = {}) =>
  inbox.submitContender(loc, { url, origin: "paste", idempotencyKey: key(), destinationLocationId: loc, ...extra });
/** Submits as the Estio A member, unless the test is signed in through an impersonation session. */
const send = (loc: string, url: unknown, extra: SendExtra = {}) => {
  if (!session.impersonating) as("tr_member_a");
  return sendCurrent(loc, url, extra);
};
const FILTERS = (patch: Partial<InboxFilters> = {}): InboxFilters => ({ ...DEFAULT_INBOX_FILTERS, state: "all", ...patch });
const ids = (items: ContenderItem[]) => items.map(item => item.id);

const EA = "trends-est-a", EB = "trends-est-b", SA = "trends-sub-a";
const LIST = "trends-svc-list", FILT = "trends-svc-filter";

before(async () => {
  if (!enabled) return;
  // The cluster must be the disposable one: its own port, a Unix socket, and the marker table the runner created.
  const marker = await one<{ port: string; addr: string | null; marker: number | null; db: string }>(Prisma.sql`select current_setting('port') as port,
    host(inet_server_addr()) as addr, (select port from public.estio_disposable_marker limit 1) as marker, current_database() as db`);
  assert.equal(marker.port, port, "connected to the runner's port");
  assert.equal(marker.addr, null, "connected through a Unix socket, not a network address");
  assert.equal(String(marker.marker), port, "disposable marker table present");
  assert.equal(marker.db, "trends_service");
  if (fixtureUrl) {
    const role = await one(Prisma.sql`select session_user::text as login, current_user::text as role,
      rolsuper, rolbypassrls from pg_roles where rolname = current_user`);
    assert.deepEqual(role, { login: "estio_app", role: "estio_app", rolsuper: false, rolbypassrls: false });
    const isDenied = (error: unknown) =>
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2010" && error.meta?.code === "42501";
    await assert.rejects(client.$executeRaw`update studio.studio_trends_settings set enabled = false where false`, isDenied);
    await assert.rejects(client.$queryRaw`select 1 from studio.studio_trends_contender_aliases where false`, isDenied);
  }
  // People get display names in this disposable copy of the CRM user table (the real one has them; the stand-in did not).
  await fixtures.$executeRaw`alter table public."User" add column "firstName" text, add column "lastName" text, add column name text`;
  await fixtures.$executeRaw`update public."User" set "firstName"='Ana', "lastName"='Member' where id='estio:tr_member_a'`;
  await fixtures.$executeRaw`update public."User" set name='ana@example.invalid' where id='estio:tr_member_a2'`;
  await fixtures.$executeRaw`update public."User" set "firstName"='Ada', "lastName"='Admin' where id='estio:tr_admin_a'`;
  for (const loc of [LIST, FILT]) {
    await fixtures.$executeRaw`select public.test_location(${loc}, 'estio', ${loc})`;
    await fixtures.$executeRaw`select public.test_member(${loc}, 'tl_admin', 'admin')`;
    await fixtures.$executeRaw`select public.test_member(${loc}, 'tl_member', 'member')`;
  }
});
after(async () => {
  if (!enabled) return;
  await client.$disconnect();
  if (fixtures !== client) await fixtures.$disconnect();
});

// ---- Opt-in -----------------------------------------------------------------------------------------------------------
test("combinedOptInSource: the env kill switch and the Location row must both allow", async () => {
  await fixtures.$executeRaw`delete from studio.studio_trends_settings`;
  const combined = combinedOptInSource(envOptInSource(env), studioOptInSource(db));
  const matrix = async () => ({ ea: (await combined.read("estio", EA)).enabled, eb: (await combined.read("estio", EB)).enabled });
  delete env.STUDIO_TRENDS_ENABLED; delete env.STUDIO_TRENDS_LOCATION_IDS;
  assert.deepEqual(await matrix(), { ea: false, eb: false }, "env off, no rows");
  setEnv(EA);
  assert.deepEqual(await matrix(), { ea: false, eb: false }, "env on for A, no rows: a missing row is off");
  await fixtures.$executeRaw`insert into studio.studio_trends_settings(location_id,app,enabled,updated_by_clerk_user_id) values (${EA},'estio',true,'tr_admin_a'),(${EB},'estio',true,'tr_admin_b')`;
  assert.deepEqual(await matrix(), { ea: true, eb: false }, "A: env on and row on; B: row on but env does not list it");
  env.STUDIO_TRENDS_ENABLED = "0";
  assert.deepEqual(await matrix(), { ea: false, eb: false }, "env kill switch off wins over rows");
  setEnv(EA, EB);
  await fixtures.$executeRaw`update studio.studio_trends_settings set enabled=false where location_id=${EB}`;
  assert.deepEqual(await matrix(), { ea: true, eb: false }, "row off wins over env on");
  assert.equal((await studioOptInSource(db).read("substo", EA)).enabled, false, "the row is read for its own app only");
  assert.equal((await studioOptInSource(db).read("estio", "x".repeat(300))).enabled, false);
  await fixtures.$executeRaw`delete from studio.studio_trends_settings`;
});

// ---- Settings, switch and disabled results ---------------------------------------------------------------------
test("disabled and unavailable results are typed; the admin switch is versioned and keeps data", async () => {
  await fixtures.$executeRaw`delete from studio.studio_trends_settings`;
  setEnv(EA, EB, SA, LIST, FILT);
  const before = await as("tr_member_a").getTrendsInboxAccess(EA);
  assert.deepEqual([before?.member, before?.isAdmin, before?.available, before?.enabled, before?.settingsVersion], [true, false, true, false, 0]);
  assert.equal(before?.access.app, "estio");
  // Off by default: every read and write returns a typed result and writes nothing.
  bad(await as("tr_member_a").listContenders(EA, FILTERS(), null, 5), 403, "trends_disabled");
  bad(await as("tr_member_a").getContender(EA, randomUUID()), 403, "trends_disabled");
  bad(await send(EA, "https://www.instagram.com/reel/Cdisab1/"), 403, "trends_disabled");
  bad(await as("tr_member_a").markContendersSeen(EA, [randomUUID()]), 403, "trends_disabled");
  bad(await as("tr_member_a").decideContender(EA, randomUUID(), { action: "shortlist", expectedVersion: 1 }), 403, "trends_disabled");
  bad(await as("tr_member_a").importContenderLink(EA, randomUUID(), { expectedVersion: 1 }), 403, "trends_disabled");
  // A member cannot turn it on. The kill switch blocks turning on in a Location it does not list.
  bad(await as("tr_member_a").setTrendsEnabled(EA, { enabled: true, expectedVersion: 0 }), 403, "admin_required");
  setEnv(EA);
  bad(await as("tr_admin_b").setTrendsEnabled(EB, { enabled: true, expectedVersion: 0 }), 403, "trends_unavailable");
  setEnv(EA, EB, SA, LIST, FILT);

  const on = ok(await as("tr_admin_a").setTrendsEnabled(EA, { enabled: true, expectedVersion: 0 }));
  assert.deepEqual([on.enabled, on.version], [true, 1]);
  // A stale first click returns the current switch.
  const stale = bad(await as("tr_admin_a").setTrendsEnabled(EA, { enabled: true, expectedVersion: 0 }), 409, "conflict");
  assert.deepEqual(stale.error.current, { enabled: true, version: 1 });
  const ctx = await as("tr_admin_a").getTrendsInboxAccess(EA);
  assert.deepEqual([ctx?.isAdmin, ctx?.enabled, ctx?.settingsVersion], [true, true, 1]);

  // Data stays when the switch goes off, and the reads return disabled.
  const first = ok(await send(EA, "https://www.instagram.com/reel/Cstay01/"));
  const off = ok(await as("tr_admin_a").setTrendsEnabled(EA, { enabled: false, expectedVersion: 1 }));
  assert.deepEqual([off.enabled, off.version], [false, 2]);
  bad(await as("tr_member_a").listContenders(EA, FILTERS(), null, 5), 403, "trends_disabled");
  bad(await send(EA, "https://www.instagram.com/reel/Cstay02/"), 403, "trends_disabled");
  assert.equal((await one<{ n: number }>(Prisma.sql`select count(*)::int n from studio.studio_trends_contenders where location_id=${EA}`)).n, 1);
  ok(await as("tr_admin_a").setTrendsEnabled(EA, { enabled: true, expectedVersion: 2 }));
  assert.equal(ok(await as("tr_member_a").getContender(EA, first.contenderId)).contender.id, first.contenderId);

  // The env kill switch hides everything even when the row is on.
  setEnv(EB);
  bad(await as("tr_member_a").listContenders(EA, FILTERS(), null, 5), 403, "trends_unavailable");
  bad(await send(EA, "https://www.instagram.com/reel/Cstay03/"), 403, "trends_unavailable");
  const hidden = await as("tr_admin_a").getTrendsInboxAccess(EA);
  assert.deepEqual([hidden?.available, hidden?.enabled, hidden?.settingsVersion], [false, false, 0]);
  setEnv(EA, EB, SA, LIST, FILT);

  // Impersonation: reads work, every write is refused before the database is reached.
  session.userId = "tr_member_a"; session.impersonating = true;
  ok(await inbox.listContenders(EA, FILTERS(), null, 5));
  bad(await send(EA, "https://www.instagram.com/reel/Cstay04/"), 403, "forbidden");
  bad(await inbox.setTrendsEnabled(EA, { enabled: false, expectedVersion: 3 }), 403, "forbidden");
  session.impersonating = false;

  // Enable the other test Locations.
  ok(await as("tr_sub_admin", "substo").setTrendsEnabled(SA, { enabled: true, expectedVersion: 0 }));
  ok(await as("tl_admin").setTrendsEnabled(LIST, { enabled: true, expectedVersion: 0 }));
  ok(await as("tl_admin").setTrendsEnabled(FILT, { enabled: true, expectedVersion: 0 }));
  ok(await as("tr_admin_b").setTrendsEnabled(EB, { enabled: true, expectedVersion: 0 }));
});

// ---- Tenant, realm and membership ------------------------------------------------------------------------------
test("tenant rejection: other Location, other realm, platform admin, removed member", async () => {
  const mine = ok(await send(EA, "https://www.tiktok.com/@tenant.check/video/7000000000000000001"));
  const kinds: Array<[string, string, App, number, string]> = [
    // person, Location, realm, status, code
    ["tr_member_a", EB, "estio", 403, "not_member"], // member of A asks for B
    ["tr_member_b", EA, "estio", 403, "not_member"], // member of B asks for A
    ["tr_dual", EA, "substo", 403, "not_member"], // Substo admin with the same Clerk id, an Estio Location
    ["tr_dual", SA, "estio", 403, "not_member"], // Estio member with the same Clerk id, a Substo Location
    ["tr_sub_member", EA, "substo", 403, "not_member"],
    ["tr_platform", EA, "estio", 403, "not_member"], // platform admin, no membership row
    ["tr_platform", SA, "substo", 403, "not_member"],
    ["nobody_at_all", EA, "estio", 403, "not_member"],
  ];
  for (const [person, loc, app, status, code] of kinds) {
    const label = `${person} on ${loc} as ${app}`;
    const ctx = await as(person, app).getTrendsInboxAccess(loc);
    assert.equal(ctx?.member, false, label);
    bad(await as(person, app).listContenders(loc, FILTERS(), null, 5), status, code);
    bad(await as(person, app).getContender(loc, mine.contenderId), status, code);
    bad(await sendCurrent(loc, "https://www.instagram.com/reel/Ctenant1/"), status, code);
    bad(await as(person, app).decideContender(loc, mine.contenderId, { action: "shortlist", expectedVersion: 1 }), status, code);
    bad(await as(person, app).importContenderLink(loc, mine.contenderId, { expectedVersion: 1 }), status, code);
    bad(await as(person, app).markContendersSeen(loc, [mine.contenderId]), status, code);
    bad(await as(person, app).setTrendsEnabled(loc, { enabled: false, expectedVersion: 1 }), status, code);
  }
  // Nothing was written by any refused call, and a Location B member cannot read A's contender by id.
  assert.equal((await one<{ n: number }>(Prisma.sql`select count(*)::int n from studio.studio_trends_seen where contender_id=${mine.contenderId}::uuid`)).n, 0);
  assert.equal((await one<{ state: string }>(Prisma.sql`select state from studio.studio_trends_reviews where contender_id=${mine.contenderId}::uuid`)).state, "new");
  bad(await as("tr_member_b").getContender(EB, mine.contenderId), 404, "not_found");
  // The same member can use its own Location; the other realm's Location works for the other realm.
  ok(await as("tr_dual", "substo").listContenders(SA, FILTERS(), null, 5));
  assert.equal((await as("tr_dual", "estio").getTrendsInboxAccess(EA))?.member, true);
  // Removed membership: the write fence and the read gate both refuse.
  ok(await as("tr_removed").listContenders(EA, FILTERS(), null, 5));
  await fixtures.$executeRaw`delete from public."UserLocationRole" where "userId"='estio:tr_removed' and "locationId"=${EA}`;
  bad(await as("tr_removed").listContenders(EA, FILTERS(), null, 5), 403, "not_member");
  as("tr_removed");
  bad(await sendCurrent(EA, "https://www.instagram.com/reel/Cremoved/"), 403, "not_member");
  // A member who is not an admin cannot change the switch.
  bad(await as("tr_member_a").setTrendsEnabled(EA, { enabled: false, expectedVersion: 1 }), 403, "admin_required");
});

// ---- Submit through the real phase 1 path ------------------------------------------------------------------------
test("submit: Instagram, TikTok, Facebook and YouTube links, tracking parameters, aliases and duplicates", async () => {
  const sent = async (url: string, extra: Parameters<typeof send>[2] = {}) => ok(await watched(url, () => send(EA, url, extra)));

  // Instagram: tracking stripped, alias forms and a repeated link are one contender with several origins.
  const ig = await sent("https://www.instagram.com/reel/Cabc12/?igsh=track&utm_source=x#frag", { topic: "  Villas ", language: "en", market: "Cyprus" });
  assert.deepEqual([ig.created, ig.state, ig.version], [true, "new", 1]);
  assert.equal(ig.item?.canonicalUrl, "https://www.instagram.com/reel/Cabc12/");
  assert.deepEqual([ig.item?.platform, ig.item?.format, ig.item?.topic, ig.item?.language, ig.item?.market, ig.item?.externalId], ["instagram", "reel", "Villas", "en", "Cyprus", "Cabc12"]);
  assert.equal(ig.item?.createdBy, "Ana Member", "display name from the same realm");
  const igAlias = await sent("https://instagram.com/reels/Cabc12/?utm_campaign=y", { origin: "share" });
  assert.deepEqual([igAlias.contenderId, igAlias.created], [ig.contenderId, false]);
  assert.deepEqual(igAlias.item?.originSummary, { count: 2, latest: "share" });
  const igUser = await sent("https://www.instagram.com/someuser/p/CxyZ_12/?igsh=1");
  assert.equal(igUser.item?.author, "someuser");
  const igProfile = await sent("https://www.instagram.com/someuser/?hl=en");
  assert.deepEqual([igProfile.item?.linkKind, igProfile.item?.canonicalUrl, igProfile.item?.author], ["profile", "https://www.instagram.com/someuser/", "someuser"]);
  assert.notEqual(igProfile.contenderId, igUser.contenderId);

  // The same idempotency key and URL returns the original result and adds nothing. A different URL under it is refused.
  const idem = key();
  const first = await sent("https://www.tiktok.com/@creator.one/video/7123456789012345678?is_from_webapp=1&sender_device=pc", { idempotencyKey: idem });
  assert.equal(first.item?.canonicalUrl, "https://www.tiktok.com/@creator.one/video/7123456789012345678");
  assert.equal(first.item?.author, "creator.one");
  const again = await sent("https://www.tiktok.com/@creator.one/video/7123456789012345678?utm_source=other", { idempotencyKey: idem });
  assert.deepEqual([again.contenderId, again.created, again.item?.originSummary.count], [first.contenderId, true, 1]);
  bad(await send(EA, "https://www.tiktok.com/@creator.one/video/7123456789012345679", { idempotencyKey: idem }), 409, "request_key_reused");
  const other = await sent("https://www.tiktok.com/@creator.one/video/7123456789012345678");
  assert.deepEqual([other.contenderId, other.created], [first.contenderId, false]);
  // A request key used by another member for the same URL is refused too (the actor is part of the key).
  bad(await as("tr_member_a2").submitContender(EA, { url: "https://www.tiktok.com/@creator.one/video/7123456789012345678", origin: "paste", idempotencyKey: idem, destinationLocationId: EA }), 409, "request_key_reused");
  // Short link and profile.
  const tShort = await sent("https://vm.tiktok.com/ZMabcd1/?t=1");
  assert.deepEqual([tShort.item?.linkKind, tShort.item?.externalId, tShort.item?.canonicalUrl], ["short_link", null, "https://vm.tiktok.com/ZMabcd1/"]);
  assert.equal((await sent("https://vm.tiktok.com/ZMabcd1/")).created, false, "a short link without an id matches by canonical URL");
  assert.equal((await sent("https://www.tiktok.com/@creator.one?lang=en")).item?.linkKind, "profile");

  // Facebook.
  const fb = await sent("https://www.facebook.com/page.name/posts/12345abc?ref=share&__tn__=x");
  assert.deepEqual([fb.item?.platform, fb.item?.author, fb.item?.canonicalUrl], ["facebook", "page.name", "https://www.facebook.com/page.name/posts/12345abc"]);
  assert.equal((await sent("https://m.facebook.com/page.name/posts/12345abc")).created, false);
  const fbReel = await sent("https://web.facebook.com/reel/1234567890123?fbclid=zzz");
  assert.deepEqual([fbReel.item?.format, fbReel.item?.canonicalUrl], ["reel", "https://www.facebook.com/reel/1234567890123"]);
  assert.equal((await sent("https://fb.watch/abcd12/")).item?.linkKind, "short_link");

  // YouTube: watch, youtu.be and shorts of one video id are one contender.
  const yt = await sent("https://youtu.be/dQw4w9WgXcQ?si=track&t=5");
  assert.deepEqual([yt.item?.platform, yt.item?.externalId, yt.item?.canonicalUrl], ["youtube", "dQw4w9WgXcQ", "https://www.youtube.com/watch?v=dQw4w9WgXcQ"]);
  assert.deepEqual([(await sent("https://www.youtube.com/watch?v=dQw4w9WgXcQ&utm_source=x&feature=share")).contenderId, (await sent("https://m.youtube.com/watch?v=dQw4w9WgXcQ")).created], [yt.contenderId, false]);
  const short = await sent("https://www.youtube.com/shorts/abcdefghijk?feature=share");
  assert.equal(short.item?.format, "short");
  assert.equal((await sent("https://www.youtube.com/@CreatorName")).item?.linkKind, "profile");

  // Stored origins keep the normalized link only: no tracking parameter anywhere in the new tables.
  const [leaked] = await fixtures.$queryRaw<{ n: number }[]>`select (
    (select count(*) from studio.studio_trends_origins where location_id=${EA} and submitted_url ~* '(utm_|igsh|fbclid|si=|sender_device|is_from_webapp|feature=|__tn__|ref=)') +
    (select count(*) from studio.studio_trends_contender_aliases where location_id=${EA} and alias_url ~* '(utm_|igsh|fbclid|si=|sender_device|is_from_webapp|feature=|__tn__|ref=)') +
    (select count(*) from studio.studio_trends_contenders where location_id=${EA} and canonical_url ~* '(utm_|igsh|fbclid|si=|sender_device|is_from_webapp|feature=|__tn__|ref=)'))::int as n`;
  assert.equal(leaked.n, 0);
  // Every contender has a phase 1 evidence id and manual provenance; every one starts "new" at version 1 with an add event.
  assert.equal((await one<{ n: number }>(Prisma.sql`select count(*)::int n from studio.studio_trends_contenders where location_id=${EA} and (provenance<>'manual_link' or evidence_id is null)`)).n, 0);
  assert.equal((await one<{ n: number }>(Prisma.sql`select count(*)::int n from studio.studio_trends_review_events where location_id=${EA} and action='add'`)).n,
    (await one<{ n: number }>(Prisma.sql`select count(*)::int n from studio.studio_trends_contenders where location_id=${EA}`)).n);
});

test("submit: malformed input and refusals are typed and write nothing", async () => {
  const before = await one<{ n: number }>(Prisma.sql`select count(*)::int n from studio.studio_trends_origins where location_id=${EA}`);
  const cases: Array<[unknown, number, string, string?]> = [
    ["http://www.instagram.com/reel/Cabc12/", 400, "invalid_link", "invalid_url"],
    ["https://user:pw@www.instagram.com/reel/Cabc12/", 400, "invalid_link", "invalid_url"],
    ["https://www.instagram.com:8443/reel/Cabc12/", 400, "invalid_link", "invalid_url"],
    ["https://example.com/reel/Cabc12/", 400, "invalid_link", "unsupported_platform"],
    ["https://www.instagram.com/explore/", 400, "invalid_link", "not_a_post_or_profile"],
    ["https://www.facebook.com/groups/", 400, "invalid_link", "not_a_post_or_profile"],
    ["not a link", 400, "invalid_link", "invalid_url"], [42, 400, "invalid_link", "invalid_url"], [null, 400, "invalid_link", "invalid_url"],
    ["https://www.instagram.com/reel/" + "a".repeat(2100), 400, "invalid_link", "invalid_url"],
  ];
  for (const [url, status, code, reason] of cases) {
    const result = bad(await send(EA, url), status, code);
    assert.equal(result.error.linkReason, reason, String(url).slice(0, 60));
  }
  const good = "https://www.instagram.com/reel/Cinval1/";
  bad(await inbox.submitContender(EA, { url: good, origin: "paste", idempotencyKey: key(), destinationLocationId: EB }), 400, "confirm_destination");
  bad(await inbox.submitContender(EA, { url: good, origin: "paste", idempotencyKey: "not-a-uuid", destinationLocationId: EA }), 400, "invalid_request");
  bad(await inbox.submitContender(EA, { url: good, origin: "email" as never, idempotencyKey: key(), destinationLocationId: EA }), 400, "invalid_request");
  bad(await send(EA, good, { language: "EN" }), 400, "invalid_request");
  bad(await send(EA, good, { topic: "x".repeat(81) }), 400, "invalid_request");
  bad(await send(EA, good, { market: "y".repeat(81) }), 400, "invalid_request");
  // Control characters in a topic are cleaned, not stored.
  const cleaned = ok(await send(EA, "https://www.instagram.com/reel/Cinval2/", { topic: "Pool\u0000\u0007 villas\n" }));
  assert.equal(cleaned.item?.topic, "Pool villas");
  const after = await one<{ n: number }>(Prisma.sql`select count(*)::int n from studio.studio_trends_origins where location_id=${EA}`);
  assert.equal(after.n - before.n, 1, "only the valid submit wrote an origin");
});

test("submit: both editions (Estio and Substo) and a second Location keep their own contenders", async () => {
  const url = "https://www.instagram.com/reel/Cedition1/?igsh=a";
  const estio = ok(await send(EA, url));
  const substo = ok(await as("tr_sub_member", "substo").submitContender(SA, { url, origin: "share", idempotencyKey: key(), destinationLocationId: SA }));
  const estioB = ok(await as("tr_member_b").submitContender(EB, { url, origin: "paste", idempotencyKey: key(), destinationLocationId: EB }));
  assert.equal(new Set([estio.contenderId, substo.contenderId, estioB.contenderId]).size, 3, "the same URL is a separate contender per Location");
  assert.deepEqual([substo.created, estioB.created], [true, true]);
  const rows = await q<{ location_id: string; app: string }>(Prisma.sql`select location_id, app from studio.studio_trends_contenders where id in (${estio.contenderId}::uuid, ${substo.contenderId}::uuid, ${estioB.contenderId}::uuid) order by location_id`);
  assert.deepEqual(rows.map(r => `${r.location_id}:${r.app}`), [`${EB}:estio`, `${EA}:estio`, `${SA}:substo`].sort());
  // Each edition lists only its own Location, and the other's contender id is not found.
  const listedSubsto = ok(await as("tr_sub_member", "substo").listContenders(SA, FILTERS(), null, 50));
  assert.ok(ids(listedSubsto.items).includes(substo.contenderId));
  assert.ok(!ids(listedSubsto.items).includes(estio.contenderId));
  bad(await as("tr_sub_member", "substo").getContender(SA, estio.contenderId), 404, "not_found");
  assert.equal(listedSubsto.items.every(item => item.createdBy === null || !item.createdBy.includes("@")), true);
  // Substo admin sees the switch and can turn it off and on again.
  const ctx = await as("tr_sub_admin", "substo").getTrendsInboxAccess(SA);
  assert.deepEqual([ctx?.isAdmin, ctx?.enabled, ctx?.settingsVersion, ctx?.access.app], [true, true, 1, "substo"]);
  const off = ok(await as("tr_sub_admin", "substo").setTrendsEnabled(SA, { enabled: false, expectedVersion: 1 }));
  bad(await as("tr_sub_member", "substo").listContenders(SA, FILTERS(), null, 5), 403, "trends_disabled");
  ok(await as("tr_sub_admin", "substo").setTrendsEnabled(SA, { enabled: true, expectedVersion: off.version }));
});

// ---- List order, keyset pages, filters, facets -------------------------------------------------------------------
interface Seed { id: string; us: number; platform?: string; author?: string | null; state?: string; topic?: string | null; language?: string | null; market?: string | null; reason?: string | null; kind?: string }
/** Inserts a contender and its review directly, so created_at is exact. `us` is microseconds from the anchor (negative = past). */
async function seed(loc: string, anchor: string, rows: Seed[]) {
  for (const r of rows) {
    const platform = r.platform ?? "instagram";
    await fixtures.$executeRaw`insert into studio.studio_trends_contenders(location_id,id,app,platform,link_kind,external_id,canonical_url,format,author,evidence_id,topic,language,market,created_by_clerk_user_id,created_at,updated_at)
      values (${loc},${r.id}::uuid,'estio',${platform},${r.kind ?? "post"},${"seed" + r.id.slice(-6)},${`https://www.${platform}.com/seed/${r.id}`},'unknown',${r.author ?? null},'ev_seed',${r.topic ?? null},${r.language ?? null},${r.market ?? null},'tl_member',
        ${anchor}::timestamptz + (${String(r.us)}::bigint * interval '1 microsecond'), ${anchor}::timestamptz + (${String(r.us)}::bigint * interval '1 microsecond'))`;
    await fixtures.$executeRaw`insert into studio.studio_trends_reviews(location_id,contender_id,state,version,dismiss_reason) values (${loc},${r.id}::uuid,${r.state ?? "new"},1,${r.reason ?? null})`;
    await fixtures.$executeRaw`insert into studio.studio_trends_origins(location_id,contender_id,origin,request_key,submitted_url,actor) values (${loc},${r.id}::uuid,'paste',gen_random_uuid(),${`https://www.${platform}.com/seed/${r.id}`},'tl_member')`;
  }
}
const D = 86_400_000_000, H = 3_600_000_000;
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

test("list: created_at desc, id desc with ties, keyset pages with no duplicate or gap", async () => {
  const { anchor } = await one<{ anchor: string }>(Prisma.sql`select date_trunc('second', now())::text as anchor`);
  await seed(LIST, anchor, [
    { id: uid(1), us: -100 * D + 500 }, { id: uid(2), us: -100 * D + 500 }, { id: uid(3), us: -100 * D + 500 }, // a three-way tie
    { id: uid(4), us: -100 * D + 499 }, // one microsecond older
    { id: uid(5), us: -101 * D }, { id: uid(6), us: -101 * D }, // a tie
    { id: uid(7), us: -102 * D + 1 },
    { id: uid(8), us: -102 * D }, { id: uid(9), us: -102 * D }, // a tie
  ]);
  const expected = [3, 2, 1, 4, 6, 5, 7, 9, 8].map(uid);
  await watched("list", async () => {
    const all = ok(await as("tl_member").listContenders(LIST, FILTERS(), null, 50));
    assert.deepEqual(ids(all.items), expected);
    assert.equal(all.nextCursor, null);
    assert.equal(all.items[0].createdAt.includes(".0005"), true, `microseconds are kept: ${all.items[0].createdAt}`);
    for (const limit of [1, 2, 3, 4, 8, 9]) {
      const seen: string[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < 20; page++) {
        const result: ReturnType<typeof ok<Awaited<ReturnType<typeof inbox.listContenders>>>> = ok(await as("tl_member").listContenders(LIST, FILTERS(), cursor, limit));
        assert.ok(result.items.length <= limit);
        seen.push(...ids(result.items));
        if (!result.nextCursor) break;
        assert.ok(decodeInboxCursor(result.nextCursor), "the cursor decodes");
        assert.equal(result.items.length, limit, "a full page precedes a next cursor");
        cursor = result.nextCursor;
      }
      assert.deepEqual(seen, expected, `limit ${limit}: no duplicate and no gap`);
    }
    // limit 2 pages exactly, including a microsecond boundary that a millisecond cursor would split wrongly.
    const p1 = ok(await as("tl_member").listContenders(LIST, FILTERS(), null, 2));
    const p2 = ok(await as("tl_member").listContenders(LIST, FILTERS(), p1.nextCursor, 2));
    assert.deepEqual([ids(p1.items), ids(p2.items)], [[uid(3), uid(2)], [uid(1), uid(4)]]);
    // An invalid cursor is the first page; the limit is clamped.
    assert.deepEqual(ids(ok(await as("tl_member").listContenders(LIST, FILTERS(), "garbage!", 2)).items), [uid(3), uid(2)]);
    assert.equal(ok(await as("tl_member").listContenders(LIST, FILTERS(), null, 0)).items.length, 1);
    assert.equal(ok(await as("tl_member").listContenders(LIST, FILTERS(), null, 9999)).items.length, 9);
    assert.equal(ok(await as("tl_member").listContenders(LIST, FILTERS(), null, undefined)).items.length, 9);
  });
});

test("list: every filter, filter combinations, facets and the unseen mark", async () => {
  const { anchor } = await one<{ anchor: string }>(Prisma.sql`select now()::text as anchor`);
  await seed(FILT, anchor, [
    { id: uid(101), us: -2 * H, platform: "instagram", author: "Maker.One", state: "new", topic: "Villas", language: "en", market: "Cyprus" },
    { id: uid(102), us: -3 * D, platform: "tiktok", author: "maker_two", state: "shortlisted", topic: "villas", language: "el", market: "cyprus" },
    { id: uid(103), us: -20 * D, platform: "youtube", author: null, state: "dismissed", reason: "off_topic" },
    { id: uid(104), us: -60 * D, platform: "facebook", author: "Pages_100%", state: "new", topic: "Pool", language: "en-GB", market: "UK" },
    { id: uid(105), us: -1 * H, platform: "instagram", author: "a_b", state: "imported" },
    { id: uid(106), us: -5 * H, platform: "instagram", author: "axb", state: "new" },
  ]);
  const list = async (patch: Partial<InboxFilters>, user = "tl_member") => ids(ok(await as(user).listContenders(FILT, FILTERS(patch), null, 50)).items);
  const want = (...n: number[]) => n.map(uid);
  await watched("filters", async () => {
    // Default state is "new". Order: newest first.
    assert.deepEqual(ids(ok(await as("tl_member").listContenders(FILT, DEFAULT_INBOX_FILTERS, null, 50)).items), want(101, 106, 104));
    assert.deepEqual(await list({}), want(105, 101, 106, 102, 103, 104));
    for (const [state, expected] of [["new", want(101, 106, 104)], ["shortlisted", want(102)], ["dismissed", want(103)], ["imported", want(105)]] as const) {
      assert.deepEqual(await list({ state }), expected, state);
    }
    assert.deepEqual(await list({ platform: "instagram" }), want(105, 101, 106));
    assert.deepEqual(await list({ platform: "youtube" }), want(103));
    // Creator search: case-insensitive, a leading @ is ignored, LIKE wildcards are literal.
    assert.deepEqual(await list({ q: "maker" }), want(101, 102));
    assert.deepEqual(await list({ q: "@MAKER_" }), want(102));
    assert.deepEqual(await list({ q: "a_b" }), want(105), "_ is not a wildcard");
    assert.deepEqual(await list({ q: "100%" }), want(104), "% is not a wildcard");
    assert.deepEqual(await list({ q: "%" }), want(104));
    assert.deepEqual(await list({ q: "back\\slash" }), []);
    assert.deepEqual(await list({ q: "no such creator" }), []);
    // Added within: relative to now().
    assert.deepEqual(await list({ since: "24h" }), want(105, 101, 106));
    assert.deepEqual(await list({ since: "7d" }), want(105, 101, 106, 102));
    assert.deepEqual(await list({ since: "30d" }), want(105, 101, 106, 102, 103));
    // Topic and market match without regard to case; language is exact.
    assert.deepEqual(await list({ topic: "VILLAS" }), want(101, 102));
    assert.deepEqual(await list({ topic: "pool" }), want(104));
    assert.deepEqual(await list({ market: "CYPRUS" }), want(101, 102));
    assert.deepEqual(await list({ language: "en" }), want(101));
    assert.deepEqual(await list({ language: "en-GB" }), want(104));
    assert.deepEqual(await list({ language: "fr" }), []);
    // Combinations.
    assert.deepEqual(await list({ state: "new", platform: "instagram", since: "24h" }), want(101, 106));
    assert.deepEqual(await list({ topic: "villas", language: "el", market: "Cyprus", platform: "tiktok", state: "shortlisted" }), want(102));
    assert.deepEqual(await list({ topic: "villas", platform: "facebook" }), []);
    assert.deepEqual(await list({ q: "maker", since: "24h" }), want(101));
    // Filters and keyset pages together.
    const page1 = ok(await as("tl_member").listContenders(FILT, FILTERS({ platform: "instagram" }), null, 2));
    const page2 = ok(await as("tl_member").listContenders(FILT, FILTERS({ platform: "instagram" }), page1.nextCursor, 2));
    assert.deepEqual([ids(page1.items), ids(page2.items), page2.nextCursor], [want(105, 101), want(106), null]);
    // Facets: distinct values for the whole Location, never filtered, never invented.
    const facets: InboxFacets = ok(await as("tl_member").listContenders(FILT, FILTERS({ platform: "tiktok" }), null, 1)).facets;
    assert.deepEqual(facets, { topics: ["Pool", "Villas", "villas"], languages: ["el", "en", "en-GB"], markets: ["Cyprus", "UK", "cyprus"], platforms: ["facebook", "instagram", "tiktok", "youtube"] });
    // Items carry the review fields and the seen flag of the signed-in member only.
    const items = ok(await as("tl_member").listContenders(FILT, FILTERS(), null, 50)).items;
    assert.equal(items.every(item => item.seen === false), true);
    const dismissed = items.find(item => item.id === uid(103))!;
    assert.deepEqual([dismissed.review.state, dismissed.review.version, dismissed.review.dismissReason, dismissed.review.sourceAvailable, dismissed.author], ["dismissed", 1, "off_topic", false, null]);
    assert.equal(dismissed.originSummary.count, 1);
    // A Location with no contenders returns empty lists and empty facets.
    const empty = ok(await as("tr_member_b").listContenders(EB, FILTERS({ platform: "youtube" }), null, 5));
    assert.deepEqual(empty.items, []);
    assert.deepEqual(empty.facets.topics, []);
  });
});

// ---- Detail and seen ------------------------------------------------------------------------------------------------
test("detail: origins and events with display names; unknown and foreign ids are not found", async () => {
  const sub = ok(await send(EA, "https://www.instagram.com/reel/Cdetail1/?igsh=1"));
  ok(await as("tr_member_a2").submitContender(EA, { url: "https://www.instagram.com/reel/Cdetail1/", origin: "share", idempotencyKey: key(), destinationLocationId: EA }));
  ok(await as("tr_member_a").decideContender(EA, sub.contenderId, { action: "shortlist", expectedVersion: 1 }));
  const detail = ok(await watched("detail", () => as("tr_admin_a").getContender(EA, sub.contenderId))).contender;
  assert.equal(detail.id, sub.contenderId);
  assert.deepEqual(detail.origins.map(o => [o.origin, o.actorName]), [["paste", "Ana Member"], ["share", null]], "origins oldest first; an email-like name is hidden");
  assert.deepEqual(detail.events.map(e => [e.action, e.fromState, e.toState, e.actorName]), [["shortlist", "new", "shortlisted", "Ana Member"], ["add", null, "new", "Ana Member"]], "events newest first");
  assert.deepEqual([detail.review.state, detail.review.version, detail.review.decidedBy, detail.originSummary], ["shortlisted", 2, "Ana Member", { count: 2, latest: "share" }]);
  assert.equal(JSON.stringify(detail).includes("@"), false, "no email address anywhere in the detail");
  bad(await as("tr_member_a").getContender(EA, randomUUID()), 404, "not_found");
  bad(await as("tr_member_a").getContender(EA, "not-a-uuid"), 404, "not_found");
  const other = ok(await as("tr_member_b").submitContender(EB, { url: "https://www.instagram.com/reel/Cdetail9/", origin: "paste", idempotencyKey: key(), destinationLocationId: EB }));
  bad(await as("tr_member_a").getContender(EA, other.contenderId), 404, "not_found");
});

test("seen: per member, never changes the decision, ignores other Locations, bounded", async () => {
  const a = ok(await send(EA, "https://www.tiktok.com/@seen.one/video/7300000000000000001"));
  const b = ok(await send(EA, "https://www.tiktok.com/@seen.two/video/7300000000000000002"));
  const foreign = ok(await as("tr_member_b").submitContender(EB, { url: "https://www.tiktok.com/@seen.far/video/7300000000000000003", origin: "paste", idempotencyKey: key(), destinationLocationId: EB }));
  const stateBefore = await one<{ state: string; version: number }>(Prisma.sql`select state, version::int from studio.studio_trends_reviews where contender_id=${a.contenderId}::uuid`);
  const marked = ok(await watched("seen", () => as("tr_member_a").markContendersSeen(EA, [a.contenderId, a.contenderId.toUpperCase(), b.contenderId, foreign.contenderId, randomUUID()])));
  assert.equal(marked.marked, 2, "duplicates collapse; other Locations and unknown ids are ignored");
  const mine = ok(await as("tr_member_a").listContenders(EA, FILTERS(), null, 50)).items;
  const theirs = ok(await as("tr_member_a2").listContenders(EA, FILTERS(), null, 50)).items;
  assert.deepEqual([mine.find(i => i.id === a.contenderId)?.seen, mine.find(i => i.id === b.contenderId)?.seen], [true, true]);
  assert.deepEqual([theirs.find(i => i.id === a.contenderId)?.seen, theirs.find(i => i.id === b.contenderId)?.seen], [false, false], "seen is per member");
  assert.equal(ok(await as("tr_member_a2").getContender(EA, a.contenderId)).contender.seen, false);
  assert.deepEqual(await one(Prisma.sql`select state, version::int from studio.studio_trends_reviews where contender_id=${a.contenderId}::uuid`), stateBefore);
  assert.equal((await one<{ n: number }>(Prisma.sql`select count(*)::int n from studio.studio_trends_seen where contender_id=${foreign.contenderId}::uuid`)).n, 0);
  assert.equal(ok(await as("tr_member_a").markContendersSeen(EA, [a.contenderId])).marked, 1, "marking again is allowed");
  assert.equal(ok(await as("tr_member_a").markContendersSeen(EA, [])).marked, 0);
  bad(await as("tr_member_a").markContendersSeen(EA, ["nope"]), 400, "invalid_request");
  bad(await as("tr_member_a").markContendersSeen(EA, Array.from({ length: 101 }, () => randomUUID())), 400, "invalid_request");
  assert.equal(ok(await as("tr_member_a").markContendersSeen(EA, Array.from({ length: 100 }, () => randomUUID()))).marked, 0);
});

// ---- Decide, undo, conflict ------------------------------------------------------------------------------------
test("decide: shortlist, dismiss with a reason, undo, stale version and illegal moves return the current state", async () => {
  const c = ok(await send(EA, "https://www.facebook.com/decide.page/posts/998877aa"));
  const id = c.contenderId;
  await watched("decide", async () => {
    const s = ok(await as("tr_member_a").decideContender(EA, id, { action: "shortlist", expectedVersion: 1 }));
    assert.deepEqual([s.state, s.version, s.item?.review.state, s.item?.review.version, s.item?.review.decidedBy], ["shortlisted", 2, "shortlisted", 2, "Ana Member"]);
    const d = ok(await as("tr_member_a2").decideContender(EA, id, { action: "dismiss", expectedVersion: 2, reason: "off_topic" }));
    assert.deepEqual([d.state, d.version, d.item?.review.dismissReason], ["dismissed", 3, "off_topic"]);
    // Undo returns to the state before the dismissal, and clears the reason.
    const u = ok(await as("tr_member_a").decideContender(EA, id, { action: "restore", expectedVersion: 3 }));
    assert.deepEqual([u.state, u.version, u.item?.review.dismissReason], ["shortlisted", 4, null]);
    // A stale client (still at version 2) gets the 409 path with the current state, and nothing changes.
    const stale = bad(await as("tr_member_a2").decideContender(EA, id, { action: "dismiss", expectedVersion: 2 }), 409, "conflict");
    assert.deepEqual(stale.error.current, { state: "shortlisted", version: 4 });
    // An illegal move at the right version also returns the current state.
    const illegal = bad(await as("tr_member_a").decideContender(EA, id, { action: "shortlist", expectedVersion: 4 }), 409, "conflict");
    assert.deepEqual(illegal.error.current, { state: "shortlisted", version: 4 });
    // Dismiss, then shortlist from dismissed, then undo twice walks back through previous_state.
    ok(await as("tr_member_a").decideContender(EA, id, { action: "dismiss", expectedVersion: 4, reason: "other" }));
    ok(await as("tr_member_a").decideContender(EA, id, { action: "shortlist", expectedVersion: 5 }));
    assert.equal(ok(await as("tr_member_a").decideContender(EA, id, { action: "restore", expectedVersion: 6 })).state, "dismissed");
    assert.equal(ok(await as("tr_member_a").decideContender(EA, id, { action: "restore", expectedVersion: 7 })).state, "shortlisted");
    // Restore from "new" is not legal. A fresh contender cannot be undone.
    const fresh = ok(await send(EA, "https://www.facebook.com/decide.page/posts/998877ab"));
    const noUndo = bad(await as("tr_member_a").decideContender(EA, fresh.contenderId, { action: "restore", expectedVersion: 1 }), 409, "conflict");
    assert.deepEqual(noUndo.error.current, { state: "new", version: 1 });
    // Bad input and missing ids.
    bad(await as("tr_member_a").decideContender(EA, id, { action: "dismiss", expectedVersion: 8, reason: "spam" }), 400, "invalid_request");
    bad(await as("tr_member_a").decideContender(EA, id, { action: "shortlist", expectedVersion: 8, reason: "off_topic" }), 400, "invalid_request");
    bad(await as("tr_member_a").decideContender(EA, id, { action: "delete" as never, expectedVersion: 8 }), 400, "invalid_request");
    bad(await as("tr_member_a").decideContender(EA, id, { action: "dismiss", expectedVersion: 0 }), 400, "invalid_request");
    bad(await as("tr_member_a").decideContender(EA, randomUUID(), { action: "dismiss", expectedVersion: 1 }), 404, "not_found");
    bad(await as("tr_member_a").decideContender(EA, "not-a-uuid", { action: "dismiss", expectedVersion: 1 }), 404, "not_found");
    // Another Location's contender is not found, and is untouched.
    const foreign = ok(await as("tr_member_b").submitContender(EB, { url: "https://www.facebook.com/decide.far/posts/998877ac", origin: "paste", idempotencyKey: key(), destinationLocationId: EB }));
    bad(await as("tr_member_a").decideContender(EA, foreign.contenderId, { action: "dismiss", expectedVersion: 1 }), 404, "not_found");
    assert.equal((await one<{ state: string }>(Prisma.sql`select state from studio.studio_trends_reviews where contender_id=${foreign.contenderId}::uuid`)).state, "new");
  });
  const events = await q<{ action: string; to_state: string; reason: string | null }>(Prisma.sql`select action, to_state, reason from studio.studio_trends_review_events where contender_id=${id}::uuid order by id`);
  assert.deepEqual(events.map(e => e.action), ["add", "shortlist", "dismiss", "restore", "dismiss", "shortlist", "restore", "restore"]);
  assert.equal(events[2].reason, "off_topic");
});

// ---- Import --------------------------------------------------------------------------------------------------------
test("import: new, reused, archived, binned; a second click returns the same source; no job is created", async () => {
  const base = await one<{ jobs: number }>(Prisma.sql`select count(*)::int as jobs from studio.studio_jobs`);
  // 1. A new post becomes one link-only reference. Exactly one record, no job.
  const post = ok(await send(EA, "https://www.instagram.com/reel/Cimp001/?igsh=x", { topic: "Villas" }));
  const imported = ok(await watched("import new", () => as("tr_member_a").importContenderLink(EA, post.contenderId, { expectedVersion: 1 }), 1));
  assert.deepEqual([imported.reused, imported.state, imported.version, imported.item?.review.state, imported.item?.review.sourceRecordId], [false, "imported", 2, "imported", imported.recordId]);
  assert.deepEqual([imported.item?.review.sourceAvailable, imported.item?.review.sourceArchived], [true, false]);
  const record = await one<{ kind: string; title: string; payload: Record<string, unknown>; version: number }>(Prisma.sql`select kind, title, payload, version::int from studio.studio_records where location_id=${EA} and id=${imported.recordId}::uuid`);
  assert.equal(record.kind, "reference");
  assert.equal(record.title, "Instagram link");
  assert.deepEqual(record.payload, {
    url: "https://www.instagram.com/reel/Cimp001/", platform: "instagram", format: "reel", trendsFormat: "reel", summaryStatus: "not_generated", linkOnly: true,
    trendsContenderId: post.contenderId, importEvidence: { origin: "studio_trends", enrichmentStatus: "link_only" },
  });
  // 2. A second click (stale or current version) returns the same source and changes nothing.
  for (const expectedVersion of [1, 2, 99]) {
    const again = ok(await watched("import again", () => as("tr_member_a2").importContenderLink(EA, post.contenderId, { expectedVersion })));
    assert.deepEqual([again.recordId, again.reused, again.state, again.version], [imported.recordId, true, "imported", 2]);
  }
  // The imported state is final for decisions.
  const final = bad(await as("tr_member_a").decideContender(EA, post.contenderId, { action: "dismiss", expectedVersion: 2 }), 409, "conflict");
  assert.deepEqual(final.error.current, { state: "imported", version: 2 });
  // 3. A stale version on a contender that is not imported yet is a conflict with the current state.
  const next = ok(await send(EA, "https://www.instagram.com/reel/Cimp002/"));
  ok(await as("tr_member_a").decideContender(EA, next.contenderId, { action: "shortlist", expectedVersion: 1 }));
  const conflict = bad(await watched("import stale", () => as("tr_member_a").importContenderLink(EA, next.contenderId, { expectedVersion: 1 })), 409, "conflict");
  assert.deepEqual(conflict.error.current, { state: "shortlisted", version: 2 });
  const fromShort = ok(await watched("import shortlisted", () => as("tr_member_a").importContenderLink(EA, next.contenderId, { expectedVersion: 2 }), 1));
  assert.equal(fromShort.reused, false);
  // Import from dismissed is allowed too.
  const dismissed = ok(await send(EA, "https://www.tiktok.com/@imp.three/video/7400000000000000003"));
  ok(await as("tr_member_a").decideContender(EA, dismissed.contenderId, { action: "dismiss", expectedVersion: 1, reason: "other" }));
  const fromDismissed = ok(await watched("import dismissed", () => as("tr_member_a").importContenderLink(EA, dismissed.contenderId, { expectedVersion: 2 }), 1));
  assert.equal(fromDismissed.item?.review.dismissReason, null);
  assert.equal((await one<{ format: string }>(Prisma.sql`select payload->>'format' as format from studio.studio_records where id=${fromDismissed.recordId}::uuid`)).format, "post");

  // 4. A profile becomes a channel with the Library's "channel" format.
  const profile = ok(await send(EA, "https://www.instagram.com/impprofile/"));
  const channel = ok(await watched("import profile", () => as("tr_member_a").importContenderLink(EA, profile.contenderId, { expectedVersion: 1 }), 1));
  const channelRow = await one<{ kind: string; title: string; payload: Record<string, unknown> }>(Prisma.sql`select kind, title, payload from studio.studio_records where id=${channel.recordId}::uuid`);
  assert.deepEqual([channelRow.kind, channelRow.title, channelRow.payload.format, channelRow.payload.channelName, channelRow.payload.trendsFormat], ["channel", "impprofile on Instagram", "channel", "impprofile", "unknown"]);

  // 5. An existing Library source with the same URL is reused and not modified (and an edited one stays edited).
  const existing = randomUUID();
  await fixtures.$executeRaw`select studio.studio_save_record(${EA}, ${existing}::uuid, 'reference', 'Edited by hand', ${JSON.stringify({ url: "https://www.instagram.com/p/Cexist1/", note: "mine" })}::jsonb, 0, 'tr_admin_a')`;
  await fixtures.$executeRaw`update studio.studio_records set created_at=now()-interval '3 days', updated_at=now()-interval '2 days' where id=${existing}::uuid`;
  const snap = () => one<{ row: unknown }>(Prisma.sql`select to_jsonb(r) as row from studio.studio_records r where id=${existing}::uuid`);
  const before = await snap();
  const dup = ok(await send(EA, "https://www.instagram.com/p/Cexist1/?utm_source=a"));
  const reused = ok(await watched("import existing", () => as("tr_member_a").importContenderLink(EA, dup.contenderId, { expectedVersion: 1 })));
  assert.deepEqual([reused.recordId, reused.reused, reused.state], [existing, true, "imported"]);
  assert.deepEqual(await snap(), before, "the existing source is untouched");

  // 6. Archived source: reused and stays archived. The item reports it.
  const archivedId = randomUUID();
  await fixtures.$executeRaw`select studio.studio_save_record(${EA}, ${archivedId}::uuid, 'reference', 'Archived one', ${JSON.stringify({ url: "https://www.instagram.com/p/Carch01/", archived: true })}::jsonb, 0, 'tr_admin_a')`;
  const archivedBefore = await one<{ row: unknown }>(Prisma.sql`select to_jsonb(r) as row from studio.studio_records r where id=${archivedId}::uuid`);
  const arch = ok(await send(EA, "https://www.instagram.com/p/Carch01/"));
  const archived = ok(await watched("import archived", () => as("tr_member_a").importContenderLink(EA, arch.contenderId, { expectedVersion: 1 })));
  assert.deepEqual([archived.recordId, archived.reused, archived.item?.review.sourceArchived, archived.item?.review.sourceAvailable], [archivedId, true, true, true]);
  assert.deepEqual(await one<{ row: unknown }>(Prisma.sql`select to_jsonb(r) as row from studio.studio_records r where id=${archivedId}::uuid`), archivedBefore);

  // 7. A binned source is not reused: a new source is created, and the binned one stays binned.
  const binnedId = randomUUID();
  await fixtures.$executeRaw`select studio.studio_save_record(${EA}, ${binnedId}::uuid, 'reference', 'Binned one', ${JSON.stringify({ url: "https://www.instagram.com/p/Cbin001/" })}::jsonb, 0, 'tr_admin_a')`;
  await fixtures.$executeRaw`update studio.studio_records set deleted_at=now()-interval '1 day' where id=${binnedId}::uuid`;
  const bin = ok(await send(EA, "https://www.instagram.com/p/Cbin001/"));
  const fresh = ok(await watched("import binned", () => as("tr_member_a").importContenderLink(EA, bin.contenderId, { expectedVersion: 1 }), 1));
  assert.deepEqual([fresh.reused, fresh.recordId === binnedId], [false, false]);
  assert.equal((await one<{ binned: boolean }>(Prisma.sql`select deleted_at is not null as binned from studio.studio_records where id=${binnedId}::uuid`)).binned, true);

  // 8. A source that is binned AFTER import leaves the review "imported" and unavailable; the next import creates a new source.
  await fixtures.$executeRaw`update studio.studio_records set deleted_at=now() where id=${fresh.recordId}::uuid`;
  const stale = ok(await as("tr_member_a").getContender(EA, bin.contenderId)).contender;
  assert.deepEqual([stale.review.state, stale.review.sourceAvailable], ["imported", false]);
  const again = ok(await watched("import after bin", () => as("tr_member_a").importContenderLink(EA, bin.contenderId, { expectedVersion: stale.review.version }), 1));
  assert.deepEqual([again.reused, again.recordId === fresh.recordId, again.state, again.version], [false, false, "imported", stale.review.version + 1]);

  // 9. A YouTube contender matches a Library source by video id, whatever the URL form.
  const yt = randomUUID();
  await fixtures.$executeRaw`select studio.studio_save_record(${EA}, ${yt}::uuid, 'reference', 'Old YouTube', ${JSON.stringify({ url: "https://youtu.be/abcDEF12345?t=3" })}::jsonb, 0, 'tr_admin_a')`;
  const ytc = ok(await send(EA, "https://www.youtube.com/watch?v=abcDEF12345&feature=share"));
  const ytImport = ok(await watched("import youtube", () => as("tr_member_a").importContenderLink(EA, ytc.contenderId, { expectedVersion: 1 })));
  assert.deepEqual([ytImport.recordId, ytImport.reused], [yt, true]);
  const ytNew = ok(await send(EA, "https://www.youtube.com/shorts/zzzzzzzzzzz"));
  const ytNewImport = ok(await watched("import youtube new", () => as("tr_member_a").importContenderLink(EA, ytNew.contenderId, { expectedVersion: 1 }), 1));
  assert.equal((await one<{ f: string }>(Prisma.sql`select payload->>'format' as f from studio.studio_records where id=${ytNewImport.recordId}::uuid`)).f, "short");
  const ytWatch = ok(await send(EA, "https://www.youtube.com/watch?v=yyyyyyyyyyy"));
  const ytWatchImport = ok(await watched("import youtube watch", () => as("tr_member_a").importContenderLink(EA, ytWatch.contenderId, { expectedVersion: 1 }), 1));
  assert.equal((await one<{ f: string }>(Prisma.sql`select payload->>'format' as f from studio.studio_records where id=${ytWatchImport.recordId}::uuid`)).f, "video");

  // 10. A source in another Location with the same URL is never reused. Foreign and unknown ids are refused.
  const otherLoc = ok(await as("tr_member_b").submitContender(EB, { url: "https://www.instagram.com/p/Cexist1/", origin: "paste", idempotencyKey: key(), destinationLocationId: EB }));
  const importedB = ok(await as("tr_member_b").importContenderLink(EB, otherLoc.contenderId, { expectedVersion: 1 }));
  assert.notEqual(importedB.recordId, existing);
  bad(await as("tr_member_a").importContenderLink(EA, otherLoc.contenderId, { expectedVersion: 1 }), 404, "not_found");
  bad(await as("tr_member_a").importContenderLink(EA, randomUUID(), { expectedVersion: 1 }), 404, "not_found");
  bad(await as("tr_member_a").importContenderLink(EA, "not-a-uuid", { expectedVersion: 1 }), 404, "not_found");
  const unversioned = ok(await send(EA, "https://www.instagram.com/p/Cimp0v0/"));
  bad(await as("tr_member_a").importContenderLink(EA, unversioned.contenderId, { expectedVersion: 0 }), 400, "invalid_request");
});

test("import: purging the source keeps the review; no studio_jobs row was created by any Trends action", async () => {
  const c = ok(await send(EA, "https://www.instagram.com/reel/Cpurge01/"));
  const imp = ok(await as("tr_member_a").importContenderLink(EA, c.contenderId, { expectedVersion: 1 }));
  await fixtures.$executeRaw`delete from studio.studio_records where location_id=${EA} and id=${imp.recordId}::uuid`;
  const row = ok(await as("tr_member_a").getContender(EA, c.contenderId)).contender;
  assert.deepEqual([row.review.state, row.review.sourceRecordId, row.review.sourceAvailable], ["imported", null, false]);
  const again = ok(await watched("import after purge", () => as("tr_member_a").importContenderLink(EA, c.contenderId, { expectedVersion: row.review.version }), 1));
  assert.equal(again.reused, false);
  const jobs = await one<{ n: number }>(Prisma.sql`select count(*)::int n from studio.studio_jobs`);
  assert.equal(jobs.n, 0, "the disposable cluster has no job: nothing in Trends created one");
});
