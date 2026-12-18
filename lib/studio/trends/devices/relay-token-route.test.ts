import assert from "node:assert/strict";
import test from "node:test";
import { deviceFailure } from "./policy";
import { createDeviceRelayTokenRouteHandlers, type DeviceAuthority } from "./route-handlers";
import type { RelayLeaseCheck } from "./store";

const ORIGIN = "https://estio.co";
const LEASE = "3f1b6c52-0e0a-4d3f-9a39-1d0f7a9b6c11";
const MAC = "d0000000-0000-4000-8000-000000000011";
const post = (body: unknown) => new Request(`${ORIGIN}/api/studio/device/trends-relay-token`, { method: "POST", headers: { "content-type": "application/json", host: "estio.co" }, body: JSON.stringify(body) });
const device: DeviceAuthority = { authenticate: async () => ({ app: "estio", locationId: "loc_a", tokenHash: "a".repeat(64) }) };
const check = (): RelayLeaseCheck => ({
  principal: { app: "estio", locationId: "loc_a", userId: "user_a" },
  lease: { id: LEASE, grantVersion: 4, deviceId: MAC, deviceKind: "mac_companion", expiresAt: "2030-01-01T00:00:00.000Z" } as never,
  grant: { id: "g", version: 4, platforms: ["instagram"], destinations: ["instagram.com"], expiresAt: "2030-01-01T00:00:00.000Z" }, platform: "instagram", serverNow: "2030-01-01T00:00:00.000Z",
});

function build(result: unknown = { ok: true, data: check() }, over: { gatewayUrl?: string | null; authority?: DeviceAuthority } = {}) {
  const calls: unknown[] = []; const issued: unknown[] = [];
  const handlers = createDeviceRelayTokenRouteHandlers({
    store: { relayTokenLease: async (input: unknown) => { calls.push(input); return result as never; } },
    authority: over.authority ?? device,
    issue: claims => { issued.push(claims); return "signed.token.value"; },
    gatewayUrl: () => over.gatewayUrl === undefined ? "wss://estio.co/device-tunnel/v1/trends-device" : over.gatewayUrl,
    protocol: 1,
  });
  return { handlers, calls, issued };
}

test("a paired Mac gets a token for its own lease; every claim comes from the SQL answer, not the body", async () => {
  const { handlers, calls, issued } = build();
  const reply = await handlers.token(post({ leaseId: LEASE }));
  const body = await reply.json() as Record<string, unknown>;
  assert.equal(reply.status, 200);
  assert.equal(reply.headers.get("cache-control"), "no-store");
  assert.deepEqual(body, { token: "signed.token.value", gatewayUrl: "wss://estio.co/device-tunnel/v1/trends-device", leaseId: LEASE, grantVersion: 4, platform: "instagram", destinations: ["instagram.com"], leaseExpiresAt: "2030-01-01T00:00:00.000Z", expiresInSeconds: 60 });
  assert.deepEqual(calls, [{ tokenHash: "a".repeat(64), app: "estio", locationId: "loc_a", leaseId: LEASE }]);
  assert.deepEqual(issued, [{ leaseId: LEASE, grantVersion: 4, deviceId: MAC, locationId: "loc_a", app: "estio", protocol: 1 }]);
});

test("an unauthenticated caller, a bad body and extra fields are refused before the store is asked", async () => {
  const none = build(undefined, { authority: { authenticate: async () => null } });
  assert.equal((await none.handlers.token(post({ leaseId: LEASE }))).status, 401);
  assert.equal(none.calls.length, 0);
  const { handlers, calls } = build();
  for (const body of [{}, { leaseId: "nope" }, { leaseId: LEASE, locationId: "loc_b" }, { leaseId: LEASE, deviceId: MAC }, "x", []]) {
    assert.equal((await handlers.token(post(body))).status, 400, JSON.stringify(body));
  }
  assert.equal(calls.length, 0);
});

test("a denial passes through with its reason, and nothing is issued", async () => {
  for (const code of ["lease_not_found", "lease_stopped", "device_offline", "companion_update_required", "remote_execution_unverified", "version_stale", "device_unauthorized"] as const) {
    const { handlers, issued } = build({ ok: false, error: deviceFailure(code) });
    const reply = await handlers.token(post({ leaseId: LEASE }));
    assert.equal(reply.status, deviceFailure(code).status);
    assert.equal(((await reply.json()) as { reason: string }).reason, code);
    assert.equal(issued.length, 0);
  }
});

test("no gateway URL, or a signing failure, is unavailable and leaks nothing", async () => {
  const noGateway = build(undefined, { gatewayUrl: null });
  const reply = await noGateway.handlers.token(post({ leaseId: LEASE }));
  assert.equal(reply.status, 503);
  assert.equal(noGateway.issued.length, 0);
  const broken = createDeviceRelayTokenRouteHandlers({
    store: { relayTokenLease: async () => ({ ok: true, data: check() }) as never }, authority: device, protocol: 1,
    issue: () => { throw new Error("DEVICE_TUNNEL_JWT_SECRET is not configured"); }, gatewayUrl: () => "wss://estio.co/device-tunnel/v1/trends-device",
  });
  const failure = await broken.token(post({ leaseId: LEASE }));
  assert.equal(failure.status, 503);
  assert.doesNotMatch(JSON.stringify(await failure.json()), /SECRET|DEVICE_TUNNEL/);
});
