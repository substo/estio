import assert from "node:assert/strict";
import test from "node:test";
import {
  allowedDestinations, buildGrantInput, buildSummary, destinationIssue, destinationsOutsidePlatforms, DENIAL_CODES, deviceCommandSchema, deviceFailure,
  deviceLeaseSchema, GRANT_HARD_MAX, grantExpiry, isDenialCode, isRemoteOperation, OPERATION_LIMITS, operationKinds, PLATFORM_DESTINATIONS, readScope,
  resolveDestinations, type DeviceSwitches, type GrantList, type GrantView,
} from "./policy";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const DAY = 86_400_000;
const GRANT = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";
const DEVICE = "d0000000-0000-4000-8000-000000000001";

test("destinations are registrable host suffixes only", () => {
  for (const good of ["instagram.com", "cdn.example-site.co.uk", "tiktok.com"]) assert.equal(destinationIssue(good), null, good);
  for (const bad of ["localhost", "127.0.0.1", "10.0.0.5", "169.254.169.254", "example.com:8080", "example.com/path", "*.example.com", "Example.com", "", "a..b.com"]) {
    assert.equal(destinationIssue(bad), "malformed", bad);
  }
  for (const reserved of ["db.internal", "printer.local", "x.localhost", "metadata.google.internal", "metadata.goog", "x.lan", "host.corp"]) {
    assert.notEqual(destinationIssue(reserved), null, reserved);
  }
  assert.equal(destinationIssue("a".repeat(250) + ".com"), "malformed");
});

test("no platform default can name a private or metadata host", () => {
  for (const hosts of Object.values(PLATFORM_DESTINATIONS)) for (const host of hosts) assert.equal(destinationIssue(host), null, host);
});

test("a destination must sit inside a selected platform's hosts", () => {
  assert.deepEqual(destinationsOutsidePlatforms(["instagram.com", "www.instagram.com", "scontent.cdninstagram.com"], ["instagram"]), []);
  assert.deepEqual(destinationsOutsidePlatforms(["instagram.com", "youtube.com"], ["instagram"]), ["youtube.com"]);
  assert.deepEqual(destinationsOutsidePlatforms(["notinstagram.com"], ["instagram"]), ["notinstagram.com"]);
  assert.deepEqual(allowedDestinations(["instagram", "youtube"]).sort(), ["accounts.google.com", "cdninstagram.com", "fbcdn.net", "ggpht.com", "gstatic.com", "instagram.com", "youtube.com", "yt3.googleusercontent.com", "ytimg.com"]);
});

test("local work has no destinations; routed work defaults to the platform's own", () => {
  assert.deepEqual(resolveDestinations("local_browser_read", ["youtube"], undefined), { ok: true, destinations: [] });
  const local = resolveDestinations("local_browser_share", ["youtube"], ["youtube.com"]);
  assert.equal(local.ok, false);
  assert.deepEqual(resolveDestinations("device_relay", ["tiktok"], undefined), { ok: true, destinations: ["tiktok.com", "tiktokcdn.com", "tiktokcdn-us.com", "ttwstatic.com"] });
  const narrower = resolveDestinations("cloud_browser", ["tiktok"], ["tiktok.com"]);
  assert.deepEqual(narrower, { ok: true, destinations: ["tiktok.com"] });
  const outside = resolveDestinations("device_relay", ["tiktok"], ["example.com"]);
  assert.equal(outside.ok === false && outside.error.code, "destination_not_allowed");
  const bad = resolveDestinations("device_relay", ["tiktok"], ["127.0.0.1"]);
  assert.equal(bad.ok === false && bad.error.code, "invalid_request");
});

test("a grant expires in seven days unless the account chooses, and never after 30", () => {
  const byDefault = grantExpiry(undefined, NOW);
  assert.equal(byDefault.ok && byDefault.at.getTime(), NOW.getTime() + 7 * DAY);
  assert.equal(grantExpiry(new Date(NOW.getTime() + 30 * DAY).toISOString(), NOW).ok, true);
  assert.equal(grantExpiry(new Date(NOW.getTime() + 30 * DAY + 1000).toISOString(), NOW).ok, false);
  assert.equal(grantExpiry(new Date(NOW.getTime() - DAY).toISOString(), NOW).ok, false);
  assert.equal(grantExpiry(new Date(NOW.getTime() + 30_000).toISOString(), NOW).ok, false, "under a minute");
  assert.equal(grantExpiry("not a time", NOW).ok, false);
});

test("which device kind can carry which operation", () => {
  assert.deepEqual(operationKinds("local_browser_share"), ["mac_companion"]);
  assert.deepEqual(operationKinds("local_browser_read"), ["mac_companion"]);
  assert.deepEqual([...operationKinds("device_relay")], ["mac_companion", "android_relay"]);
  assert.deepEqual([...operationKinds("cloud_browser")], ["mac_companion", "android_relay"]);
  assert.equal(isRemoteOperation("device_relay"), true);
  assert.equal(isRemoteOperation("local_browser_read"), false);
  const refused = buildGrantInput({ operation: "local_browser_read", deviceKind: "android_relay", platforms: ["youtube"] }, NOW);
  assert.equal(refused.ok === false && refused.error.code, "device_unsupported");
});

test("grant input takes the operation's default limits and honors lower ones", () => {
  const built = buildGrantInput({ operation: "device_relay", deviceKind: "android_relay", platforms: ["instagram"] }, NOW);
  assert.equal(built.ok, true);
  if (built.ok) {
    assert.deepEqual(built.input.limits, OPERATION_LIMITS.device_relay);
    assert.deepEqual(built.input.destinations, ["instagram.com", "cdninstagram.com", "fbcdn.net"]);
  }
  const lower = buildGrantInput({ operation: "device_relay", deviceKind: "mac_companion", platforms: ["instagram"], limits: { bytes: 1000 } }, NOW);
  assert.equal(lower.ok && lower.input.limits.bytes, 1000);
  assert.equal(lower.ok && lower.input.limits.requests, OPERATION_LIMITS.device_relay.requests);
});

test("default limits stay under the hard maximums", () => {
  for (const limits of Object.values(OPERATION_LIMITS)) {
    assert.ok(limits.bytes <= GRANT_HARD_MAX.bytes && limits.seconds <= GRANT_HARD_MAX.seconds && limits.requests <= GRANT_HARD_MAX.requests);
  }
});

test("commands are strict and bounded", () => {
  const create = { action: "create", operation: "local_browser_read", deviceKind: "mac_companion", deviceId: DEVICE, platforms: ["youtube"] };
  assert.equal(deviceCommandSchema.safeParse(create).success, true);
  assert.equal(deviceCommandSchema.safeParse({ ...create, userId: "someone" }).success, false, "no actor from the client");
  assert.equal(deviceCommandSchema.safeParse({ ...create, deviceKind: "ios" }).success, false);
  assert.equal(deviceCommandSchema.safeParse({ ...create, operation: "proxy" }).success, false);
  assert.equal(deviceCommandSchema.safeParse({ ...create, platforms: [] }).success, false);
  assert.equal(deviceCommandSchema.safeParse({ ...create, platforms: ["youtube", "youtube"] }).success, false);
  assert.equal(deviceCommandSchema.safeParse({ ...create, limits: { bytes: GRANT_HARD_MAX.bytes + 1 } }).success, false);
  assert.equal(deviceCommandSchema.safeParse({ ...create, destinations: Array(21).fill("a.com") }).success, false);
  assert.equal(deviceCommandSchema.safeParse({ action: "open_lease", grantId: GRANT, expectedVersion: 1, sessionId: "session-0001", platform: "youtube", ttlSeconds: 1801 }).success, false);
  assert.equal(deviceCommandSchema.safeParse({ action: "open_lease", grantId: GRANT, expectedVersion: 1, sessionId: "session-0001", platform: "youtube", ttlSeconds: 600 }).success, true);
  assert.equal(deviceCommandSchema.safeParse({ action: "open_lease", grantId: GRANT, expectedVersion: 1, sessionId: "short", platform: "youtube" }).success, false);
  assert.equal(deviceCommandSchema.safeParse({ action: "renew_lease", leaseId: GRANT, bytes: -1 }).success, false);
  assert.equal(deviceCommandSchema.safeParse({ action: "stop_all", deviceKind: "mac_companion" }).success, false, "half a device");
  assert.equal(deviceCommandSchema.safeParse({ action: "stop_all", deviceKind: "mac_companion", deviceId: DEVICE }).success, true);
  assert.equal(deviceCommandSchema.safeParse({ action: "stop_all" }).success, true);
  assert.equal(deviceCommandSchema.safeParse({ action: "revoke", grantId: "not-a-uuid" }).success, false);
  assert.equal(deviceLeaseSchema.safeParse({ action: "renew", leaseId: GRANT, bytes: 5, requests: 1 }).success, true);
  assert.equal(deviceLeaseSchema.safeParse({ action: "renew", leaseId: GRANT, location: "x" }).success, false);
  assert.equal(deviceLeaseSchema.safeParse({ action: "stop", leaseId: GRANT }).success, true);
});

test("every denial has a status and a plain message", () => {
  const required = ["devices_disabled", "operation_disabled", "trends_disabled", "not_owner", "wrong_realm", "device_offline", "device_unsupported",
    "grant_expired", "grant_revoked", "version_stale", "limit_reached", "remote_execution_unverified", "not_member"];
  for (const code of required) assert.ok(DENIAL_CODES.includes(code as never), code);
  for (const code of DENIAL_CODES) {
    const failure = deviceFailure(code);
    assert.ok(failure.status >= 400 && failure.status < 600);
    assert.ok(failure.message.length > 10 && !/[A-Z_]{6,}/.test(failure.message), `${code}: ${failure.message}`);
  }
  assert.equal(isDenialCode("grant_expired"), true);
  assert.equal(isDenialCode("nonsense"), false);
  assert.equal(readScope("location"), "location");
  assert.equal(readScope("everything"), "mine");
  assert.equal(readScope(null), "mine");
});

// ---- Summary -----------------------------------------------------------------------------------------------------------

const switches = (over: Partial<DeviceSwitches> = {}): DeviceSwitches => ({
  devices: true, operations: { local_browser_share: true, local_browser_read: true, device_relay: false, cloud_browser: false }, remoteExecutionVerified: false, ...over,
});
function grant(over: Partial<GrantView> = {}): GrantView {
  return {
    id: GRANT, app: "estio", connectionId: null, deviceKind: "mac_companion", deviceId: DEVICE, operation: "local_browser_read", platforms: ["youtube"], destinations: [],
    limits: { bytes: 1000, seconds: 600, requests: 10 }, version: 1, createdAt: "2026-12-18T10:00:00.000Z", expiresAt: "2026-12-25T10:00:00.000Z", revokedAt: null,
    revokeReason: null, status: "active", mine: true, device: { label: "Office Mac", found: true, supported: true, online: true, why: "ok" }, leases: [], ...over,
  };
}
const list = (grants: GrantView[], over: Partial<GrantList> = {}): GrantList => ({ role: "MEMBER", trendsEnabled: true, grants, ...over });

test("the summary names the selected route and its state", () => {
  const ready = buildSummary(list([grant()]), switches());
  assert.equal(ready.routes.length, 1);
  assert.deepEqual([ready.routes[0].status, ready.routes[0].deviceLabel, ready.routes[0].reason], ["ready", "Office Mac", null]);
  assert.equal(ready.available, true);

  const offline = buildSummary(list([grant({ device: { label: "Office Mac", found: true, supported: true, online: false, why: "no_heartbeat" } })]), switches());
  assert.equal(offline.routes[0].status, "offline");
  assert.match(offline.routes[0].reason ?? "", /not checked in/);

  const off = buildSummary(list([grant()]), switches({ devices: false }));
  assert.equal(off.routes[0].status, "off");
  assert.equal(off.available, false);

  const blocked = buildSummary(list([grant({ operation: "device_relay", deviceKind: "android_relay", destinations: ["youtube.com"] })]),
    switches({ operations: { local_browser_share: true, local_browser_read: true, device_relay: true, cloud_browser: false } }));
  assert.equal(blocked.routes[0].status, "blocked", "remote work needs the verification switch");
  assert.match(blocked.routes[0].reason ?? "", /not verified/);
  const verified = buildSummary(list([grant({ operation: "device_relay", deviceKind: "android_relay", destinations: ["youtube.com"] })]),
    switches({ operations: { local_browser_share: true, local_browser_read: true, device_relay: true, cloud_browser: false }, remoteExecutionVerified: true }));
  assert.equal(verified.routes[0].status, "ready");
});

test("the route is the newest active grant of the signed-in account, never someone else's", () => {
  const older = grant({ id: "11111111-1111-4111-8111-111111111111", createdAt: "2026-12-17T10:00:00.000Z" });
  const newer = grant({ id: "22222222-2222-4222-8222-222222222222", createdAt: "2026-12-18T11:00:00.000Z" });
  const others = grant({ id: "33333333-3333-4333-8333-333333333333", createdAt: "2026-12-18T11:30:00.000Z", mine: false });
  const revoked = grant({ id: "44444444-4444-4444-8444-444444444444", createdAt: "2026-12-18T11:45:00.000Z", status: "revoked" });
  const summary = buildSummary(list([older, newer, others, revoked], { role: "ADMIN" }), switches());
  assert.equal(summary.routes[0].grantId, newer.id);
  assert.equal(summary.canManage, true);
  assert.equal(summary.grants.length, 4);
});

test("usage adds the account's active leases and never someone else's", () => {
  const lease = (id: string, used: number) => ({
    id, grantId: GRANT, operation: "local_browser_read" as const, platform: "youtube" as const, deviceKind: "mac_companion" as const, deviceId: DEVICE, sessionId: `session-${id}`,
    grantVersion: 1, ttlSeconds: 600, openedAt: "2026-12-18T10:00:00.000Z", lastRenewedAt: "2026-12-18T10:01:00.000Z", expiresAt: "2026-12-18T10:11:00.000Z", renewCount: 1,
    stoppedAt: null, stopReason: null, usage: { bytes: used, seconds: 30, requests: 2 }, limits: { bytes: 1000, seconds: 600, requests: 10 },
  });
  const mine = grant({ leases: [lease("aaaaaaaa", 100), lease("bbbbbbbb", 50)] });
  const theirs = grant({ id: "33333333-3333-4333-8333-333333333333", mine: false, leases: [lease("cccccccc", 999)] });
  const summary = buildSummary(list([mine, theirs]), switches());
  assert.equal(summary.activeLeases.length, 2);
  assert.deepEqual(summary.usage, { bytes: 150, seconds: 60, requests: 4, limitBytes: 2000, limitSeconds: 1200, limitRequests: 20 });
  assert.equal(summary.routes[0].activeLeases, 2);
});

test("an empty list and a disabled Location produce an empty, unavailable summary", () => {
  const summary = buildSummary(list([], { trendsEnabled: false }), switches());
  assert.deepEqual([summary.routes, summary.activeLeases, summary.available], [[], [], false]);
});
