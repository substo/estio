import assert from "node:assert/strict";
import test from "node:test";
import type { TrendsInboxAccess } from "../inbox-service";
import { deviceFailure, type DeviceCommand, type GrantList } from "./policy";
import { createDeviceService } from "./service";
import type { Principal, StoreResult } from "./store";
import { DEVICE_SWITCH_NAMES } from "./switches";

const NOW = new Date("2026-12-18T12:00:00.000Z");
const GRANT = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";
const DEVICE = "d0000000-0000-4000-8000-000000000001";
const ON = { [DEVICE_SWITCH_NAMES.devices]: "1", [DEVICE_SWITCH_NAMES.locations]: "loc_a" };

function access(over: Partial<TrendsInboxAccess> = {}): TrendsInboxAccess {
  return { access: { app: "estio", userId: "user_a", locationId: "loc_a", locationName: "A", role: "MEMBER" }, member: true, isAdmin: false, available: true, enabled: true, settingsVersion: 1, ...over };
}
function setup(opts: { access?: TrendsInboxAccess | null; impersonating?: boolean; list?: GrantList } = {}) {
  const calls: Array<{ fn: string; principal: Principal; input: unknown }> = [];
  const ok = (data: unknown) => Promise.resolve({ ok: true, data } as StoreResult<never>);
  const record = (fn: string) => (principal: Principal, input?: unknown) => { calls.push({ fn, principal, input }); return ok({}); };
  const list: GrantList = opts.list ?? { role: "MEMBER", trendsEnabled: true, grants: [] };
  const store = {
    listGrants: (principal: Principal, scope: "mine" | "location") => { calls.push({ fn: "listGrants", principal, input: scope }); return Promise.resolve({ ok: true, data: list } as StoreResult<GrantList>); },
    createGrant: record("createGrant"), updateGrant: record("updateGrant"), revokeGrant: record("revokeGrant"), openLease: record("openLease"),
    renewLease: record("renewLease"), stopLease: record("stopLease"), stopAll: record("stopAll"),
  };
  const service = createDeviceService({
    store: store as never, getAccess: async () => opts.access === undefined ? access() : opts.access, isImpersonating: async () => opts.impersonating ?? false,
    env: ON, now: () => NOW,
  });
  return { service, calls };
}
const create: DeviceCommand = { action: "create", operation: "local_browser_read", deviceKind: "mac_companion", deviceId: DEVICE, platforms: ["youtube"] };
const code = (r: { ok: boolean; error?: { code: string } }) => r.ok ? "ok" : r.error?.code;

test("the actor is the signed-in account, never a request field", async () => {
  const { service, calls } = setup();
  assert.equal((await service.command("loc_a", create)).ok, true);
  assert.deepEqual(calls[0].principal, { app: "estio", locationId: "loc_a", userId: "user_a" });
});

test("no access, a non-member, another Location and an impersonation session are all refused", async () => {
  assert.equal(code(await setup({ access: null }).service.command("loc_a", create)), "not_member");
  assert.equal(code(await setup({ access: access({ member: false }) }).service.command("loc_a", create)), "not_member");
  assert.equal(code(await setup().service.command("loc_other", create)), "not_member");
  const impersonated = setup({ impersonating: true });
  assert.equal(code(await impersonated.service.command("loc_a", create)), "impersonating");
  assert.equal(code(await impersonated.service.summary("loc_a")), "impersonating");
  assert.equal(impersonated.calls.length, 0);
});

test("creating, updating and opening need Trends on; stopping and revoking never do", async () => {
  const off = setup({ access: access({ enabled: false }) });
  assert.equal(code(await off.service.command("loc_a", create)), "trends_disabled");
  assert.equal(code(await off.service.command("loc_a", { action: "open_lease", grantId: GRANT, expectedVersion: 1, sessionId: "session-0001", platform: "youtube" })), "trends_disabled");
  assert.equal(code(await off.service.command("loc_a", { action: "renew_lease", leaseId: GRANT })), "trends_disabled");
  assert.equal(off.calls.length, 0);
  assert.equal((await off.service.command("loc_a", { action: "revoke", grantId: GRANT })).ok, true);
  assert.equal((await off.service.command("loc_a", { action: "stop_lease", leaseId: GRANT })).ok, true);
  assert.equal((await off.service.command("loc_a", { action: "stop_all" })).ok, true);
  assert.deepEqual(off.calls.map(c => c.fn), ["revokeGrant", "stopLease", "stopAll"]);
  const unavailable = setup({ access: access({ available: false, enabled: false }) });
  assert.equal(code(await unavailable.service.command("loc_a", create)), "trends_disabled");
  assert.equal((await unavailable.service.command("loc_a", { action: "stop_all" })).ok, true);
});

test("an invalid create is refused before the store sees it", async () => {
  const { service, calls } = setup();
  const tooLong = await service.command("loc_a", { ...create, expiresAt: new Date(NOW.getTime() + 31 * 86_400_000).toISOString() });
  assert.equal(code(tooLong), "invalid_request");
  const android = await service.command("loc_a", { ...create, deviceKind: "android_relay" });
  assert.equal(code(android), "device_unsupported");
  const local = await service.command("loc_a", { ...create, destinations: ["youtube.com"] });
  assert.equal(code(local), "invalid_request");
  assert.equal(calls.length, 0);
});

test("a location summary needs an admin", async () => {
  assert.equal(code(await setup().service.summary("loc_a", "location")), "role_required");
  const admin = setup({ access: access({ isAdmin: true }) });
  assert.equal((await admin.service.summary("loc_a", "location")).ok, true);
  assert.equal(admin.calls[0].input, "location");
});

test("an update takes the operation from the account's own grant", async () => {
  const grant = {
    id: GRANT, app: "estio" as const, connectionId: null, deviceKind: "mac_companion" as const, deviceId: DEVICE, operation: "local_browser_read" as const, platforms: ["youtube" as const],
    destinations: [], limits: { bytes: 1, seconds: 60, requests: 1 }, version: 3, createdAt: "2026-12-18T10:00:00.000Z", expiresAt: "2026-12-25T10:00:00.000Z",
    revokedAt: null, revokeReason: null, status: "active" as const, mine: true, device: { label: "Mac", found: true, supported: true, online: true, why: "ok" }, leases: [],
  };
  const update: DeviceCommand = { action: "update", grantId: GRANT, expectedVersion: 3, platforms: ["youtube"], expiresAt: new Date(NOW.getTime() + 3 * 86_400_000).toISOString() };
  const mine = setup({ list: { role: "MEMBER", trendsEnabled: true, grants: [grant] } });
  assert.equal((await mine.service.command("loc_a", update)).ok, true);
  const call = mine.calls.find(c => c.fn === "updateGrant");
  assert.equal((call?.input as { operation: string }).operation, "local_browser_read");
  const theirs = setup({ list: { role: "ADMIN", trendsEnabled: true, grants: [{ ...grant, mine: false }] } });
  assert.equal(code(await theirs.service.command("loc_a", update)), "grant_not_found");
  assert.equal(code(await setup().service.command("loc_a", update)), "grant_not_found");
});

test("the summary carries the switches and the selected route", async () => {
  const { service } = setup({ list: { role: "MEMBER", trendsEnabled: true, grants: [] } });
  const result = await service.summary("loc_a");
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.data.switches.devices, true);
    assert.equal(result.data.switches.operations.local_browser_read, false);
    assert.equal(result.data.switches.remoteExecutionVerified, false);
    assert.deepEqual(result.data.routes, []);
  }
  assert.equal(deviceFailure("not_member").status, 403);
});
