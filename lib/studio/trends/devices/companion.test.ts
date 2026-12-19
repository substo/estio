import assert from "node:assert/strict";
import test from "node:test";
import { safeDeviceCapabilities } from "../../devices-policy";
import { MIN_TRENDS_BROWSER_PROTOCOL, TRENDS_BROWSER_PROTOCOL_VERSION, companionAllows, readTrendsBrowserCapability, trendsBrowserCapability } from "./companion";

const ID = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";
const report = (trendsBrowser: unknown) => ({ trendsBrowser });

test("the protocol starts at 1 and the server minimum is not above what the companion speaks", () => {
  assert.equal(TRENDS_BROWSER_PROTOCOL_VERSION, 1);
  assert.ok(MIN_TRENDS_BROWSER_PROTOCOL <= TRENDS_BROWSER_PROTOCOL_VERSION);
});

test("a companion with a ready profile lists both operations, one without lists share only", () => {
  const ready = trendsBrowserCapability({ state: "ready", id: ID });
  assert.deepEqual(ready, { protocolVersion: 1, operations: ["local_browser_share", "local_browser_read"], profile: "ready", profileId: ID });
  const missing = trendsBrowserCapability({ state: "missing", id: null });
  assert.deepEqual(missing, { protocolVersion: 1, operations: ["local_browser_share"], profile: "missing", profileId: null });
  // A ready state with a bad id is not ready.
  assert.equal(trendsBrowserCapability({ state: "ready", id: "not-a-uuid" }).profile, "missing");
});

test("negotiation: missing, old and current versions", () => {
  assert.equal(companionAllows({}, "local_browser_share"), false, "an older companion reports nothing");
  assert.equal(companionAllows(null, "local_browser_share"), false);
  assert.equal(companionAllows(report({ protocolVersion: 0, operations: ["local_browser_share"] }), "local_browser_share"), false);
  assert.equal(companionAllows(report({ protocolVersion: 1, operations: ["local_browser_share"] }), "local_browser_share"), true);
  assert.equal(companionAllows(report({ protocolVersion: 3, operations: ["local_browser_share"] }), "local_browser_share"), true);
  assert.equal(companionAllows(report({ protocolVersion: 1, operations: ["local_browser_share"] }), "local_browser_read"), false, "an operation the companion does not list");
  assert.equal(companionAllows(report({ protocolVersion: 1, operations: ["local_browser_share"] }), "local_browser_share", 2), false, "a raised minimum");
  assert.equal(companionAllows(report({ protocolVersion: "1", operations: ["local_browser_share"] }), "local_browser_share"), false, "a string is not a version");
  assert.equal(companionAllows(report({ protocolVersion: 1.5, operations: ["local_browser_share"] }), "local_browser_share"), false);
});

test("a heartbeat stores only the whitelisted shape", () => {
  const stored = safeDeviceCapabilities({ platform: "darwin", trendsBrowser: { protocolVersion: 1, operations: ["local_browser_share", "device_relay", "x"], profile: "ready", profileId: ID, cookies: "secret", extra: { a: 1 } } });
  assert.deepEqual(stored.trendsBrowser, { protocolVersion: 1, operations: ["local_browser_share"], profile: "ready", profileId: ID });
  assert.equal(safeDeviceCapabilities({ trendsBrowser: { protocolVersion: "1" } }).trendsBrowser, undefined);
  assert.equal(safeDeviceCapabilities({ trendsBrowser: "yes" }).trendsBrowser, undefined);
  assert.equal(safeDeviceCapabilities({}).trendsBrowser, undefined, "an older companion adds nothing");
  // A profile that claims ready with no valid id is reported missing.
  assert.deepEqual(readTrendsBrowserCapability({ protocolVersion: 1, operations: [], profile: "ready", profileId: "x" }), { protocolVersion: 1, operations: [], profile: "missing", profileId: null });
});
