import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { PrismaClient } from "@prisma/client";
import { createStudioDb } from "../../db";
import { buildGrantInput, type DeviceFailure } from "./policy";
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
const OWNER_MAC = DEV("01");
const OTHER_B_MAC = DEV("03");
const SUBSTO_MAC = DEV("04");
const REMOVED_MAC = DEV("06");
const EST: Principal = { app: "estio", locationId: "dv-est-a", userId: "dv_owner" };
const NOW = new Date();
const ON = {
  [DEVICE_SWITCH_NAMES.devices]: "1", [DEVICE_SWITCH_NAMES.locations]: "dv-est-a,dv-est-b,dv-sub-a",
  [DEVICE_SWITCH_NAMES.local_browser_read]: "1",
};
const store = (env: Record<string, string | undefined> = ON) => createDeviceStore({ db: createStudioDb(runtimeClient!), env });
const input = (operation: "local_browser_share" | "local_browser_read", seconds = 3600, bytes = 1_000_000, requests = 100) => {
  const built = buildGrantInput({ operation, deviceKind: "mac_companion", platforms: ["youtube"], limits: { bytes, seconds, requests } }, NOW);
  if (!built.ok) throw new Error(JSON.stringify(built));
  return built.input;
};
function good<T>(result: StoreResult<T>): T {
  assert.ok(result.ok, JSON.stringify(result));
  return (result as { ok: true; data: T }).data;
}
function denied(result: StoreResult<unknown>, code: DeviceFailure["code"]) {
  assert.equal(result.ok, false, "expected a denial");
  if (!result.ok) assert.equal(result.error.code, code);
}
const fresh = () => client!.$executeRawUnsafe(`update studio.studio_devices set seen_at = clock_timestamp() where location_id like 'dv-%' and revoked_at is null`);
const untouched = async () => (await client!.$queryRawUnsafe<Array<{ d: string }>>(`
  select md5(
    coalesce((select string_agg(concat_ws('|', id, location_id, app, name, token_hash, created_by, allowed_kinds, processing_enabled, config_version), ';' order by id) from studio.studio_devices), '')
    || coalesce((select string_agg(x::text, ';' order by x."id") from public."SmsRelayDevice" x), '')
    || coalesce((select string_agg(concat_ws('|', x."id", x."deviceId", x."locationId", x.status), ';' order by x."id") from public."DeviceTunnelBinding" x), '')
    || (select count(*) from studio.studio_jobs)::text || (select count(*) from studio.studio_records)::text) as d`))[0].d;

before(async () => {
  if (!client) return;
  const [marker] = await client.$queryRaw<Array<{ port: number }>>`select port from public.estio_disposable_marker`;
  assert.equal(marker?.port, Number(process.env.STUDIO_TEST_PORT));
  const [runtime] = await runtimeClient!.$queryRaw<Array<{ role: string; port: number; local: boolean }>>`
    select current_user::text as role, port, inet_server_addr() is null as local from public.estio_disposable_marker`;
  assert.deepEqual(runtime, { role: "estio_app", port: marker.port, local: true });
  await fresh();
});
after(async () => { await Promise.all([client?.$disconnect(), runtimeClient?.$disconnect()]); });

dbTest("the whole life of a grant and a lease, as estio_app", async () => {
  const s = store();
  const before = await untouched();
  const created = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: OWNER_MAC, connectionId: null, grant: input("local_browser_read") })).grant;
  assert.equal(created.operation, "local_browser_read");
  denied(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: OWNER_MAC, connectionId: null, grant: input("local_browser_read") }), "grant_exists");
  const opened = good(await s.openLease(EST, { grantId: created.id, expectedVersion: created.version, sessionId: "session-life-01", platform: "youtube" }));
  const lease = (opened as unknown as { lease: { id: string } }).lease;
  const renewed = good(await s.renewLease(EST, { leaseId: lease.id, bytes: 1000, requests: 3 }));
  assert.ok(renewed);
  const assertOk = good(await s.assertGrant(EST, { grantId: created.id, platform: "youtube" }));
  assert.ok(assertOk);
  const stopped = good(await s.stopLease(EST, { leaseId: lease.id, ended: true, bytes: 10 }));
  assert.ok(stopped);
  denied(await s.renewLease(EST, { leaseId: lease.id }), "lease_stopped");
  const revoked = good(await s.revokeGrant(EST, { grantId: created.id }));
  assert.equal(revoked.changed, true);
  denied(await s.openLease(EST, { grantId: created.id, expectedVersion: created.version, sessionId: "session-life-02", platform: "youtube" }), "grant_revoked");
  assert.equal(await untouched(), before, "WhatsApp, SMS, tunnel and Mac processing rows did not change");
});

dbTest("the same IDs in another Location or app are another tenant", async () => {
  const s = store();
  await fresh();
  const created = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: OWNER_MAC, connectionId: null, grant: input("local_browser_share") }));
  const grant = created.grant;
  // Another Location in the same app, the same grant and device id.
  const otherLocation: Principal = { app: "estio", locationId: "dv-est-b", userId: "dv_owner_b" };
  denied(await s.openLease(otherLocation, { grantId: grant.id, expectedVersion: grant.version, sessionId: "session-xt-0001", platform: "youtube" }), "grant_not_found");
  denied(await s.revokeGrant({ ...otherLocation, userId: "dv_admin_b" }, { grantId: grant.id }), "grant_not_found");
  // The same Location id under the other app.
  denied(await s.openLease({ ...EST, app: "substo" }, { grantId: grant.id, expectedVersion: grant.version, sessionId: "session-xt-0002", platform: "youtube" }), "wrong_realm");
  denied(await s.openLease({ app: "substo", locationId: "dv-sub-a", userId: "dv_sub_admin" }, { grantId: grant.id, expectedVersion: grant.version, sessionId: "session-xt-0005", platform: "youtube" }), "grant_not_found");
  // A Mac of another Location or app cannot be bound.
  denied(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: SUBSTO_MAC, connectionId: null, grant: input("local_browser_share") }), "device_unsupported");
  denied(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: OTHER_B_MAC, connectionId: null, grant: input("local_browser_share") }), "device_unsupported");
  // Another account of the same Location sees and changes nothing.
  const wrongUser: Principal = { ...EST, userId: "dv_other" };
  denied(await s.openLease(wrongUser, { grantId: grant.id, expectedVersion: grant.version, sessionId: "session-xt-0003", platform: "youtube" }), "not_owner");
  denied(await s.revokeGrant(wrongUser, { grantId: grant.id }), "not_owner");
  assert.equal(good(await s.listGrants(wrongUser, "mine")).grants.length, 0);
  // A Location admin may see and revoke, but never open.
  const admin: Principal = { ...EST, userId: "dv_admin" };
  assert.ok(good(await s.listGrants(admin, "location")).grants.some(g => g.id === grant.id));
  denied(await s.openLease(admin, { grantId: grant.id, expectedVersion: grant.version, sessionId: "session-xt-0004", platform: "youtube" }), "not_owner");
  good(await s.revokeGrant(admin, { grantId: grant.id }));
});

dbTest("a removed membership, a stale version, expiry and exhausted limits all stop a lease", async () => {
  const s = store();
  await fresh();
  // Removed membership.
  const removed: Principal = { ...EST, userId: "dv_removed" };
  const g1 = good(await s.createGrant(removed, { deviceKind: "mac_companion", deviceId: REMOVED_MAC, connectionId: null, grant: input("local_browser_share") })).grant;
  const l1 = good(await s.openLease(removed, { grantId: g1.id, expectedVersion: g1.version, sessionId: "session-rm-0001", platform: "youtube" })) as unknown as { lease: { id: string } };
  await client!.$executeRawUnsafe(`delete from public."UserLocationRole" m using public."User" u where m."userId" = u.id and u."clerkId" = 'dv_removed' and m."locationId" = 'dv-est-a'`);
  denied(await s.renewLease(removed, { leaseId: l1.lease.id }), "not_member");
  const removedState = await client!.$queryRawUnsafe<Array<{ stop_reason: string }>>(`select stop_reason from studio.studio_trends_device_leases where id = '${l1.lease.id}'`);
  assert.equal(removedState[0].stop_reason, "membership_removed");
  // Stale version.
  const g2 = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: OWNER_MAC, connectionId: null, grant: input("local_browser_share", 3600, 1_000_000, 100) })).grant;
  denied(await s.openLease(EST, { grantId: g2.id, expectedVersion: g2.version + 1, sessionId: "session-sv-0001", platform: "youtube" }), "version_stale");
  denied(await s.openLease(EST, { grantId: g2.id, expectedVersion: g2.version, sessionId: "session-sv-0002", platform: "tiktok" }), "platform_not_granted");
  // Limit exhaustion: 1000 bytes, then one more.
  good(await s.revokeGrant(EST, { grantId: g2.id }));
  const g3 = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: OWNER_MAC, connectionId: null, grant: input("local_browser_share", 3600, 1000, 100) })).grant;
  const l3 = good(await s.openLease(EST, { grantId: g3.id, expectedVersion: g3.version, sessionId: "session-lm-0001", platform: "youtube" })) as unknown as { lease: { id: string } };
  denied(await s.renewLease(EST, { leaseId: l3.lease.id, bytes: 5000 }), "limit_reached");
  denied(await s.renewLease(EST, { leaseId: l3.lease.id }), "lease_stopped");
  // Expiry: age the grant in the fixture, then try to open.
  const g4 = good(await s.revokeGrant(EST, { grantId: g3.id }));
  assert.ok(g4);
  const g5 = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: OWNER_MAC, connectionId: null, grant: input("local_browser_share") })).grant;
  await client!.$executeRawUnsafe(`update studio.studio_trends_device_grants set expires_at = clock_timestamp() - interval '1 second', created_at = clock_timestamp() - interval '2 days' where id = '${g5.id}'`);
  denied(await s.openLease(EST, { grantId: g5.id, expectedVersion: g5.version, sessionId: "session-ex-0001", platform: "youtube" }), "grant_expired");
});

dbTest("revoking or pausing a Mac stops its leases, and the Trends switch stops a renewal", async () => {
  const s = store();
  await fresh();
  const mac = DEV("09");
  const g = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: mac, connectionId: null, grant: input("local_browser_read") })).grant;
  const l = good(await s.openLease(EST, { grantId: g.id, expectedVersion: g.version, sessionId: "session-dc-0001", platform: "youtube" })) as unknown as { lease: { id: string } };
  // Switching the operation off stops the lease at the next renewal.
  denied(await store({ ...ON, [DEVICE_SWITCH_NAMES.local_browser_read]: "0" }).renewLease(EST, { leaseId: l.lease.id }), "operation_disabled");
  const stoppedBySwitch = await client!.$queryRawUnsafe<Array<{ stop_reason: string }>>(`select stop_reason from studio.studio_trends_device_leases where id = '${l.lease.id}'`);
  assert.equal(stoppedBySwitch[0].stop_reason, "devices_disabled");
  // Revoking the Mac revokes its grants and leases in the same transaction.
  await fresh();
  const l2 = good(await s.openLease(EST, { grantId: g.id, expectedVersion: g.version, sessionId: "session-dc-0002", platform: "youtube" })) as unknown as { lease: { id: string } };
  await client!.$executeRawUnsafe(`update studio.studio_devices set revoked_at = now() where id = '${mac}'`);
  const rows = await client!.$queryRawUnsafe<Array<{ revoked_at: Date | null; stop_reason: string | null }>>(
    `select g.revoked_at, l.stop_reason from studio.studio_trends_device_grants g join studio.studio_trends_device_leases l on l.grant_id = g.id where l.id = '${l2.lease.id}'`);
  assert.ok(rows[0].revoked_at, "the grant is revoked");
  assert.equal(rows[0].stop_reason, "device_revoked");
  denied(await s.renewLease(EST, { leaseId: l2.lease.id }), "lease_stopped");
});

dbTest("the device token renews its own lease and nobody else's", async () => {
  const s = store();
  await fresh();
  const mac = DEV("05");
  const tokenHash = "5".repeat(64);
  const g = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: mac, connectionId: null, grant: input("local_browser_share") })).grant;
  const l = good(await s.openLease(EST, { grantId: g.id, expectedVersion: g.version, sessionId: "session-tk-0001", platform: "youtube" })) as unknown as { lease: { id: string } };
  good(await s.deviceRenew({ tokenHash, app: "estio", locationId: "dv-est-a", leaseId: l.lease.id, bytes: 10, requests: 1 }));
  denied(await s.deviceRenew({ tokenHash: "1".repeat(64), app: "estio", locationId: "dv-est-a", leaseId: l.lease.id }), "lease_not_found");
  denied(await s.deviceRenew({ tokenHash: "f".repeat(64), app: "estio", locationId: "dv-est-a", leaseId: l.lease.id }), "lease_not_found");
  denied(await s.deviceRenew({ tokenHash: "4".repeat(64), app: "substo", locationId: "dv-sub-a", leaseId: l.lease.id }), "lease_not_found");
  good(await s.deviceStop({ tokenHash, app: "estio", leaseId: l.lease.id }));
  denied(await s.deviceRenew({ tokenHash, app: "estio", locationId: "dv-est-a", leaseId: l.lease.id }), "lease_stopped");
  good(await s.revokeGrant(EST, { grantId: g.id }));
});

dbTest("a switched-off Location, the unverified remote flag and an unsupported iPhone refuse before any lease exists", async () => {
  await fresh();
  denied(await store({}).createGrant(EST, { deviceKind: "mac_companion", deviceId: OWNER_MAC, connectionId: null, grant: input("local_browser_share") }), "devices_disabled");
  const relay = buildGrantInput({ operation: "device_relay", deviceKind: "android_relay", platforms: ["youtube"], destinations: ["youtube.com"] }, NOW);
  assert.ok(relay.ok);
  const admin: Principal = { ...EST, userId: "dv_admin" };
  const relayEnv = { ...ON, [DEVICE_SWITCH_NAMES.device_relay]: "1" };
  const g = good(await store(relayEnv).createGrant(admin, { deviceKind: "android_relay", deviceId: "android-dv-a-0001", connectionId: null, grant: relay.ok ? relay.input : (undefined as never) })).grant;
  denied(await store(relayEnv).openLease(admin, { grantId: g.id, expectedVersion: g.version, sessionId: "session-rx-0001", platform: "youtube" }), "remote_execution_unverified");
  denied(await store(relayEnv).createGrant(admin, { deviceKind: "android_relay", deviceId: "ios-dv-a-000001", connectionId: null, grant: relay.ok ? relay.input : (undefined as never) }), "device_unsupported");
  good(await store(relayEnv).revokeGrant(admin, { grantId: g.id }));
});

dbTest("the same cloud lease can be claimed only once under the runtime role", async () => {
  await fresh();
  const s = store({
    ...ON,
    [DEVICE_SWITCH_NAMES.device_relay]: "1",
    [DEVICE_SWITCH_NAMES.cloud_browser]: "1",
    [DEVICE_SWITCH_NAMES.remoteVerified]: "1",
  });
  const built = buildGrantInput({ operation: "cloud_browser", deviceKind: "mac_companion", platforms: ["youtube"] }, new Date());
  assert.ok(built.ok);
  const grant = good(await s.createGrant(EST, { deviceKind: "mac_companion", deviceId: DEV("11"), connectionId: null, grant: built.input })).grant;
  const lease = good(await s.openLease(EST, { grantId: grant.id, expectedVersion: grant.version, platform: "youtube", sessionId: "cloud-concurrent-fixture" })).lease;
  const claim = { leaseId: lease.id, expectedVersion: grant.version, platform: "youtube" as const, host: "www.youtube.com" };
  denied(await s.claimCloudLease({ ...EST, userId: "dv_admin" }, claim), "lease_not_found");
  const results = await Promise.all([s.claimCloudLease(EST, claim), s.claimCloudLease(EST, claim)]);
  assert.equal(results.filter(result => result.ok).length, 1);
  assert.equal(results.filter(result => !result.ok && result.error.code === "session_in_use").length, 1);
  const fence = { locationId: EST.locationId, deviceId: lease.deviceId, deviceKind: lease.deviceKind, leaseId: lease.id, expectedVersion: grant.version };
  assert.equal(good(await s.relayVerify(fence)).cloudTargetHost, claim.host);
  await client!.$executeRaw`
    UPDATE studio.studio_trends_device_leases
       SET opened_at = statement_timestamp() - interval '2 minutes',
           last_renewed_at = statement_timestamp() - interval '2 minutes',
           expires_at = statement_timestamp() - interval '1 minute'
     WHERE id = ${lease.id}::uuid`;
  denied(await s.relayVerify(fence), "lease_expired");
  assert.ok(good(await s.sweepExpiredLeases()).stoppedLeases >= 1);
  denied(await s.relayVerify(fence), "lease_stopped");
});
