import assert from "node:assert/strict";
import { test } from "node:test";
import { describeMac } from "./mac-status";

const now = Date.parse("2026-12-17T10:00:00Z");
const heartbeat = new Date(now - 80_000).toISOString();

test("a recent heartbeat means connected until the heartbeat expires", () => {
  assert.deepEqual(describeMac(true, heartbeat, now), {
    state: "connected", checkedAt: now, expiresAt: now + 10_000,
  });
  assert.equal(describeMac(true, heartbeat, now + 10_000).state, "offline");
});

test("refresh windows are bounded for connected, offline and unpaired Macs", () => {
  const cases = [
    { paired: true, seen: new Date(now).toISOString(), state: "connected" },
    { paired: true, seen: null, state: "offline" },
    { paired: true, seen: "invalid", state: "offline" },
    { paired: true, seen: new Date(now + 1000).toISOString(), state: "offline" },
    { paired: false, seen: null, state: "unpaired" },
  ];
  for (const { paired, seen, state } of cases) {
    assert.deepEqual(describeMac(paired, seen, now), { state, checkedAt: now, expiresAt: now + 60_000 });
  }
});
