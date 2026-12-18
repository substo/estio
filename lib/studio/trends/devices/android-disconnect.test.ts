import assert from "node:assert/strict";
import test from "node:test";
import { disconnectAndroidTrendsAccess } from "./android-disconnect";

test("an unlinked Android phone is disconnected for both apps, with its grants revoked", async () => {
  const calls: unknown[] = [];
  const store = { disconnectDevice: async (input: unknown) => { calls.push(input); return { ok: true, data: { revokedGrants: 1, stoppedLeases: 2 } }; } };
  const total = await disconnectAndroidTrendsAccess(store as never, { locationId: "loc-1", deviceId: "dev-1" });
  assert.deepEqual(total, { revokedGrants: 2, stoppedLeases: 4 });
  assert.deepEqual(calls, ["estio", "substo"].map(app => ({ app, locationId: "loc-1", deviceKind: "android_relay", deviceId: "dev-1", reason: "device_revoked", revokeGrants: true })));
});

test("a failure in one app is logged by code only and the other app is still handled", async () => {
  const logs: string[] = []; let n = 0;
  const store = { disconnectDevice: async () => { n += 1; if (n === 1) throw new Error("secret detail"); return { ok: true, data: { revokedGrants: 1, stoppedLeases: 0 } }; } };
  const total = await disconnectAndroidTrendsAccess(store as never, { locationId: "loc-1", deviceId: "dev-1" }, e => logs.push(e));
  assert.deepEqual(total, { revokedGrants: 1, stoppedLeases: 0 });
  assert.deepEqual(logs, ["android_trends_disconnect_failed"]);
});

test("a refused disconnect is logged by code and counts for nothing", async () => {
  const logs: string[] = [];
  const store = { disconnectDevice: async () => ({ ok: false, error: { reason: "not_member" } }) };
  assert.deepEqual(await disconnectAndroidTrendsAccess(store as never, { locationId: "loc-1", deviceId: "dev-1" }, e => logs.push(e)), { revokedGrants: 0, stoppedLeases: 0 });
  assert.deepEqual(logs, ["android_trends_disconnect_refused", "android_trends_disconnect_refused"]);
});
