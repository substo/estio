import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import test, { afterEach } from "node:test";
import { WebSocketServer, type WebSocket as ServerSocket } from "ws";
import { createTrendsRelayClient } from "./trends-relay";

/** A fake gateway: a local WebSocket server that records what the client sends and lets the test send frames. */
async function gateway() {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>(resolve => wss.once("listening", () => resolve()));
  const port = (wss.address() as { port: number }).port;
  const frames: Array<Record<string, unknown>> = [];
  const headers: string[] = [];
  let socket: ServerSocket | null = null;
  const connected = new Promise<ServerSocket>(resolve => wss.once("connection", (ws, req) => {
    socket = ws; headers.push(String(req.headers.authorization));
    ws.on("message", raw => frames.push(JSON.parse(raw.toString())));
    resolve(ws);
  }));
  return {
    wss, port, frames, headers, connected, endpoint: `ws://127.0.0.1:${port}/v1/trends-device`,
    send: (frame: Record<string, unknown>) => socket!.send(JSON.stringify(frame)),
    close: () => new Promise<void>(resolve => { for (const c of wss.clients) c.terminate(); wss.close(() => resolve()); }),
  };
}
async function fixtureServer(onData?: (socket: Socket, chunk: Buffer) => void) {
  const accepts = { count: 0 };
  const sockets = new Set<Socket>();
  const server: Server = createServer(socket => { accepts.count += 1; sockets.add(socket); socket.on("close", () => sockets.delete(socket)); socket.on("data", (chunk: Buffer | string) => (onData ?? ((s, c) => s.write(Buffer.concat([Buffer.from("echo:"), c]))))(socket, Buffer.from(chunk))); socket.on("error", () => undefined); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", () => resolve()));
  return { accepts, port: (server.address() as { port: number }).port, sockets, close: () => new Promise<void>(resolve => { for (const s of sockets) s.destroy(); server.close(() => resolve()); }) };
}
const until = async (predicate: () => boolean, ms = 3000) => { const end = Date.now() + ms; while (!predicate()) { if (Date.now() > end) throw new Error("until: timed out"); await new Promise(r => setTimeout(r, 5)); } };
const PUBLIC = "93.184.216.34";
const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });

async function rig(options: { resolve?: (host: string) => Promise<string[]>; maxStreams?: number; destinations?: string[]; platform?: "instagram" | "facebook" | "tiktok" | "youtube"; streamIdleMs?: number } = {}) {
  const gw = await gateway(); cleanups.push(gw.close);
  const fixture = await fixtureServer(); cleanups.push(fixture.close);
  const dialed: Array<{ address: string; port: number }> = [];
  const resolved: string[] = [];
  const client = createTrendsRelayClient(
    { endpoint: gw.endpoint, token: "relay-token-value-1234567890", platform: options.platform ?? "instagram", destinations: options.destinations ?? ["instagram.com", "cdninstagram.com"], maxStreams: options.maxStreams, streamIdleMs: options.streamIdleMs },
    { resolve: async host => { resolved.push(host); return options.resolve ? options.resolve(host) : [PUBLIC]; },
      dial: (address, port) => { dialed.push({ address, port }); return require("node:net").connect({ host: "127.0.0.1", port: fixture.port }); } },
  );
  const controller = new AbortController();
  const ended = client.run(controller.signal);
  cleanups.push(() => { controller.abort(); });
  await gw.connected;
  await until(() => gw.frames.some(f => f.type === "hello"));
  return { gw, fixture, client, dialed, resolved, controller, ended };
}
const openFrame = (extra: Record<string, unknown> = {}) => ({ type: "open", streamId: `s-${Math.random().toString(36).slice(2, 10)}`, host: "www.instagram.com", port: 443, listener: "trends", platform: "instagram", maxBytes: 1_000_000, ...extra });
const reply = async (gw: Awaited<ReturnType<typeof gateway>>, frame: Record<string, unknown>) => {
  gw.send(frame);
  await until(() => gw.frames.some(f => f.type === "open_result" && f.streamId === frame.streamId));
  return gw.frames.find(f => f.type === "open_result" && f.streamId === frame.streamId)!;
};

test("the client authenticates with its token, reports the relay capability, and carries an allowed stream both ways", async () => {
  const { gw, fixture, dialed, resolved } = await rig();
  assert.equal(gw.headers[0], "Bearer relay-token-value-1234567890");
  assert.deepEqual(gw.frames.find(f => f.type === "hello")!.trendsRelay, { protocolVersion: 1 });
  const open = openFrame();
  const result = await reply(gw, open);
  assert.equal(result.ok, true);
  assert.deepEqual(resolved, ["www.instagram.com"]);
  assert.deepEqual(dialed, [{ address: PUBLIC, port: 443 }], "the validated address is dialed, on 443");
  gw.send({ type: "data", streamId: open.streamId, data: Buffer.from("ping").toString("base64") });
  await until(() => gw.frames.some(f => f.type === "data" && f.streamId === open.streamId));
  assert.equal(Buffer.from(gw.frames.find(f => f.type === "data")!.data as string, "base64").toString(), "echo:ping");
  assert.equal(fixture.accepts.count, 1);
  gw.send({ type: "ping" });
  await until(() => gw.frames.some(f => f.type === "pong"));
  gw.send({ type: "close", streamId: open.streamId });
  await until(() => fixture.sockets.size === 0);
});

test("DNS rebinding: any private, loopback, link-local, carrier-grade NAT, unique-local, metadata or hidden-IPv4 answer refuses the stream and dials nothing", async () => {
  const answers: Array<[string, string[]]> = [
    ["10.x", ["10.1.2.3"]], ["172.16", ["172.16.0.9"]], ["192.168", ["192.168.1.10"]], ["loopback", ["127.0.0.1"]], ["metadata", ["169.254.169.254"]],
    ["link-local", ["169.254.10.10"]], ["cgnat", ["100.64.0.1"]], ["cgnat top", ["100.127.255.254"]], ["ipv6 loopback", ["::1"]], ["ipv6 ula", ["fd12:3456::1"]], ["ipv6 link-local", ["fe80::1"]],
    ["mapped loopback", ["::ffff:127.0.0.1"]], ["mapped private hex", ["::ffff:a00:1"]], ["nat64 private", ["64:ff9b::a00:1"]], ["nat64 metadata", ["64:ff9b::a9fe:a9fe"]],
    ["6to4 private", ["2002:0a00:0001::1"]], ["compatible loopback", ["::7f00:1"]], ["unspecified", ["0.0.0.0"]], ["multicast", ["224.0.0.1"]], ["empty", []],
    ["a good one hiding a bad one", [PUBLIC, "10.0.0.5"]], ["a bad one after a good one", ["10.0.0.5", PUBLIC]], ["garbage", ["not-an-address"]],
  ];
  let current: string[] = [];
  const { gw, fixture, dialed } = await rig({ resolve: async () => current });
  for (const [label, addresses] of answers) {
    current = addresses;
    const result = await reply(gw, openFrame());
    assert.equal(result.ok, false, `${label} must be refused`);
  }
  assert.equal(dialed.length, 0, "no connection attempt for any bad answer");
  assert.equal(fixture.accepts.count, 0);
  current = ["64:ff9b::5db8:d822"]; // NAT64 of a public IPv4 (93.184.216.34) is fine on an IPv6-only network
  assert.equal((await reply(gw, openFrame())).ok, true);
});

test("a resolver that fails refuses the stream and nothing else is tried", async () => {
  const { gw, dialed } = await rig({ resolve: async () => { throw new Error("ENOTFOUND"); } });
  assert.equal((await reply(gw, openFrame())).ok, false);
  assert.equal(dialed.length, 0);
});

test("only the Trends listener's opens for this platform and these suffixes are served", async () => {
  const { gw, dialed, resolved } = await rig();
  const refused: Array<[string, Record<string, unknown>]> = [
    ["no listener tag", { listener: undefined }], ["other listener", { listener: "whatsapp" }], ["wrong platform", { platform: "facebook" }],
    ["host outside", { host: "example.com" }], ["generic google", { host: "www.google.com" }], ["another platform's host", { host: "www.facebook.com" }], ["suffix trick", { host: "instagram.com.evil.com" }],
    ["ip literal", { host: "127.0.0.1" }], ["metadata ip", { host: "169.254.169.254" }], ["port 80", { port: 80 }], ["port 22", { port: 22 }], ["localhost", { host: "localhost" }],
    ["internal name", { host: "db.internal" }], ["metadata name", { host: "metadata.google.internal" }], ["upper case", { host: "WWW.INSTAGRAM.COM" }], ["trailing dot", { host: "www.instagram.com." }],
    ["no host", { host: undefined }], ["host not text", { host: 42 }], ["userinfo", { host: "instagram.com@evil.com" }],
  ];
  for (const [label, extra] of refused) {
    const result = await reply(gw, openFrame(extra));
    assert.equal(result.ok, false, label);
  }
  assert.deepEqual(resolved, [], "a refused request never even reaches DNS");
  assert.equal(dialed.length, 0);
  // The grant's destinations narrow the platform's list on the Mac too.
  const narrow = await rig({ destinations: ["cdninstagram.com"] });
  assert.equal((await reply(narrow.gw, openFrame({ host: "www.instagram.com" }))).ok, false);
  assert.equal((await reply(narrow.gw, openFrame({ host: "scontent.cdninstagram.com" }))).ok, true);
});

test("the stream cap and the per-stream byte cap hold", async () => {
  const capped = await rig({ maxStreams: 2 });
  assert.equal((await reply(capped.gw, openFrame())).ok, true);
  assert.equal((await reply(capped.gw, openFrame())).ok, true);
  assert.equal((await reply(capped.gw, openFrame())).ok, false, "third stream");
  const bytes = await rig();
  const open = openFrame({ maxBytes: 10 });
  assert.equal((await reply(bytes.gw, open)).ok, true);
  bytes.gw.send({ type: "data", streamId: open.streamId, data: Buffer.alloc(8).toString("base64") });
  // The echo (5 + 8 bytes) passes the 10-byte cap, so the client closes the stream instead of forwarding it.
  await until(() => bytes.gw.frames.some(f => f.type === "close" && f.streamId === open.streamId), 2000);
  assert.ok(bytes.client.stats().refusals.stream_byte_cap >= 1);
});

test("an idle stream closes", async () => {
  const { gw, fixture } = await rig({ streamIdleMs: 60 });
  const open = openFrame();
  assert.equal((await reply(gw, open)).ok, true);
  await until(() => gw.frames.some(f => f.type === "close" && f.streamId === open.streamId));
  await until(() => fixture.sockets.size === 0);
});

test("when the gateway closes the socket, every stream closes and the client stops (no direct fallback)", async () => {
  const { gw, fixture, ended } = await rig();
  assert.equal((await reply(gw, openFrame())).ok, true);
  assert.equal(fixture.sockets.size, 1);
  for (const c of gw.wss.clients) c.close(1000, "lease closed");
  const end = await ended;
  assert.equal(end.reason, "gateway_closed");
  await until(() => fixture.sockets.size === 0);
});

test("an abort closes the socket and every stream", async () => {
  const { gw, fixture, controller, ended } = await rig();
  assert.equal((await reply(gw, openFrame())).ok, true);
  controller.abort();
  assert.equal((await ended).reason, "aborted");
  await until(() => fixture.sockets.size === 0);
  await until(() => gw.wss.clients.size === 0);
});

test("a gateway that refuses the token ends the run without any other attempt", async () => {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1", verifyClient: (_info, done) => done(false, 401) });
  await new Promise<void>(resolve => wss.once("listening", () => resolve()));
  cleanups.push(() => new Promise<void>(resolve => wss.close(() => resolve())));
  const client = createTrendsRelayClient({ endpoint: `ws://127.0.0.1:${(wss.address() as { port: number }).port}/v1/trends-device`, token: "x".repeat(30), platform: "instagram", destinations: ["instagram.com"] },
    { resolve: async () => { throw new Error("must not resolve"); }, dial: () => { throw new Error("must not dial"); } });
  assert.equal((await client.run(new AbortController().signal)).reason, "refused_by_gateway");
});

test("the test hooks cannot be used in a production build, and no companion command passes them", () => {
  const previous = process.env.NODE_ENV;
  (process.env as Record<string, string | undefined>).NODE_ENV = "production";
  try {
    assert.throws(() => createTrendsRelayClient({ endpoint: "wss://estio.co/device-tunnel/v1/trends-device", token: "x".repeat(30), platform: "instagram", destinations: ["instagram.com"] }, { resolve: async () => [] }), /production/);
    assert.doesNotThrow(() => createTrendsRelayClient({ endpoint: "wss://estio.co/device-tunnel/v1/trends-device", token: "x".repeat(30), platform: "instagram", destinations: ["instagram.com"] }));
  } finally { if (previous === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV; else (process.env as Record<string, string | undefined>).NODE_ENV = previous; }
  for (const file of ["trends-relay-command.ts", "../../../scripts/studio-companion.ts"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /testOnly|TrendsRelayTestHooks|resolve:\s*async|dial:/, file);
  }
  assert.throws(() => createTrendsRelayClient({ endpoint: "wss://x", token: "x".repeat(30), platform: "instagram", destinations: ["example.org"] }), /no_destination_in_common/);
});
