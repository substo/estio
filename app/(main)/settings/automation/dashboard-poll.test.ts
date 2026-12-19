import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { automationDashboardPath, automationPollMs, type AutomationDashboard } from "@/lib/studio/automation-dashboard";
import { defaultAutomationSettings } from "@/lib/studio/automation-policy";
import { createDashboardPoll } from "./dashboard-poll";

const asOf = Date.UTC(2026, 11, 19, 12);
const snapshot: AutomationDashboard = {
  asOf, macs: [], moreMacs: false, config: { version: 3, value: defaultAutomationSettings },
  queue: { queued: 1, running: 0, expired: 0, jobs: [{
    id: "job", macId: "mac", href: null, type: "comments", bucket: "comments", status: "queued",
    reason: "server_retry", createdAt: asOf, runAfter: asOf + 2550, hold: null, retryAt: asOf + 2550,
  }] },
};

function harness(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.mock.method(performance, "now", () => Date.now());
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { hidden: false });
  const navigator = { onLine: true };
  t.after(() => stop());
  for (const [name, value] of Object.entries({ window, document, navigator })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const calls: { url: string; init: RequestInit; resolve: (response: Response) => void; reject: (error: Error) => void }[] = [];
  t.mock.method(globalThis, "fetch", (url: string, init: RequestInit) =>
    new Promise<Response>((resolve, reject) => calls.push({ url, init, resolve, reject })));
  const poll = createDashboardPoll("rendered", snapshot);
  const stop = poll.subscribe(() => {});
  const flush = () => new Promise<void>(resolve => setImmediate(resolve));
  async function reply(value: unknown = snapshot, status = 200) {
    calls.at(-1)!.resolve(Response.json(value, { status }));
    await flush();
  }
  return { poll, calls, reply, flush, stop, window, document, navigator, tick: (ms: number) => t.mock.timers.tick(ms) };
}

test("single tenant-bound request, server clock, deadline then normal cadence", async t => {
  const { poll, calls, reply, window, tick } = harness(t);
  window.dispatchEvent(new Event("focus"));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, automationDashboardPath);
  assert.deepEqual(calls[0].init.headers, { "X-Studio-Tenant": "rendered" });
  assert.equal(calls[0].init.cache, "no-store");
  assert.equal(calls[0].init.credentials, "same-origin");
  await reply();
  tick(1000);
  assert.equal(poll.read()?.now, asOf + 1000);
  tick(1549);
  assert.equal(calls.length, 1);
  tick(1);
  assert.equal(calls.length, 2);
  await reply({ ...snapshot, asOf: asOf + 2550 });
  tick(automationPollMs - 1);
  assert.equal(calls.length, 2);
  tick(1);
  assert.equal(calls.length, 3);
});

test("hidden tabs and unmount abort pending work and ignore late data or denial", async t => {
  const { poll, calls, reply, document, window, tick, stop } = harness(t);
  document.hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.ok(calls[0].init.signal?.aborted);
  tick(60_000);
  window.dispatchEvent(new Event("focus"));
  assert.equal(calls.length, 1);
  await reply({}, 409);
  document.hidden = false;
  document.dispatchEvent(new Event("visibilitychange"));
  await reply();
  assert.equal(poll.read()?.status, "live");
  window.dispatchEvent(new Event("focus"));
  assert.equal(calls.length, 3);
  stop();
  assert.ok(calls[2].init.signal?.aborted);
  await reply({ ...snapshot, asOf: asOf + 20 });
  tick(60_000);
  window.dispatchEvent(new Event("focus"));
  assert.equal(poll.read()?.snapshot.asOf, asOf);
  assert.equal(calls.length, 3);
});

for (const status of [400, 401, 403, 409]) {
  test(`HTTP ${status} clears all visible tenant state and stops retries`, async t => {
    const { poll, calls, reply, window, tick } = harness(t);
    await reply({}, status);
    assert.equal(poll.read(), null);
    window.dispatchEvent(new Event("focus"));
    poll.onSaved();
    await poll.refresh();
    tick(120_000);
    assert.equal(calls.length, 1);
  });
}

test("failed, malformed and hung reads preserve counts with backoff and manual retry", async t => {
  const { calls, reply, poll, tick, flush } = harness(t);
  await reply({}, 503);
  assert.equal(poll.read()?.status, "stale");
  assert.equal(poll.read()?.snapshot.queue.queued, 1);
  tick(automationPollMs);
  calls[1].reject(new Error("network"));
  await flush();
  tick(2 * automationPollMs - 1);
  assert.equal(calls.length, 2);
  tick(1);
  await reply({ ...snapshot, queue: {} });
  assert.equal(poll.read()?.status, "stale");
  void poll.refresh();
  assert.equal(poll.read()?.refreshing, true);
  tick(automationPollMs);
  assert.ok(calls[3].init.signal?.aborted);
  assert.equal(poll.read()?.refreshing, false);
  void poll.refresh();
  await reply();
  assert.equal(poll.read()?.status, "live");
});

test("offline pauses timers, online refreshes, and a regressed version cannot replace newer data", async t => {
  const { calls, reply, window, tick, navigator, poll } = harness(t);
  const newer = { ...snapshot, config: { ...snapshot.config, version: 4 } };
  await reply(newer);
  assert.equal(poll.read()?.formConfig.version, 3);
  assert.equal(poll.read()?.snapshot.config.version, 4);
  navigator.onLine = false;
  window.dispatchEvent(new Event("offline"));
  tick(60_000);
  assert.equal(poll.read()?.status, "offline");
  assert.equal(calls.length, 1);
  navigator.onLine = true;
  window.dispatchEvent(new Event("online"));
  await reply(snapshot);
  assert.equal(poll.read()?.status, "stale");
  assert.equal(poll.read()?.snapshot.config.version, 4);
});

test("a successful save supersedes a pending poll and survives a failed readback", async t => {
  const { calls, reply, poll } = harness(t);
  poll.onSaved();
  assert.ok(calls[0].init.signal?.aborted);
  assert.equal(calls.length, 2);
  await reply({}, 503);
  assert.equal(poll.read()?.awaitingSave, true);
  assert.equal(poll.read()?.formConfig.version, 3);
  void poll.refresh();
  await reply({ ...snapshot, config: { ...snapshot.config, version: 4 } });
  assert.equal(poll.read()?.formConfig.version, 4);
  assert.equal(poll.read()?.awaitingSave, false);
});

test("Mac deadlines trigger an early refresh even when the queue is empty", async t => {
  const { calls, reply, tick } = harness(t);
  const mac = {
    holds: { media: { reason: "hourly_limit", retryAt: asOf + 4000 } },
    platformRetryAt: asOf + 3000, delay: { current: { eligibleAt: asOf + 1250 } },
  };
  const idle = { ...snapshot, queue: { queued: 0, running: 0, expired: 0, jobs: [] }, macs: [mac] };
  await reply(idle);
  tick(1249);
  assert.equal(calls.length, 1);
  tick(1);
  assert.equal(calls.length, 2);
  await reply({ ...idle, asOf: asOf + 1250 });
  tick(1750);
  assert.equal(calls.length, 3);
  await reply({ ...idle, asOf: asOf + 3000 });
  tick(1000);
  assert.equal(calls.length, 4);
});

test("check-in expiry requests a fresh report and a slow read keeps the server clock moving", async t => {
  const { calls, reply, poll, tick } = harness(t);
  const mac = { online: true, seenAt: asOf - 88_750, holds: { comments: { reason: "verification" } } };
  await reply({ ...snapshot, macs: [mac] });
  tick(1249);
  assert.equal(calls.length, 1);
  tick(1);
  assert.equal(calls.length, 2);
  assert.equal(poll.read()?.now, asOf + 1250);
  tick(2000);
  assert.equal(poll.read()?.now, asOf + 3250);
  assert.equal(calls.length, 2);
});
