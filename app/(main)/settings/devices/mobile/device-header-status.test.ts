import assert from "node:assert/strict";
import test from "node:test";
import { getDeviceHeaderStatus, phoneOnline } from "./device-header-status";

const android = { paired: true, status: "online", platform: "android", lastSeenAt: new Date().toISOString(), capabilities: [] };

test("loading, pending pairings and stale check-ins never count as connected phones", () => {
  const pending = { ...android, paired: false };
  const stale = { ...android, lastSeenAt: "2020-01-01T00:00:00Z" };
  assert.equal(getDeviceHeaderStatus([], true), "Checking phones…");
  assert.equal(getDeviceHeaderStatus([pending], false), "No phones paired yet.");
  assert.equal(getDeviceHeaderStatus([pending, stale], false), "0 of 1 online");
  assert.equal(getDeviceHeaderStatus([pending, stale, android], false), "1 of 2 online");
  assert.equal(phoneOnline({ ...android, lastSeenAt: null }), false);
  assert.equal(phoneOnline({ ...android, status: "offline" }), false);
});

test("Android, interactive iPhone and the carrier pilot have distinct heartbeat limits", () => {
  const ios = { ...android, platform: "ios", capabilities: ["interactive_sms"] };
  const pilot = { ...ios, capabilities: ["ios_carrier_sms"] };
  const seen = Date.parse(android.lastSeenAt);
  assert.equal(phoneOnline(pilot, seen + 30_001), false);
  assert.equal(phoneOnline(android, seen + 60_001), false);
  assert.equal(phoneOnline(ios, seen + 60_001), true);
  assert.equal(phoneOnline(ios, seen + 120_001), false);
});
