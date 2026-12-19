import assert from "node:assert/strict";
import test from "node:test";
import { WebSocketServer } from "ws";
import { createTrendsDeviceApi, type RelayTokenOutcome, type RenewOutcome } from "./trends-browser-api";
import { relayEndpointIssue, runTrendsRelay, type TrendsRelayApi } from "./trends-relay-command";

const LEASE = "11111111-1111-4111-8111-111111111111";
const T0 = 1_800_000_000_000;

test("relayEndpointIssue accepts only a wss gateway on the app's host, a subdomain, or the shared gateway domain", () => {
  const ok = (app: string, gateway: string) => assert.equal(relayEndpointIssue(app, gateway), null, gateway);
  const bad = (app: string, gateway: string, reason: string) => assert.equal(relayEndpointIssue(app, gateway), reason, gateway);
  ok("https://estio.co", "wss://estio.co/device-tunnel/v1/trends-device");
  ok("https://estio.co", "wss://gateway.estio.co/v1/trends-device");
  ok("https://substo.com", "wss://gateway.estio.co/v1/trends-device");
  ok("http://127.0.0.1:3000", "ws://127.0.0.1:4000/v1/trends-device");
  bad("https://estio.co", "ws://estio.co/v1/trends-device", "invalid_gateway_url");
  bad("https://estio.co", "wss://user:pw@estio.co/v1/trends-device", "invalid_gateway_url");
  bad("https://estio.co", "wss://estio.co/v1/trends-device?x=1", "invalid_gateway_url");
  bad("https://estio.co", "wss://estio.co/v1/device", "invalid_gateway_url");
  bad("https://estio.co", "not a url", "invalid_gateway_url");
  bad("https://estio.co", "wss://evil.example/v1/trends-device", "gateway_host_mismatch");
  bad("https://estio.co", "wss://estio.co.evil.example/v1/trends-device", "gateway_host_mismatch");
  bad("https://estio.co", "wss://notestio.co/v1/trends-device", "gateway_host_mismatch");
  bad("https://substo.com", "wss://evil.example/v1/trends-device", "gateway_host_mismatch");
  bad("http://127.0.0.1:3000", "wss://127.0.0.1:4000/v1/trends-device", "invalid_gateway_url");
  bad("http://127.0.0.1:3000", "ws://estio.co/v1/trends-device", "gateway_host_mismatch");
});

function api(token: RelayTokenOutcome, renew: () => RenewOutcome = () => ({ kind: "ok", expiresAt: T0 + 600_000 })) {
  const renews: unknown[] = []; const stops: string[] = []; const tokens: string[] = [];
  const value: TrendsRelayApi = {
    relayToken: async leaseId => { tokens.push(leaseId); return token; },
    renew: async (leaseId, usage) => { renews.push({ leaseId, usage }); return renew(); },
    stop: async leaseId => { stops.push(leaseId); return true; },
  };
  return { api: value, renews, stops, tokens };
}
const good = (gatewayUrl: string): RelayTokenOutcome => ({ kind: "ok", token: "t".repeat(40), gatewayUrl, platform: "instagram", destinations: ["instagram.com"], leaseExpiresAt: T0 + 600_000 });

test("a server denial or an unreachable server starts nothing", async () => {
  const lines: string[] = [];
  const denied = api({ kind: "denied", reason: "lease_stopped" });
  assert.deepEqual(await runTrendsRelay({ api: denied.api, appOrigin: "https://estio.co", leaseId: LEASE, print: l => lines.push(l) }), { ok: false, reason: "lease_stopped" });
  assert.deepEqual(await runTrendsRelay({ api: api({ kind: "unreachable" }).api, appOrigin: "https://estio.co", leaseId: LEASE, print: l => lines.push(l) }), { ok: false, reason: "unreachable" });
  assert.equal(denied.renews.length, 0);
});

test("an untrusted gateway address or a lease with no destination in common starts nothing", async () => {
  const lines: string[] = [];
  const evil = api(good("wss://evil.example/v1/trends-device"));
  assert.deepEqual(await runTrendsRelay({ api: evil.api, appOrigin: "https://estio.co", leaseId: LEASE, print: l => lines.push(l) }), { ok: false, reason: "gateway_host_mismatch" });
  const none = api({ ...good("wss://estio.co/v1/trends-device") as Extract<RelayTokenOutcome, { kind: "ok" }>, destinations: ["example.org"] });
  assert.deepEqual(await runTrendsRelay({ api: none.api, appOrigin: "https://estio.co", leaseId: LEASE, print: l => lines.push(l) }), { ok: false, reason: "no_destination_in_common" });
  assert.equal(evil.renews.length + none.renews.length, 0);
});

test("the relay command connects with the token, and a clock jump (sleep) closes the gateway socket and stops the lease for good", async () => {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>(resolve => wss.once("listening", () => resolve()));
  const port = (wss.address() as { port: number }).port;
  const auth: string[] = []; let closed = false;
  wss.on("connection", (ws, req) => { auth.push(String(req.headers.authorization)); ws.on("close", () => { closed = true; }); });
  try {
    let now = T0; let ticks = 0;
    const sleep = async (ms: number, signal: AbortSignal) => {
      if (signal.aborted) return;
      ticks += 1;
      // Let the socket connect for real before the Mac "sleeps" for an hour.
      if (ticks < 4) { await new Promise(r => setTimeout(r, 30)); now += ms; return; }
      now += ms + 60 * 60_000;
    };
    const { api: fake, stops, tokens } = api(good(`ws://127.0.0.1:${port}/v1/trends-device`));
    const lines: string[] = [];
    const result = await runTrendsRelay({ api: fake, appOrigin: `http://127.0.0.1:${port}`, leaseId: LEASE, print: l => lines.push(l), runnerDeps: { now: () => now, sleep, heartbeatMs: 15_000, tickMs: 1_000, graceMs: 200 } });
    assert.deepEqual(tokens, [LEASE]);
    assert.equal(auth[0], `Bearer ${"t".repeat(40)}`);
    assert.deepEqual(result, { ok: false, reason: "sleep" });
    await new Promise(r => setTimeout(r, 50));
    assert.equal(closed, true, "the gateway socket is closed");
    assert.deepEqual(stops, [LEASE], "the Mac's own stop was sent");
  } finally { for (const c of wss.clients) c.terminate(); await new Promise<void>(resolve => wss.close(() => resolve())); }
});

test("relayToken: the server answer is validated, a denial is final, and a 5xx or 429 is 'unreachable'", async () => {
  const body = { token: "x".repeat(50), gatewayUrl: "wss://estio.co/device-tunnel/v1/trends-device", platform: "tiktok", destinations: ["tiktok.com"], leaseExpiresAt: new Date(T0).toISOString(), expiresInSeconds: 60, leaseId: LEASE };
  const calls: Array<{ url: string; body: unknown; auth: string | null }> = [];
  const make = (status: number, json: unknown) => createTrendsDeviceApi({ origin: "https://estio.co", token: `studio_device_${"a".repeat(43)}` }, {
    fetcher: (async (url: string, init: RequestInit) => { calls.push({ url, body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get("authorization") }); return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } }); }) as typeof fetch,
  });
  const ok = await make(200, body).relayToken(LEASE);
  assert.deepEqual(ok, { kind: "ok", token: body.token, gatewayUrl: body.gatewayUrl, platform: "tiktok", destinations: ["tiktok.com"], leaseExpiresAt: T0 });
  assert.match(calls[0].url, /\/api\/studio\/device\/trends-relay-token$/);
  assert.deepEqual(calls[0].body, { leaseId: LEASE });
  assert.match(calls[0].auth ?? "", /^Bearer studio_device_/);
  assert.deepEqual(await make(200, { ...body, platform: "myspace" }).relayToken(LEASE), { kind: "denied", reason: "invalid_response" });
  assert.deepEqual(await make(200, { ...body, token: "short" }).relayToken(LEASE), { kind: "denied", reason: "invalid_response" });
  assert.deepEqual(await make(403, { reason: "companion_update_required" }).relayToken(LEASE), { kind: "denied", reason: "companion_update_required" });
  assert.deepEqual(await make(404, {}).relayToken(LEASE), { kind: "denied", reason: "http_404" });
  assert.deepEqual(await make(503, {}).relayToken(LEASE), { kind: "unreachable" });
  assert.deepEqual(await make(429, {}).relayToken(LEASE), { kind: "unreachable" });
});
