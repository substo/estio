/**
 * Studio Trends phase 5 (subtask 2) against the DISPOSABLE PostgreSQL 17 cluster of scripts/test-studio-trends-devices.sh, as the real
 * estio_app role: companion negotiation, the profile trigger and Send to Trends through the real route handler, store, Phase 1 authority and
 * shared intake. Synthetic Locations and people. No network, no providers, no real devices.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../db";
import { prismaActorSource } from "../actor";
import { createTrendsAuthority } from "../authority";
import { combinedOptInSource, envOptInSource, studioOptInSource } from "../opt-in";
import { buildGrantInput, type DeviceFailure } from "./policy";
import { createDeviceShareRouteHandlers } from "./route-handlers";
import { createTrendsShareService } from "./share";
import { createDeviceStore, type Principal, type StoreResult } from "./store";
import { DEVICE_SWITCH_NAMES } from "./switches";

const url = process.env.STUDIO_TEST_DATABASE_URL;
const fixtureUrl = process.env.STUDIO_TEST_FIXTURE_DATABASE_URL;
function localUrl(raw: string, role: string) {
  const local = new URL(raw);
  assert.equal(local.username, role);
  assert.equal(local.hostname, "localhost");
  assert.equal(local.port, process.env.STUDIO_TEST_PORT);
  assert.equal(local.pathname, "/devices_service");
  assert.match(local.searchParams.get("host") ?? "", /^\/.*\/estio-trends-devices\.[^/]+\/socket$/);
  assert.equal(process.env.DATABASE_URL, url);
  assert.equal(process.env.DIRECT_URL, url);
  assert.equal(process.env.LC_ALL, "C");
  return raw;
}
const client = url ? new PrismaClient({ datasources: { db: { url: localUrl(fixtureUrl!, "studio_test") } } }) : null;
const runtimeClient = url ? new PrismaClient({ datasources: { db: { url: localUrl(url, "estio_app") } } }) : null;
const dbTest = url ? test : test.skip;

const DEV = (n: string) => `d0000000-0000-4000-8000-0000000000${n}`;
const HASH: Record<string, string> = { "01": "1".repeat(64), "02": "2".repeat(64), "03": "3".repeat(64), "05": "5".repeat(64), "06": "6".repeat(64), "09": "9".repeat(64), "10": "a".repeat(64) };
const EST: Principal = { app: "estio", locationId: "dv-est-a", userId: "dv_owner" };
const NOW = new Date();
const ON: Record<string, string | undefined> = { [DEVICE_SWITCH_NAMES.devices]: "1", [DEVICE_SWITCH_NAMES.locations]: "dv-est-a,dv-est-b", [DEVICE_SWITCH_NAMES.local_browser_read]: "1" };
const GOOD_REPORT = (profileId = "11111111-1111-4111-8111-111111111111", protocolVersion = 1) =>
  JSON.stringify({ trendsBrowser: { protocolVersion, operations: ["local_browser_share", "local_browser_read"], profile: "ready", profileId } });

const db = () => createStudioDb(runtimeClient!);
const store = (env: Record<string, string | undefined> = ON, minCompanionProtocol?: number) => createDeviceStore({ db: db(), env, minCompanionProtocol });
const input = (operation: "local_browser_share" | "local_browser_read", requests = 100, platforms: Array<"youtube" | "instagram" | "tiktok" | "facebook"> = ["youtube", "instagram"]) => {
  const built = buildGrantInput({ operation, deviceKind: "mac_companion", platforms, limits: { bytes: 1_000_000, seconds: 3600, requests } }, NOW);
  if (!built.ok) throw new Error(JSON.stringify(built));
  return built.input;
};
function good<T>(result: StoreResult<T>): T { assert.ok(result.ok, JSON.stringify(result)); return (result as { ok: true; data: T }).data; }
function denied(result: StoreResult<unknown>, code: DeviceFailure["code"]) {
  assert.equal(result.ok, false, `expected ${code}`);
  if (!result.ok) assert.equal(result.error.code, code);
}
const sql = (text: string) => client!.$executeRawUnsafe(text);
const rows = <T>(text: string) => client!.$queryRawUnsafe<T[]>(text);
const fresh = () => sql(`update studio.studio_devices set seen_at = clock_timestamp() where location_id like 'dv-%' and revoked_at is null`);
const setReport = (mac: string, report: string) => sql(`update studio.studio_devices set report = '${report}'::jsonb, seen_at = clock_timestamp() where id = '${DEV(mac)}'`);
const counts = async () => (await rows<{ records: number; jobs: number; contenders: number; origins: number }>(`select
  (select count(*)::int from studio.studio_records) as records, (select count(*)::int from studio.studio_jobs) as jobs,
  (select count(*)::int from studio.studio_trends_contenders) as contenders, (select count(*)::int from studio.studio_trends_origins) as origins`))[0];

// The real Phase 1 authority and shared intake. Only the opt-in environment is set here.
const optInEnv: Record<string, string | undefined> = { STUDIO_TRENDS_ENABLED: "1", STUDIO_TRENDS_LOCATION_IDS: "dv-est-a,dv-est-b" };
let service: ReturnType<typeof createTrendsShareService>;
let handlers: ReturnType<typeof createDeviceShareRouteHandlers>;
const tokens = new Map<string, string>();
const bearer = (mac: string) => { const token = `studio_device_${mac}`; tokens.set(token, mac); return token; };
const post = (mac: string, body: unknown) => handlers.share(new Request("https://estio.co/api/studio/device/trends-share", {
  method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${bearer(mac)}` }, body: JSON.stringify(body) }));
const reply = async (response: Response) => ({ status: response.status, body: await response.json() as Record<string, unknown> });
const YT = (id: string) => `https://www.youtube.com/watch?v=${id}`;

before(async () => {
  if (!client) return;
  const [marker] = await client.$queryRaw<Array<{ port: number }>>`select port from public.estio_disposable_marker`;
  assert.equal(marker?.port, Number(process.env.STUDIO_TEST_PORT));
  const [runtime] = await runtimeClient!.$queryRaw<Array<{ role: string }>>`select current_user::text as role`;
  assert.equal(runtime.role, "estio_app");
  const actors = prismaActorSource(runtimeClient as never, db());
  const envOptIn = envOptInSource(optInEnv);
  const authority = createTrendsAuthority({ actors, connections: { load: async () => null }, optIn: combinedOptInSource(envOptIn, studioOptInSource(db())) });
  service = createTrendsShareService({ store: store(), authority, env: ON });
  handlers = createDeviceShareRouteHandlers({
    service,
    authority: {
      // What deviceAuthority does, without Clerk: the bearer names a device, the database says whether it is live.
      async authenticate(request) {
        const mac = tokens.get(request.headers.get("authorization")?.replace("Bearer ", "") ?? "");
        if (!mac) return null;
        const row = (await rows<{ location_id: string; app: "estio" | "substo" }>(`select location_id, app from studio.studio_devices where token_hash = '${HASH[mac]}' and revoked_at is null`))[0];
        return row ? { app: row.app, locationId: row.location_id, tokenHash: HASH[mac] } : null;
      },
    },
  });
  await fresh();
});
after(async () => { await Promise.all([client?.$disconnect(), runtimeClient?.$disconnect()]); });

dbTest("Send to Trends adds one contender with origin mac_browser, and creates no source, job or fetch", async () => {
  const s = store();
  const grant = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: DEV("01"), connectionId: null, grant: input("local_browser_share") })).grant;
  const before = await counts();
  const first = await reply(await post("01", { url: `${YT("abcdefghijk")}&utm_source=x&si=track#t=3`, requestKey: randomUUID() }));
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.created, true);
  assert.equal(first.body.state, "new");
  const after = await counts();
  assert.equal(after.contenders - before.contenders, 1, "one contender");
  assert.equal(after.origins - before.origins, 1);
  assert.equal(after.records, before.records, "zero source records");
  assert.equal(after.jobs, before.jobs, "zero jobs");
  const [stored] = await rows<{ location_id: string; canonical_url: string; origin: string; device_id: string; actor: string; submitted_url: string; created_by: string }>(`
    select c.location_id, c.canonical_url, o.origin, o.device_id::text, o.actor, o.submitted_url, c.created_by_clerk_user_id as created_by
    from studio.studio_trends_contenders c join studio.studio_trends_origins o on o.location_id = c.location_id and o.contender_id = c.id
    where c.id = '${first.body.contenderId}'`);
  assert.deepEqual(stored, { location_id: "dv-est-a", canonical_url: YT("abcdefghijk"), origin: "mac_browser", device_id: DEV("01"), actor: "dv_owner", submitted_url: YT("abcdefghijk"), created_by: "dv_owner" });
  assert.equal(JSON.stringify(stored).includes("utm_source"), false, "tracking parameters are not stored");
  assert.equal(grant.operation, "local_browser_share");
});

dbTest("a duplicate share reuses the contender, and a replayed request key changes nothing", async () => {
  const key = randomUUID();
  const again = await reply(await post("01", { url: `${YT("abcdefghijk")}&feature=share`, requestKey: key }));
  assert.equal(again.status, 200);
  assert.equal(again.body.created, false, "the contender already existed");
  const before = await counts();
  const replay = await reply(await post("01", { url: `${YT("abcdefghijk")}&feature=share`, requestKey: key }));
  assert.equal(replay.status, 200);
  assert.equal(replay.body.contenderId, again.body.contenderId);
  const after = await counts();
  assert.deepEqual({ ...after }, { ...before }, "a replay adds nothing");
  const origins = await rows<{ n: number }>(`select count(*)::int as n from studio.studio_trends_origins where contender_id = '${again.body.contenderId}' and origin = 'mac_browser'`);
  assert.equal(origins[0].n, 2, "two shares of one post: one contender, two origins");
  const contenders = await rows<{ n: number }>(`select count(*)::int as n from studio.studio_trends_contenders where canonical_url = '${YT("abcdefghijk")}'`);
  assert.equal(contenders[0].n, 1);
});

dbTest("a Location, app or account in the body is ignored: the grant decides", async () => {
  const before = await counts();
  const sent = await reply(await post("01", { url: YT("bodyignore1"), requestKey: randomUUID(), locationId: "dv-est-b", app: "substo", userId: "dv_owner_b", grantId: randomUUID() }));
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const [row] = await rows<{ location_id: string; app: string }>(`select location_id, app from studio.studio_trends_contenders where id = '${sent.body.contenderId}'`);
  assert.deepEqual(row, { location_id: "dv-est-a", app: "estio" });
  assert.equal((await rows<{ n: number }>(`select count(*)::int as n from studio.studio_trends_contenders where location_id = 'dv-est-b'`))[0].n, 0);
  assert.equal((await counts()).contenders - before.contenders, 1);
});

dbTest("a wrong device, a device in another Location and an unknown token get no grant", async () => {
  const before = await counts();
  const adminMac = await reply(await post("02", { url: YT("wrongdev111"), requestKey: randomUUID() }));
  assert.deepEqual([adminMac.status, adminMac.body.reason], [404, "grant_not_found"], "a Mac with no grant");
  const otherLocation = await reply(await post("03", { url: YT("wrongdev222"), requestKey: randomUUID() }));
  assert.deepEqual([otherLocation.status, otherLocation.body.reason], [404, "grant_not_found"], "a Mac of another Location, even with the first Mac's grant elsewhere");
  const unknown = await handlers.share(new Request("https://estio.co/api/studio/device/trends-share", { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer studio_device_unknown" }, body: JSON.stringify({ url: YT("wrongdev333"), requestKey: randomUUID() }) }));
  assert.equal(unknown.status, 401);
  // The store itself refuses a token that names no live device.
  const direct = await store().shareGrant({ tokenHash: "0".repeat(64), app: "estio" });
  denied(direct, "device_unauthorized");
  denied(await store().shareGrant({ tokenHash: HASH["01"], app: "substo" }), "device_unauthorized");
  assert.deepEqual(await counts(), before);
});

dbTest("credentials in the URL, unsafe destinations and unsupported links are refused, and nothing is stored", async () => {
  const before = await counts();
  for (const [bad, linkReason] of [
    ["https://user:pass@www.youtube.com/watch?v=credential1", "invalid_url"], ["http://www.youtube.com/watch?v=plainhttp11", "invalid_url"],
    ["https://169.254.169.254/latest/meta-data", "unsupported_platform"], ["https://localhost/watch?v=localhost11", "unsupported_platform"],
    ["https://www.youtube.com/", "not_a_post_or_profile"],
  ] as const) {
    const result = await reply(await post("01", { url: bad, requestKey: randomUUID() }));
    assert.equal(result.status, 400, bad);
    assert.equal(result.body.reason, "invalid_link");
    assert.deepEqual(result.body.detail, { linkReason });
  }
  assert.deepEqual(await counts(), before);
});

dbTest("a platform outside the grant is refused", async () => {
  const before = await counts();
  const result = await reply(await post("01", { url: "https://www.tiktok.com/@someone/video/7000000000000000009", requestKey: randomUUID() }));
  assert.deepEqual([result.status, result.body.reason], [403, "platform_not_granted"]);
  assert.deepEqual(await counts(), before);
});

dbTest("a revoked or expired grant, a paused Mac and a revoked Mac cannot send", async () => {
  const s = store(); await fresh();
  const grant = (await rows<{ id: string }>(`select id from studio.studio_trends_device_grants where device_id = '${DEV("01")}' and operation = 'local_browser_share' and revoked_at is null`))[0];
  const before = await counts();
  // A stale grant id at the SQL level, as a racing client could hold it.
  const stale = (await s.shareGrant({ tokenHash: HASH["01"], app: "estio" }));
  const info = good(stale);
  await sql(`update studio.studio_devices set paused = true where id = '${DEV("01")}'`);
  denied(await s.shareSubmit({ tokenHash: HASH["01"], app: "estio", locationId: "dv-est-a", grantId: info.grantId, expectedVersion: info.version, requestKey: randomUUID(),
    link: { platform: "youtube", linkKind: "post", externalId: "pausedmac11", canonicalUrl: YT("pausedmac11"), format: "unknown", author: null, evidenceId: "ev" } }), "device_offline");
  await sql(`update studio.studio_devices set paused = false where id = '${DEV("01")}'`);
  denied(await s.shareSubmit({ tokenHash: HASH["01"], app: "estio", locationId: "dv-est-a", grantId: info.grantId, expectedVersion: info.version + 1, requestKey: randomUUID(),
    link: { platform: "youtube", linkKind: "post", externalId: "stalever111", canonicalUrl: YT("stalever111"), format: "unknown", author: null, evidenceId: "ev" } }), "version_stale");
  // Another Location's Mac cannot name this grant.
  denied(await s.shareSubmit({ tokenHash: HASH["03"], app: "estio", locationId: "dv-est-b", grantId: info.grantId, expectedVersion: info.version, requestKey: randomUUID(),
    link: { platform: "youtube", linkKind: "post", externalId: "othermac111", canonicalUrl: YT("othermac111"), format: "unknown", author: null, evidenceId: "ev" } }), "grant_not_found");
  // Revoked.
  good(await s.revokeGrant(EST, { grantId: grant.id }));
  assert.equal((await reply(await post("01", { url: YT("revoked1111"), requestKey: randomUUID() }))).body.reason, "grant_not_found");
  denied(await s.shareSubmit({ tokenHash: HASH["01"], app: "estio", locationId: "dv-est-a", grantId: info.grantId, expectedVersion: info.version + 1, requestKey: randomUUID(),
    link: { platform: "youtube", linkKind: "post", externalId: "revoked2222", canonicalUrl: YT("revoked2222"), format: "unknown", author: null, evidenceId: "ev" } }), "grant_revoked");
  // Expired.
  const fresh2 = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: DEV("01"), connectionId: null, grant: input("local_browser_share") })).grant;
  await sql(`update studio.studio_trends_device_grants set expires_at = clock_timestamp() - interval '1 second', created_at = clock_timestamp() - interval '2 days' where id = '${fresh2.id}'`);
  assert.equal((await reply(await post("01", { url: YT("expired1111"), requestKey: randomUUID() }))).body.reason, "grant_not_found");
  // A revoked Mac: the token no longer authenticates.
  await sql(`update studio.studio_devices set revoked_at = now() where id = '${DEV("01")}'`);
  assert.equal((await post("01", { url: YT("revokedmac1"), requestKey: randomUUID() })).status, 401);
  denied(await s.shareGrant({ tokenHash: HASH["01"], app: "estio" }), "device_unauthorized");
  assert.deepEqual(await counts(), before);
});

dbTest("the switch, Trends and the owner's membership are checked in SQL too", async () => {
  const s = store(); await fresh();
  const grant = good(await s.createGrant({ ...EST, userId: "dv_removed" }, { deviceKind: "mac_companion", deviceId: DEV("06"), connectionId: null, grant: input("local_browser_share") })).grant;
  const link = { platform: "youtube" as const, linkKind: "post" as const, externalId: "switchcheck", canonicalUrl: YT("switchcheck"), format: "unknown", author: null, evidenceId: "ev" };
  const args = { tokenHash: HASH["06"], app: "estio" as const, locationId: "dv-est-a", grantId: grant.id, expectedVersion: grant.version, link };
  // A switch that is off for the Location: the SQL gets an empty operation list and refuses.
  denied(await store({}).shareSubmit({ ...args, requestKey: randomUUID() }), "operation_disabled");
  // Trends off for the Location.
  await sql(`update studio.studio_trends_settings set enabled = false, version = version + 1 where location_id = 'dv-est-a'`);
  denied(await s.shareSubmit({ ...args, requestKey: randomUUID() }), "trends_disabled");
  await sql(`update studio.studio_trends_settings set enabled = true, version = version + 1 where location_id = 'dv-est-a'`);
  // The owner left the Location.
  await sql(`delete from public."UserLocationRole" m using public."User" u where m."userId" = u.id and u."clerkId" = 'dv_removed' and m."locationId" = 'dv-est-a'`);
  denied(await s.shareSubmit({ ...args, requestKey: randomUUID() }), "not_member");
});

dbTest("Send to Trends allows at most the grant's request limit per ten minutes", async () => {
  const s = store(); await fresh();
  good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: DEV("05"), connectionId: null, grant: input("local_browser_share", 2) }));
  const results = [];
  for (const id of ["limitone111", "limittwo222", "limitthree3"]) results.push(await reply(await post("05", { url: YT(id), requestKey: randomUUID() })));
  assert.deepEqual(results.map(r => r.status), [200, 200, 429]);
  assert.equal(results[2].body.reason, "limit_reached");
});

dbTest("companion negotiation: a missing, old or current version at lease open, renewal and share", async () => {
  const s = store(); await fresh();
  const read = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: DEV("09"), connectionId: null, grant: input("local_browser_read") })).grant;
  const open = (session: string, store2 = s) => store2.openLease(EST, { grantId: read.id, expectedVersion: read.version, sessionId: session, platform: "youtube" });
  // Missing: the fixture Mac reports nothing, as an older companion would.
  await setReport("09", "{}");
  denied(await open("session-cv-0001"), "companion_update_required");
  // Old: protocol 0.
  await setReport("09", GOOD_REPORT(undefined, 0));
  denied(await open("session-cv-0002"), "companion_update_required");
  // Lists the wrong operation.
  await setReport("09", JSON.stringify({ trendsBrowser: { protocolVersion: 1, operations: ["local_browser_share"], profile: "ready", profileId: "11111111-1111-4111-8111-111111111111" } }));
  denied(await open("session-cv-0003"), "companion_update_required");
  // Current.
  await setReport("09", GOOD_REPORT());
  const lease = (good(await open("session-cv-0004")) as unknown as { lease: { id: string } }).lease;
  good(await s.deviceRenew({ tokenHash: HASH["09"], app: "estio", locationId: "dv-est-a", leaseId: lease.id }));
  // The server raises its minimum above what the Mac speaks: the renewal ends the lease and says why.
  denied(await store(ON, 2).deviceRenew({ tokenHash: HASH["09"], app: "estio", locationId: "dv-est-a", leaseId: lease.id }), "companion_update_required");
  assert.equal((await rows<{ stop_reason: string }>(`select stop_reason from studio.studio_trends_device_leases where id = '${lease.id}'`))[0].stop_reason, "companion_outdated");
  denied(await s.deviceRenew({ tokenHash: HASH["09"], app: "estio", locationId: "dv-est-a", leaseId: lease.id }), "lease_stopped");
  denied(await store(ON, 2).openLease(EST, { grantId: read.id, expectedVersion: read.version, sessionId: "session-cv-0005", platform: "youtube" }), "companion_update_required");
  // Only the owner of the grant is told the companion is outdated: another account sees the old answer.
  denied(await store(ON, 2).openLease({ ...EST, userId: "dv_other" }, { grantId: read.id, expectedVersion: read.version, sessionId: "session-cv-0006", platform: "youtube" }), "not_owner");
  // An older companion (nothing reported) cannot share either, and every other Studio job path is untouched by the report.
  await setReport("09", "{}");
  const share = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: DEV("10"), connectionId: null, grant: input("local_browser_share") })).grant;
  await setReport("10", "{}");
  denied(await s.shareSubmit({ tokenHash: HASH["10"], app: "estio", locationId: "dv-est-a", grantId: share.id, expectedVersion: share.version, requestKey: randomUUID(),
    link: { platform: "youtube", linkKind: "post", externalId: "negotiate11", canonicalUrl: YT("negotiate11"), format: "unknown", author: null, evidenceId: "ev" } }), "companion_update_required");
  await setReport("10", GOOD_REPORT());
});

dbTest("a changed or removed profile revokes the Mac's browser grants and stops their leases; a first report does not", async () => {
  const s = store(); await fresh();
  await setReport("10", GOOD_REPORT("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"));
  const read = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: DEV("10"), connectionId: null, grant: input("local_browser_read") })).grant;
  const lease = (good(await s.openLease(EST, { grantId: read.id, expectedVersion: read.version, sessionId: "session-pf-0001", platform: "youtube" })) as unknown as { lease: { id: string } }).lease;
  // The same profile reports again: nothing happens.
  await setReport("10", GOOD_REPORT("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"));
  good(await s.deviceRenew({ tokenHash: HASH["10"], app: "estio", locationId: "dv-est-a", leaseId: lease.id }));
  // A report from an older companion (no trendsBrowser) leaves the grant to the negotiation check, not the profile trigger.
  await setReport("10", "{}");
  assert.equal((await rows<{ revoked_at: Date | null }>(`select revoked_at from studio.studio_trends_device_grants where id = '${read.id}'`))[0].revoked_at, null);
  await setReport("10", GOOD_REPORT("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"));
  // The profile folder was replaced: another id.
  await setReport("10", GOOD_REPORT("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"));
  const [grant] = await rows<{ revoked_at: Date | null; revoke_reason: string | null; version: number }>(`select revoked_at, revoke_reason, version::int from studio.studio_trends_device_grants where id = '${read.id}'`);
  assert.ok(grant.revoked_at);
  assert.equal(grant.revoke_reason, "profile_changed");
  assert.equal((await rows<{ stop_reason: string }>(`select stop_reason from studio.studio_trends_device_leases where id = '${lease.id}'`))[0].stop_reason, "profile_changed");
  denied(await s.deviceRenew({ tokenHash: HASH["10"], app: "estio", locationId: "dv-est-a", leaseId: lease.id }), "lease_stopped");
  denied(await s.openLease(EST, { grantId: read.id, expectedVersion: grant.version, sessionId: "session-pf-0002", platform: "youtube" }), "grant_revoked");
  // The user approves again: a new grant works with the new profile.
  const again = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: DEV("10"), connectionId: null, grant: input("local_browser_read") })).grant;
  good(await s.openLease(EST, { grantId: again.id, expectedVersion: again.version, sessionId: "session-pf-0003", platform: "youtube" }));
  // The folder was deleted: the Mac reports the profile missing. That ends the grant and its lease too.
  await setReport("10", JSON.stringify({ trendsBrowser: { protocolVersion: 1, operations: ["local_browser_share"], profile: "missing", profileId: null } }));
  assert.equal((await rows<{ revoke_reason: string }>(`select revoke_reason from studio.studio_trends_device_grants where id = '${again.id}'`))[0].revoke_reason, "profile_changed");
  assert.equal((await rows<{ n: number }>(`select count(*)::int as n from studio.studio_trends_device_leases where grant_id = '${again.id}' and stopped_at is null`))[0].n, 0);
  // Opening the profile for the first time (no earlier id) revokes nothing.
  await setReport("10", GOOD_REPORT("cccccccc-cccc-4ccc-8ccc-cccccccccccc"));
  const share = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: DEV("10"), connectionId: null, grant: input("local_browser_share") })).grant;
  assert.equal((await rows<{ revoked_at: Date | null }>(`select revoked_at from studio.studio_trends_device_grants where id = '${share.id}'`))[0].revoked_at, null);
});
