import assert from "node:assert/strict";
import test from "node:test";
import type { RenewOutcome } from "./trends-browser-api";
import { createLeaseRunner, type LeaseApi, type LeaseWorkContext } from "./trends-browser-lease";

const T0 = 1_800_000_000_000;
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

/** A fake clock. `sleep` advances time by the wait (plus an optional jump) and yields, so a lease run takes milliseconds. */
function clock() {
  let t = T0; let jump = 0;
  return {
    now: () => t,
    advance: (ms: number) => { t += ms; },
    jumpOnNextTick: (ms: number) => { jump = ms; },
    sleep: async (ms: number, signal: AbortSignal) => { if (signal.aborted) return; t += ms + jump; jump = 0; await tick(); },
  };
}
function fakeApi(script: (call: number) => RenewOutcome = () => ({ kind: "ok", expiresAt: T0 + 600_000 })) {
  const renews: Array<{ id: string; usage: { bytes: number; requests: number } }> = [];
  const stops: string[] = [];
  const api: LeaseApi = {
    renew: async (id, usage) => { renews.push({ id, usage }); return script(renews.length); },
    stop: async id => { stops.push(id); return true; },
  };
  return { api, renews, stops };
}
const lease = (over: Partial<{ id: string; expiresAt: number; profileId: string | null }> = {}) => ({ id: "lease-1", expiresAt: T0 + 600_000, profileId: null, ...over });
/** Work that runs until the fake clock reaches `until`, or its signal aborts. Observes the signal, as real work must. */
const workUntil = (clk: ReturnType<typeof clock>, until: number, seen?: { aborted?: boolean; at?: number }) => async ({ signal }: LeaseWorkContext) => {
  while (clk.now() < until) {
    if (signal.aborted) { if (seen) { seen.aborted = true; seen.at = clk.now(); } throw signal.reason; }
    await tick();
  }
  return "finished";
};
const runner = (clk: ReturnType<typeof clock>, api: LeaseApi, extra: Partial<Parameters<typeof createLeaseRunner>[0]> = {}) =>
  createLeaseRunner({ api, now: clk.now, sleep: clk.sleep, heartbeatMs: 15_000, tickMs: 1_000, graceMs: 20, ...extra });

test("work that finishes inside the lease ends it with the last usage", async () => {
  const clk = clock(); const { api, renews, stops } = fakeApi();
  const result = await runner(clk, api).run(lease(), async ({ signal, usage }) => {
    usage.addBytes(1000); usage.addRequests(2);
    await workUntil(clk, T0 + 40_000)({ signal, usage });
    usage.addBytes(500); usage.addRequests(1);
    return 42;
  });
  assert.deepEqual(result, { ok: true, value: 42 });
  assert.ok(renews.length >= 2, "heartbeats ran while the work did");
  assert.deepEqual(stops, ["lease-1"], "the Mac ends its own lease");
  const total = renews.reduce((sum, r) => ({ bytes: sum.bytes + r.usage.bytes, requests: sum.requests + r.usage.requests }), { bytes: 0, requests: 0 });
  assert.deepEqual(total, { bytes: 1500, requests: 3 }, "every byte and request is reported exactly once");
});

test("a server stop mid-operation stops the work within one heartbeat and does not call stop back", async () => {
  const clk = clock(); const seen: { aborted?: boolean; at?: number } = {};
  const { api, stops, renews } = fakeApi(call => call >= 2 ? { kind: "denied", reason: "lease_stopped" } : { kind: "ok", expiresAt: T0 + 600_000 });
  const result = await runner(clk, api).run(lease(), workUntil(clk, T0 + 10 * 60_000, seen));
  assert.deepEqual(result, { ok: false, reason: "server_stopped", detail: "lease_stopped" });
  assert.equal(seen.aborted, true, "the work saw the abort");
  assert.ok(seen.at! - T0 <= 2 * 15_000 + 1_000, `the work stopped ${seen.at! - T0} ms in: the second heartbeat plus a tick`);
  assert.equal(renews.length, 2);
  assert.deepEqual(stops, [], "the server already stopped it");
});

test("a revoked grant, a removed member and a limit all arrive as the same server denial", async () => {
  for (const reason of ["grant_revoked", "not_member", "limit_reached", "operation_disabled", "companion_update_required", "device_offline"]) {
    const clk = clock(); const { api } = fakeApi(() => ({ kind: "denied", reason }));
    const result = await runner(clk, api).run(lease(), workUntil(clk, T0 + 10 * 60_000));
    assert.deepEqual(result, { ok: false, reason: "server_stopped", detail: reason });
  }
});

test("sleep: a clock jump past the expiry stops the work and the lease is never resumed", async () => {
  const clk = clock(); const { api, stops } = fakeApi();
  const r = runner(clk, api);
  let ticks = 0;
  const sleepJump = { ...clk, sleep: async (ms: number, signal: AbortSignal) => { if (++ticks === 5) clk.jumpOnNextTick(20 * 60_000); return clk.sleep(ms, signal); } };
  const sleeping = createLeaseRunner({ api, now: clk.now, sleep: sleepJump.sleep, heartbeatMs: 15_000, tickMs: 1_000, graceMs: 20 });
  const result = await sleeping.run(lease(), workUntil(clk, T0 + 60 * 60_000));
  assert.deepEqual(result, { ok: false, reason: "sleep" });
  assert.deepEqual(stops, ["lease-1"]);
  assert.equal(sleeping.hasStopped("lease-1"), true);
  // The same lease again, even though the server clock might still call it valid: refused. Only a new lease runs.
  clk.advance(-20 * 60_000);
  assert.deepEqual(await sleeping.run(lease(), async () => "again"), { ok: false, reason: "already_stopped" });
  assert.deepEqual(await sleeping.run(lease({ id: "lease-2", expiresAt: clk.now() + 600_000 }), async () => "fresh"), { ok: true, value: "fresh" });
  void r;
});

test("a small clock drift is not a sleep, and a clock moving backwards is", async () => {
  const clk = clock(); const { api } = fakeApi();
  let n = 0;
  const drifting = createLeaseRunner({ api, now: clk.now, graceMs: 20, heartbeatMs: 15_000, tickMs: 1_000, sleep: async (ms, signal) => { if (++n === 3) clk.jumpOnNextTick(3_000); return clk.sleep(ms, signal); } });
  assert.deepEqual(await drifting.run(lease(), workUntil(clk, T0 + 30_000)), { ok: true, value: "finished" });
  const clk2 = clock();
  let m = 0;
  const backwards = createLeaseRunner({ api, now: clk2.now, graceMs: 20, sleep: async (ms, signal) => { if (++m === 3) clk2.jumpOnNextTick(-60_000); return clk2.sleep(ms, signal); } });
  assert.deepEqual(await backwards.run(lease(), workUntil(clk2, T0 + 60 * 60_000)), { ok: false, reason: "sleep" });
});

test("a lease that is already past its expiry never starts the work", async () => {
  const clk = clock(); const { api, stops } = fakeApi();
  let started = false;
  const result = await runner(clk, api).run(lease({ expiresAt: T0 - 1 }), async () => { started = true; return 1; });
  assert.deepEqual(result, { ok: false, reason: "expired" });
  assert.equal(started, false);
  assert.deepEqual(stops, ["lease-1"]);
});

test("the lease expires while the server is unreachable, but an outage alone is not a stop", async () => {
  const clk = clock(); const { api, renews } = fakeApi(call => call <= 3 ? { kind: "unreachable" } : { kind: "ok", expiresAt: T0 + 600_000 });
  const reconnect = await runner(clk, api).run(lease(), workUntil(clk, T0 + 90_000));
  assert.deepEqual(reconnect, { ok: true, value: "finished" }, "the heartbeat recovered");
  assert.ok(renews.length > 3);

  const clk2 = clock(); const gone = fakeApi(() => ({ kind: "unreachable" }));
  const expired = await runner(clk2, gone.api).run(lease({ expiresAt: T0 + 60_000 }), workUntil(clk2, T0 + 3_600_000));
  assert.deepEqual(expired, { ok: false, reason: "expired" });
  assert.deepEqual(gone.stops, ["lease-1"]);
});

test("a heartbeat never extends the lease past what the server says", async () => {
  const clk = clock(); const { api } = fakeApi(() => ({ kind: "ok", expiresAt: T0 + 40_000 }));
  const result = await runner(clk, api).run(lease(), workUntil(clk, T0 + 10 * 60_000));
  assert.deepEqual(result, { ok: false, reason: "expired" }, "the server's shorter expiry wins");
});

test("a changed or removed profile stops the work and the lease", async () => {
  for (const next of ["22222222-2222-4222-8222-222222222222", null]) {
    const clk = clock(); const { api, stops } = fakeApi();
    let id: string | null = "11111111-1111-4111-8111-111111111111"; let n = 0;
    const r = createLeaseRunner({ api, now: clk.now, graceMs: 20, profileId: () => id, sleep: async (ms, signal) => { if (++n === 4) id = next; return clk.sleep(ms, signal); } });
    const result = await r.run(lease({ profileId: "11111111-1111-4111-8111-111111111111" }), workUntil(clk, T0 + 60 * 60_000));
    assert.deepEqual(result, { ok: false, reason: "profile_changed" });
    assert.deepEqual(stops, ["lease-1"]);
  }
  // Work that needs no profile (profileId null) is not tied to one.
  const clk = clock(); const { api } = fakeApi();
  const free = createLeaseRunner({ api, now: clk.now, graceMs: 20, profileId: () => null, sleep: clk.sleep });
  assert.deepEqual(await free.run(lease({ profileId: null }), workUntil(clk, T0 + 20_000)), { ok: true, value: "finished" });
});

test("cancellation (SIGTERM, abort) stops the work and ends the lease", async () => {
  const clk = clock(); const { api, stops } = fakeApi(); const seen: { aborted?: boolean } = {};
  const outer = new AbortController();
  const r = runner(clk, api);
  const running = r.run(lease(), workUntil(clk, T0 + 60 * 60_000, seen), outer.signal);
  await tick(); await tick(); outer.abort();
  assert.deepEqual(await running, { ok: false, reason: "cancelled" });
  assert.equal(seen.aborted, true);
  assert.deepEqual(stops, ["lease-1"]);
  assert.deepEqual(await r.run(lease(), async () => "x"), { ok: false, reason: "already_stopped" });

  const clk2 = clock(); const second = fakeApi(); const already = new AbortController(); already.abort();
  let started = false;
  assert.deepEqual(await runner(clk2, second.api).run(lease(), async () => { started = true; }, already.signal), { ok: false, reason: "cancelled" });
  assert.equal(started, false);
  assert.deepEqual(second.stops, ["lease-1"]);
});

test("work that ignores its signal is abandoned after the grace period", async () => {
  const clk = clock(); const { api } = fakeApi(() => ({ kind: "denied", reason: "lease_stopped" }));
  const result = await runner(clk, api).run(lease(), async () => { await new Promise(() => {}); });
  assert.deepEqual(result, { ok: false, reason: "server_stopped", detail: "lease_stopped" });
});

test("work that throws ends the lease and rethrows", async () => {
  const clk = clock(); const { api, stops } = fakeApi();
  await assert.rejects(runner(clk, api).run(lease(), async () => { throw new Error("page_failed"); }), /page_failed/);
  assert.deepEqual(stops, ["lease-1"]);
});
