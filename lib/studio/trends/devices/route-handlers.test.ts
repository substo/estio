import assert from "node:assert/strict";
import test from "node:test";
import { deviceFailure } from "./policy";
import { createDeviceLeaseRouteHandlers, createDeviceRouteHandlers, type DeviceAuthority } from "./route-handlers";

const ORIGIN = "https://estio.co";
const LEASE = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";
const post = (body: unknown, headers: Record<string, string> = {}) => new Request(`${ORIGIN}/api/studio/trends/devices`, {
  method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, host: "estio.co", "x-forwarded-host": "estio.co", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
});

function fake(result: unknown = { ok: true, data: { done: true } }) {
  const calls: unknown[][] = [];
  return {
    calls,
    service: {
      summary: async (...args: unknown[]) => { calls.push(["summary", ...args]); return result as never; },
      command: async (...args: unknown[]) => { calls.push(["command", ...args]); return result as never; },
    },
  };
}
const json = async (response: Response) => ({ status: response.status, cache: response.headers.get("cache-control"), body: await response.json() as Record<string, unknown> });

test("the summary route reads the scope and replies no-store", async () => {
  const { service, calls } = fake({ ok: true, data: { routes: [] } });
  const handlers = createDeviceRouteHandlers(service);
  const reply = await json(await handlers.summary(new Request(`${ORIGIN}/api/studio/trends/devices?scope=location`), "loc_a"));
  assert.equal(reply.status, 200);
  assert.equal(reply.cache, "no-store");
  assert.deepEqual(calls[0], ["summary", "loc_a", "location"]);
  await handlers.summary(new Request(`${ORIGIN}/api/studio/trends/devices?scope=everything`), "loc_a");
  assert.deepEqual(calls[1], ["summary", "loc_a", "mine"]);
});

test("a failure carries its reason and message, not database text", async () => {
  const { service } = fake({ ok: false, error: deviceFailure("device_offline", { why: "paused" }) });
  const handlers = createDeviceRouteHandlers(service);
  const reply = await json(await handlers.command(post({ action: "stop_all" }), "loc_a"));
  assert.equal(reply.status, 409);
  assert.equal(reply.body.reason, "device_offline");
  assert.deepEqual(reply.body.detail, { why: "paused" });
  assert.match(String(reply.body.error), /offline/);
});

test("commands check the origin, the size and the shape", async () => {
  const { service, calls } = fake();
  const handlers = createDeviceRouteHandlers(service);
  const foreign = await json(await handlers.command(post({ action: "stop_all" }, { origin: "https://evil.example" }), "loc_a"));
  assert.equal(foreign.status, 403);
  assert.equal(foreign.body.reason, "origin_blocked");
  assert.equal((await json(await handlers.command(post("{not json"), "loc_a"))).status, 400);
  assert.equal((await json(await handlers.command(post({ action: "create" }), "loc_a"))).body.reason, "invalid_request");
  assert.equal((await json(await handlers.command(post({ action: "stop_all", userId: "someone_else" }), "loc_a"))).status, 400, "no actor field is accepted");
  assert.equal((await json(await handlers.command(post({ action: "stop_all", pad: "x".repeat(9000) }), "loc_a"))).status, 413);
  assert.equal(calls.length, 0);
  assert.equal((await json(await handlers.command(post({ action: "stop_all" }), "loc_a"))).status, 200);
  assert.equal(calls.length, 1);
});

test("a thrown service error becomes an unavailable reply", async () => {
  const handlers = createDeviceRouteHandlers({ summary: async () => { throw new Error("db.internal exploded"); }, command: async () => { throw new Error("x"); } });
  const reply = await json(await handlers.summary(new Request(`${ORIGIN}/api/studio/trends/devices`), "loc_a"));
  assert.equal(reply.status, 503);
  assert.equal(JSON.stringify(reply.body).includes("exploded"), false);
});

function leaseSetup(device: Awaited<ReturnType<DeviceAuthority["authenticate"]>>, reply: unknown = { ok: true, data: { lease: { id: LEASE } } }) {
  const calls: Array<{ fn: string; input: Record<string, unknown> }> = [];
  const store = {
    deviceRenew: async (input: object) => { calls.push({ fn: "renew", input: input as Record<string, unknown> }); return reply as never; },
    deviceStop: async (input: object) => { calls.push({ fn: "stop", input: input as Record<string, unknown> }); return reply as never; },
  };
  const handlers = createDeviceLeaseRouteHandlers({ store, authority: { authenticate: async () => device } });
  return { handlers, calls };
}
const deviceRequest = (body: unknown) => new Request(`${ORIGIN}/api/studio/device/trends-lease`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("the Mac renews and stops with its token; the identity comes from the token, not the body", async () => {
  const { handlers, calls } = leaseSetup({ app: "estio", locationId: "loc_a", tokenHash: "a".repeat(64) });
  assert.equal((await json(await handlers.lease(deviceRequest({ action: "renew", leaseId: LEASE, bytes: 10, requests: 1 })))).status, 200);
  assert.deepEqual(calls[0], { fn: "renew", input: { tokenHash: "a".repeat(64), app: "estio", locationId: "loc_a", leaseId: LEASE, bytes: 10, requests: 1 } });
  assert.equal((await json(await handlers.lease(deviceRequest({ action: "stop", leaseId: LEASE })))).status, 200);
  assert.deepEqual(calls[1], { fn: "stop", input: { tokenHash: "a".repeat(64), app: "estio", leaseId: LEASE } });
  assert.equal((await json(await handlers.lease(deviceRequest({ action: "renew", leaseId: LEASE, locationId: "loc_other" })))).status, 400);
  assert.equal(calls.length, 2);
});

test("an unauthenticated device gets 401 and nothing runs", async () => {
  const { handlers, calls } = leaseSetup(null);
  const reply = await json(await handlers.lease(deviceRequest({ action: "stop", leaseId: LEASE })));
  assert.equal(reply.status, 401);
  assert.equal(calls.length, 0);
  assert.equal((await json(await handlers.lease(deviceRequest({ action: "renew" })))).status, 400);
});

test("a denied renewal reports its reason to the Mac", async () => {
  const { handlers } = leaseSetup({ app: "estio", locationId: "loc_a", tokenHash: "a".repeat(64) }, { ok: false, error: deviceFailure("limit_reached", { stopReason: "limit_reached" }) });
  const reply = await json(await handlers.lease(deviceRequest({ action: "renew", leaseId: LEASE, bytes: 1 })));
  assert.equal(reply.status, 429);
  assert.equal(reply.body.reason, "limit_reached");
});
