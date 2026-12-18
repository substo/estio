import assert from "node:assert/strict";
import test from "node:test";
import { DEVICE_SWITCH_NAMES, deviceSwitches, operationDenial, remoteVerified } from "./switches";

const LOC = "loc_a";

test("everything is off by default", () => {
  const s = deviceSwitches(LOC, {});
  assert.equal(s.devices, false);
  assert.deepEqual(Object.values(s.operations), [false, false, false, false]);
  assert.equal(s.remoteExecutionVerified, false);
  assert.equal(remoteVerified({}), false);
});

test("the main switch needs the exact value and an allowlisted Location", () => {
  const base = { [DEVICE_SWITCH_NAMES.devices]: "1", [DEVICE_SWITCH_NAMES.locations]: `other, ${LOC} ` };
  assert.equal(deviceSwitches(LOC, base).devices, true);
  assert.equal(deviceSwitches("loc_b", base).devices, false, "not allowlisted");
  assert.equal(deviceSwitches(LOC, { ...base, [DEVICE_SWITCH_NAMES.devices]: "true" }).devices, false);
  assert.equal(deviceSwitches(LOC, { ...base, [DEVICE_SWITCH_NAMES.devices]: "0" }).devices, false);
  assert.equal(deviceSwitches(LOC, { [DEVICE_SWITCH_NAMES.devices]: "1" }).devices, false, "an empty allowlist means no Location");
  assert.equal(deviceSwitches(LOC, { [DEVICE_SWITCH_NAMES.locations]: LOC }).devices, false);
});

test("Send to Trends needs only the main switch; the other operations each need their own", () => {
  const main = { [DEVICE_SWITCH_NAMES.devices]: "1", [DEVICE_SWITCH_NAMES.locations]: LOC };
  assert.deepEqual(deviceSwitches(LOC, main).operations, { local_browser_share: true, local_browser_read: false, device_relay: false, cloud_browser: false });
  const all = { ...main, [DEVICE_SWITCH_NAMES.local_browser_read]: "1", [DEVICE_SWITCH_NAMES.device_relay]: "1", [DEVICE_SWITCH_NAMES.cloud_browser]: "1" };
  assert.deepEqual(Object.values(deviceSwitches(LOC, all).operations), [true, true, true, true]);
  // An operation switch alone does nothing without the main switch.
  assert.deepEqual(Object.values(deviceSwitches(LOC, { [DEVICE_SWITCH_NAMES.device_relay]: "1" }).operations), [false, false, false, false]);
});

test("operation denials are typed", () => {
  const main = { [DEVICE_SWITCH_NAMES.devices]: "1", [DEVICE_SWITCH_NAMES.locations]: LOC };
  assert.equal(operationDenial("local_browser_share", LOC, {})?.code, "devices_disabled");
  assert.equal(operationDenial("local_browser_share", LOC, main), null);
  assert.equal(operationDenial("device_relay", LOC, main)?.code, "operation_disabled");
  assert.equal(operationDenial("device_relay", LOC, { ...main, [DEVICE_SWITCH_NAMES.device_relay]: "1" }), null);
});

test("remote execution verification is separate and defaults to false", () => {
  const all = { [DEVICE_SWITCH_NAMES.devices]: "1", [DEVICE_SWITCH_NAMES.locations]: LOC, [DEVICE_SWITCH_NAMES.device_relay]: "1", [DEVICE_SWITCH_NAMES.cloud_browser]: "1" };
  assert.equal(deviceSwitches(LOC, all).remoteExecutionVerified, false, "turning the operations on never verifies remote execution");
  assert.equal(remoteVerified({ ...all, [DEVICE_SWITCH_NAMES.remoteVerified]: "1" }), true);
  assert.equal(remoteVerified({ ...all, [DEVICE_SWITCH_NAMES.remoteVerified]: "yes" }), false);
});

test("the switch names are the ones documented", () => {
  assert.deepEqual({ ...DEVICE_SWITCH_NAMES }, {
    devices: "STUDIO_TRENDS_DEVICES_ENABLED", locations: "STUDIO_TRENDS_DEVICES_LOCATION_IDS",
    local_browser_read: "STUDIO_TRENDS_DEVICES_LOCAL_BROWSER_READ_ENABLED", device_relay: "STUDIO_TRENDS_DEVICES_DEVICE_RELAY_ENABLED",
    cloud_browser: "STUDIO_TRENDS_DEVICES_CLOUD_BROWSER_ENABLED", remoteVerified: "STUDIO_TRENDS_REMOTE_EXECUTION_VERIFIED",
  });
});
