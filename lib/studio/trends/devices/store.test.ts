import assert from "node:assert/strict";
import test from "node:test";
import { StudioDbError } from "../../db";
import { buildGrantInput } from "./policy";
import { createDeviceStore, sqlDenial, type Principal } from "./store";
import { DEVICE_SWITCH_NAMES } from "./switches";

const P: Principal = { app: "estio", locationId: "loc_a", userId: "user_a" };
const GRANT = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";
const DEVICE = "d0000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-18T12:00:00.000Z");
const ON: Record<string, string | undefined> = { [DEVICE_SWITCH_NAMES.devices]: "1", [DEVICE_SWITCH_NAMES.locations]: "loc_a", [DEVICE_SWITCH_NAMES.local_browser_read]: "1" };

function fakeDb(reply: unknown = { ok: true }) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  return {
    calls,
    db: { async call<T>(fn: string, args: Record<string, unknown> = {}) {
      calls.push({ fn, args });
      if (reply instanceof Error) throw reply;
      return reply as T;
    } },
  };
}
const grantInput = (operation: "local_browser_share" | "local_browser_read" | "device_relay") => {
  const built = buildGrantInput({ operation, deviceKind: "mac_companion", platforms: ["youtube"] }, NOW);
  if (!built.ok) throw new Error("fixture");
  return built.input;
};

test("a create for a switched-off operation never reaches the database", async () => {
  const { db, calls } = fakeDb();
  const store = createDeviceStore({ db, env: {} });
  const off = await store.createGrant(P, { deviceKind: "mac_companion", deviceId: DEVICE, connectionId: null, grant: grantInput("local_browser_share") });
  assert.equal(off.ok === false && off.error.code, "devices_disabled");
  const operationOff = createDeviceStore({ db, env: { ...ON, [DEVICE_SWITCH_NAMES.local_browser_read]: "0" } });
  const denied = await operationOff.createGrant(P, { deviceKind: "mac_companion", deviceId: DEVICE, connectionId: null, grant: grantInput("local_browser_read") });
  assert.equal(denied.ok === false && denied.error.code, "operation_disabled");
  assert.equal(calls.length, 0);
});

test("create sends the grant exactly as built and nothing from the client's claim of identity", async () => {
  const { db, calls } = fakeDb({ ok: true, grant: { id: GRANT } });
  const store = createDeviceStore({ db, env: ON });
  const result = await store.createGrant(P, { deviceKind: "mac_companion", deviceId: DEVICE, connectionId: null, grant: grantInput("local_browser_read") });
  assert.equal(result.ok, true);
  assert.equal(calls[0].fn, "studio_trends_device_grant_create");
  assert.deepEqual([calls[0].args.p_location_id, calls[0].args.p_app, calls[0].args.p_user], ["loc_a", "estio", "user_a"]);
  assert.equal(calls[0].args.p_operation, "local_browser_read");
  assert.deepEqual(calls[0].args.p_destinations, []);
  assert.equal(calls[0].args.p_device_id, DEVICE);
});

test("a lease open passes the operations the switches allow now and the remote verification flag", async () => {
  const { db, calls } = fakeDb({ ok: true, reused: false, lease: { id: "l" } });
  const open = { grantId: GRANT, expectedVersion: 1, sessionId: "session-0001", platform: "youtube" as const };
  await createDeviceStore({ db, env: ON }).openLease(P, open);
  assert.deepEqual(calls[0].args.p_allowed_operations, ["local_browser_share", "local_browser_read"]);
  assert.equal(calls[0].args.p_remote_verified, false);
  assert.equal(calls[0].args.p_ttl_seconds, 600);
  await createDeviceStore({ db, env: { ...ON, [DEVICE_SWITCH_NAMES.device_relay]: "1", [DEVICE_SWITCH_NAMES.remoteVerified]: "1" } }).openLease(P, open);
  assert.deepEqual(calls[1].args.p_allowed_operations, ["local_browser_share", "local_browser_read", "device_relay"]);
  assert.equal(calls[1].args.p_remote_verified, true);
  await createDeviceStore({ db, env: {} }).openLease(P, open);
  assert.deepEqual(calls[2].args.p_allowed_operations, [], "with every switch off the database is told nothing is allowed");
});

test("a renewal repeats the switches; a stop and a revoke send none", async () => {
  const { db, calls } = fakeDb({ ok: true, lease: { id: "l" } });
  const store = createDeviceStore({ db, env: {} });
  await store.renewLease(P, { leaseId: GRANT, bytes: 10, requests: 2 });
  assert.deepEqual([calls[0].args.p_allowed_operations, calls[0].args.p_bytes, calls[0].args.p_requests], [[], 10, 2]);
  await store.stopLease(P, { leaseId: GRANT, ended: true });
  assert.equal(calls[1].args.p_reason, "session_ended");
  assert.equal("p_allowed_operations" in calls[1].args, false);
  await store.stopLease(P, { leaseId: GRANT });
  assert.equal(calls[2].args.p_reason, null);
  await store.revokeGrant(P, { grantId: GRANT });
  assert.equal(calls[3].args.p_expected_version, null);
  await store.stopAll(P);
  assert.deepEqual([calls[4].args.p_device_kind, calls[4].args.p_device_id], [null, null]);
});

test("the Mac's own calls send the token hash and the Location's switches", async () => {
  const { db, calls } = fakeDb({ ok: true, lease: { id: "l" } });
  const store = createDeviceStore({ db, env: ON });
  await store.deviceRenew({ tokenHash: "a".repeat(64), app: "estio", locationId: "loc_a", leaseId: GRANT, bytes: 5 });
  assert.equal(calls[0].fn, "studio_trends_device_lease_renew_by_device");
  assert.equal(calls[0].args.p_token_hash, "a".repeat(64));
  assert.deepEqual(calls[0].args.p_allowed_operations, ["local_browser_share", "local_browser_read"]);
  await store.deviceRenew({ tokenHash: "a".repeat(64), app: "estio", locationId: "loc_other", leaseId: GRANT });
  assert.deepEqual(calls[1].args.p_allowed_operations, [], "another Location is not on the allowlist");
  const forbidden = createDeviceStore({ db: fakeDb(new StudioDbError(403, "42501")).db, env: ON });
  const result = await forbidden.deviceRenew({ tokenHash: "b".repeat(64), app: "estio", locationId: "loc_a", leaseId: GRANT });
  assert.equal(result.ok === false && result.error.code, "device_unauthorized");
  const stop = await forbidden.deviceStop({ tokenHash: "b".repeat(64), app: "estio", leaseId: GRANT });
  assert.equal(stop.ok === false && stop.error.code, "device_unauthorized");
});

test("a denial from the database becomes a typed failure with its facts", async () => {
  const { db } = fakeDb({ ok: false, reason: "version_stale", version: 4 });
  const result = await createDeviceStore({ db, env: ON }).openLease(P, { grantId: GRANT, expectedVersion: 1, sessionId: "session-0001", platform: "youtube" });
  assert.equal(result.ok, false);
  if (!result.ok) { assert.equal(result.error.code, "version_stale"); assert.deepEqual(result.error.detail, { version: 4 }); assert.equal(result.error.status, 409); }
  const unknown = await createDeviceStore({ db: fakeDb({ ok: false, reason: "made_up" }).db, env: ON }).stopAll(P);
  assert.equal(unknown.ok === false && unknown.error.code, "unavailable", "an unknown reason is never passed through");
  const malformed = await createDeviceStore({ db: fakeDb(null).db, env: ON }).stopAll(P);
  assert.equal(malformed.ok === false && malformed.error.code, "unavailable");
});

test("database errors map by SQLSTATE and never carry database text", async () => {
  assert.equal(sqlDenial(new StudioDbError(403, "42501")).code, "not_member");
  assert.equal(sqlDenial(new StudioDbError(400, "22023")).code, "invalid_request");
  assert.equal(sqlDenial(new StudioDbError(409, "40001")).code, "version_stale");
  assert.equal(sqlDenial(new StudioDbError(500, "XX000")).code, "unavailable");
  assert.equal(sqlDenial(new Error("connection refused at 10.0.0.1")).code, "unavailable");
  assert.equal(sqlDenial(new StudioDbError(403, "42501"), "device_unauthorized").code, "device_unauthorized");
  const store = createDeviceStore({ db: fakeDb(new Error("secret host db.internal")).db, env: ON });
  const result = await store.listGrants(P, "mine");
  assert.equal(result.ok === false && !JSON.stringify(result.error).includes("secret"), true);
});

test("assertGrant checks the grant from the account's own list", async () => {
  const grant = {
    id: GRANT, app: "estio", connectionId: null, deviceKind: "mac_companion", deviceId: DEVICE, operation: "local_browser_read", platforms: ["youtube"], destinations: [],
    limits: { bytes: 1, seconds: 60, requests: 1 }, version: 2, createdAt: "2026-12-18T10:00:00.000Z", expiresAt: "2026-12-25T10:00:00.000Z", revokedAt: null, revokeReason: null,
    status: "active", mine: true, device: { label: "Mac", found: true, supported: true, online: true, why: "ok" }, leases: [],
  };
  const listing = (over: Record<string, unknown> = {}, trends = true) => ({ ok: true, role: "MEMBER", trendsEnabled: trends, grants: [{ ...grant, ...over }] });
  const check = async (reply: unknown, input: Record<string, unknown> = {}, env = ON) =>
    createDeviceStore({ db: fakeDb(reply).db, env }).assertGrant(P, { grantId: GRANT, ...input });
  const code = (r: Awaited<ReturnType<typeof check>>) => r.ok ? "ok" : r.error.code;
  assert.equal(code(await check(listing())), "ok");
  assert.equal(code(await check(listing(), { expectedVersion: 1 })), "version_stale");
  assert.equal(code(await check(listing(), { platform: "tiktok" })), "platform_not_granted");
  assert.equal(code(await check(listing({ status: "revoked" }))), "grant_revoked");
  assert.equal(code(await check(listing({ status: "expired" }))), "grant_expired");
  assert.equal(code(await check(listing({ mine: false }))), "grant_not_found");
  assert.equal(code(await check(listing({}, false))), "trends_disabled");
  assert.equal(code(await check(listing(), {}, {})), "devices_disabled");
  assert.equal(code(await check(listing({ device: { label: "Mac", found: true, supported: true, online: false, why: "paused" } }))), "device_offline");
  assert.equal(code(await check(listing({ device: { label: "Mac", found: true, supported: true, online: false, why: "paused" } }), { requireOnline: false })), "ok");
  assert.equal(code(await check(listing({ device: { label: "Mac", found: true, supported: false, online: false, why: "revoked" } }))), "device_unsupported");
  const relay = { operation: "device_relay", deviceKind: "android_relay", destinations: ["youtube.com"] };
  const relayOn = { ...ON, [DEVICE_SWITCH_NAMES.device_relay]: "1" };
  assert.equal(code(await check(listing(relay), {}, relayOn)), "remote_execution_unverified");
  assert.equal(code(await check(listing(relay), {}, { ...relayOn, [DEVICE_SWITCH_NAMES.remoteVerified]: "1" })), "ok");
});

test("disconnect and sweep call the system functions", async () => {
  const { db, calls } = fakeDb({ ok: true, revokedGrants: 1, stoppedLeases: 2 });
  const store = createDeviceStore({ db, env: {} });
  await store.disconnectDevice({ app: "estio", locationId: "loc_a", deviceKind: "android_relay", deviceId: "android-dv-a-0001" });
  assert.equal(calls[0].fn, "studio_trends_device_disconnect");
  assert.deepEqual([calls[0].args.p_reason, calls[0].args.p_revoke_grants], ["device_disconnected", true]);
  await store.sweepExpiredLeases();
  assert.equal(calls[1].fn, "studio_trends_device_sweep");
  assert.equal(calls[1].args.p_limit, 200);
});

test("relay fence and token calls carry the switches and the server's minimum versions; lease calls carry them too", async () => {
  const { db, calls } = fakeDb({ ok: true });
  const env = { ...ON, [DEVICE_SWITCH_NAMES.device_relay]: "1", [DEVICE_SWITCH_NAMES.remoteVerified]: "1" };
  const store = createDeviceStore({ db, env });
  await store.relayVerify({ locationId: "loc_a", leaseId: GRANT, expectedVersion: 3, deviceKind: "android_relay", deviceId: "android-1" });
  await store.relayTokenLease({ tokenHash: "h".repeat(64), app: "estio", locationId: "loc_a", leaseId: GRANT });
  await store.renewLease(P, { leaseId: GRANT, bytes: 5, requests: 1 });
  assert.deepEqual(calls.map(call => call.fn), ["studio_trends_device_relay_lease_verify", "studio_trends_device_relay_token_lease", "studio_trends_device_lease_renew"]);
  for (const call of calls) {
    assert.equal(call.args.p_min_relay_protocol, 1, call.fn);
    assert.equal(call.args.p_min_android_relay_version, "1.1", call.fn);
    assert.equal(call.args.p_remote_verified, true, call.fn);
    assert.ok((call.args.p_allowed_operations as string[]).includes("device_relay"), call.fn);
  }
  assert.deepEqual(Object.keys(calls[0].args).sort(), ["p_allowed_operations", "p_device_id", "p_device_kind", "p_expected_version", "p_lease_id", "p_location_id", "p_min_android_relay_version", "p_min_relay_protocol", "p_remote_verified"]);
  // With the verification switch off the gateway fence says so to the database: it refuses there.
  const off = fakeDb({ ok: true });
  await createDeviceStore({ db: off.db, env: { ...ON, [DEVICE_SWITCH_NAMES.device_relay]: "1" } }).relayVerify({ locationId: "loc_a", leaseId: GRANT, expectedVersion: 1, deviceKind: "mac_companion", deviceId: "d" });
  assert.equal(off.calls[0].args.p_remote_verified, false);
  assert.equal((off.calls[0].args.p_allowed_operations as string[]).includes("device_relay"), true);
});
