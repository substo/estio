import assert from "node:assert/strict";
import test from "node:test";
import { deriveWorkspaceStatus, heartbeatMaxAge, inventoryMaxAge, pendingBlockers } from "./status";

const now = Date.parse("2026-12-19T10:00:00.000Z");
const clock = { state: "loaded", receivedAt: now, now } as const;
const time = (offset: number) => new Date(now + offset).toISOString();
const head = "a".repeat(40);

test("queue state, heartbeat and inventory report independently", () => {
  const onlineWhilePaused = deriveWorkspaceStatus({ paused: true, worker: { lastSeenAt: time(-1000) } }, clock);
  assert.deepEqual(onlineWhilePaused, {
    queue: "paused", heartbeat: { state: "recent", at: now - 1000 }, inventory: { state: "missing" },
  });
  const inventoryOnly = deriveWorkspaceStatus({ paused: false, worker: { scannedAt: time(0), head } }, clock);
  assert.deepEqual(inventoryOnly, {
    queue: "enabled", heartbeat: { state: "missing" }, inventory: { state: "recent", at: now, head },
  });
});

test("heartbeat and inventory age out without requiring a new snapshot", () => {
  const control = { paused: false, worker: { lastSeenAt: time(0), scannedAt: time(0), head } };
  assert.equal(deriveWorkspaceStatus(control, { ...clock, now: now + heartbeatMaxAge - 1 }).heartbeat.state, "recent");
  assert.equal(deriveWorkspaceStatus(control, { ...clock, now: now + heartbeatMaxAge }).heartbeat.state, "old");
  assert.equal(deriveWorkspaceStatus(control, { ...clock, now: now + inventoryMaxAge - 1 }).inventory.state, "recent");
  assert.deepEqual(deriveWorkspaceStatus(control, { ...clock, now: now + inventoryMaxAge }).inventory,
    { state: "old", at: now, head });
});

test("malformed and future timestamps cannot confirm contact or inventory", () => {
  for (const value of ["", 0, "yesterday", "2026-02-30T10:00:00.000Z", "2026-12-19T09:00:00"]) {
    const status = deriveWorkspaceStatus({ paused: false, worker: { lastSeenAt: value, scannedAt: value, head } }, clock);
    assert.equal(status.heartbeat.state, "invalid", String(value));
    assert.equal(status.inventory.state, "invalid", String(value));
  }
  const future = deriveWorkspaceStatus({
    paused: false, worker: { lastSeenAt: time(1), scannedAt: time(1), head },
  }, { ...clock, now: now + 2000 });
  assert.equal(future.heartbeat.state, "future");
  assert.equal(future.inventory.state, "future");
  assert.equal(deriveWorkspaceStatus({ paused: false, worker: { head } }, clock).inventory.state, "missing");
  for (const invalidHead of [undefined, "", "main"]) {
    assert.equal(deriveWorkspaceStatus({ paused: false, worker: { scannedAt: time(0), head: invalidHead } }, clock).inventory.state, "invalid");
  }
});

test("initial load, absent control, and failed refresh never confirm the queue or cached readings", () => {
  const cached = { paused: false, worker: { lastSeenAt: time(0), scannedAt: time(0), head } };
  for (const status of [
    deriveWorkspaceStatus(null, { state: "loading" }),
    deriveWorkspaceStatus(null, clock),
    deriveWorkspaceStatus(cached, { state: "failed" }),
  ]) {
    assert.equal(status.heartbeat.state, "unconfirmed");
    assert.equal(status.inventory.state, "unconfirmed");
  }
  assert.equal(deriveWorkspaceStatus(null, { state: "loading" }).queue, "loading");
  assert.equal(deriveWorkspaceStatus(null, clock).queue, "unavailable");
  assert.equal(deriveWorkspaceStatus(cached, { state: "failed" }).queue, "unconfirmed");
});

test("only pending work makes queue or heartbeat status a blocker", () => {
  const paused = deriveWorkspaceStatus({ paused: true }, clock);
  const enabled = deriveWorkspaceStatus({ paused: false }, clock);
  const clear = { pausedQueue: false, workerContact: false };
  assert.deepEqual(pendingBlockers(paused, [{ state: "proposed" }, { state: "external-working" }], [{ state: "idle" }]), clear);
  assert.deepEqual(pendingBlockers(enabled, [], []), clear);
  assert.deepEqual(pendingBlockers(paused, [{ state: "approved" }], []), { pausedQueue: true, workerContact: false });
  assert.deepEqual(pendingBlockers(enabled, [{ state: "approved" }], []), { pausedQueue: false, workerContact: true });
  assert.equal(pendingBlockers(paused, [], [{ state: "queued" }]).workerContact, true);
  assert.equal(pendingBlockers(paused, [{ state: "done", workflow: "queued" }], []).workerContact, true);
  assert.equal(pendingBlockers(paused, [{ state: "working" }], []).workerContact, true);
  assert.deepEqual(pendingBlockers(deriveWorkspaceStatus(null, { state: "failed" }), [{ state: "approved" }], [{ state: "queued" }]), clear);
});
