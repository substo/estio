import assert from "node:assert/strict";
import test from "node:test";
import { createTrendsRelayGatewayClient } from "./trends-relay-client";

const input = { leaseId: "11111111-2222-4333-8444-555555555555", grantVersion: 1, deviceKind: "android_relay" as const, deviceId: "d1", locationId: "loc" };
const env = { DEVICE_TUNNEL_INTERNAL_SECRET: "s".repeat(40), DEVICE_TUNNEL_GATEWAY_URL: "http://127.0.0.1:3220/" } as unknown as NodeJS.ProcessEnv;
function fake(status: number, body: unknown) {
  const calls: Array<{ url: string; method: string; secret: string | null; body: unknown }> = [];
  const fetcher = (async (url: string, init: RequestInit) => { calls.push({ url, method: String(init.method ?? "GET"), secret: new Headers(init.headers).get("x-device-tunnel-secret"), body: init.body ? JSON.parse(String(init.body)) : null }); return new Response(JSON.stringify(body), { status }); }) as typeof fetch;
  return { calls, fetcher };
}

test("open returns the loopback proxy of the lease, with the internal secret", async () => {
  const { calls, fetcher } = fake(200, { available: true, reused: false, proxyHost: "127.0.0.1", proxyPort: 40123, leaseId: input.leaseId, platform: "instagram", closesAt: "2026-12-18T10:00:00.000Z" });
  const result = await createTrendsRelayGatewayClient(env, fetcher).open(input);
  assert.deepEqual(result, { ok: true, proxyHost: "127.0.0.1", proxyPort: 40123, leaseId: input.leaseId, platform: "instagram", closesAt: Date.parse("2026-12-18T10:00:00.000Z"), reused: false });
  assert.equal(calls[0].url, "http://127.0.0.1:3220/trends/relay/open");
  assert.equal(calls[0].secret, "s".repeat(40));
  assert.deepEqual(calls[0].body, input);
});

test("open refuses a non-loopback proxy, a bad port, a refusal and an unreachable gateway", async () => {
  const good = { available: true, proxyHost: "127.0.0.1", proxyPort: 4000, platform: "instagram", closesAt: "2026-12-18T10:00:00.000Z" };
  for (const [label, body] of [["remote host", { ...good, proxyHost: "10.0.0.1" }], ["port 0", { ...good, proxyPort: 0 }], ["port text", { ...good, proxyPort: "x" }], ["not available", { ...good, available: false }]] as const) {
    assert.equal((await createTrendsRelayGatewayClient(env, fake(200, body).fetcher).open(input)).ok, false, label);
  }
  assert.deepEqual(await createTrendsRelayGatewayClient(env, fake(410, { available: false, reason: "lease_closed" }).fetcher).open(input), { ok: false, reason: "lease_closed" });
  assert.deepEqual(await createTrendsRelayGatewayClient(env, fake(503, {}).fetcher).open(input), { ok: false, reason: "http_503" });
  const down = (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch;
  assert.deepEqual(await createTrendsRelayGatewayClient(env, down).open(input), { ok: false, reason: "gateway_unreachable" });
  const none = createTrendsRelayGatewayClient({} as NodeJS.ProcessEnv, down);
  assert.equal(none.configured, false);
  assert.deepEqual(await none.open(input), { ok: false, reason: "relay_not_configured" });
});

test("close and status call the gateway and never throw", async () => {
  const closed = fake(200, { closed: true });
  assert.equal(await createTrendsRelayGatewayClient(env, closed.fetcher).close(input.leaseId), true);
  assert.deepEqual(closed.calls[0].body, { leaseId: input.leaseId });
  const open = fake(200, { state: "open", proxyPort: 4000, streams: 1, bytes: 5, requests: 1, closesAt: 9 });
  assert.deepEqual(await createTrendsRelayGatewayClient(env, open.fetcher).status(input.leaseId), { state: "open", proxyPort: 4000, streams: 1, bytes: 5, requests: 1, closesAt: 9 });
  assert.equal(open.calls[0].url, `http://127.0.0.1:3220/trends/relay/${input.leaseId}`);
  assert.deepEqual(await createTrendsRelayGatewayClient(env, fake(200, { state: "closed", reason: "lease_stopped", closedAt: 7 }).fetcher).status(input.leaseId), { state: "closed", reason: "lease_stopped", closedAt: 7 });
  assert.deepEqual(await createTrendsRelayGatewayClient(env, fake(401, {}).fetcher).status(input.leaseId), { state: "unknown" });
  assert.deepEqual(await createTrendsRelayGatewayClient(env, fake(200, {}).fetcher).status("../etc"), { state: "unknown" });
  const down = (async () => { throw new Error("x"); }) as unknown as typeof fetch;
  assert.equal(await createTrendsRelayGatewayClient(env, down).close(input.leaseId), false);
});
