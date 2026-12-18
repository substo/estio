/**
 * Studio Trends phase 5 (subtask 3): end-to-end relay test, all on 127.0.0.1.
 *
 *   SOCKS client ──> gateway manager listener ──> (real WebSocket) ──> Mac relay client ──> injected dial ──> local fixture server
 *
 * Real pieces: the gateway's `createTrendsRelayManager`, a real `ws` socket standing in for the gateway's Mac relay route, the real
 * Mac client `createTrendsRelayClient`. Fake pieces: the lease authority (no database), and the Mac client's DNS and dial.
 *
 * FENCING OF THE TEST-ONLY HOOKS. `createTrendsRelayClient(options, testOnly)` takes `{resolve, dial}` as a second constructor argument.
 * Nothing else supplies them: no environment variable, no flag, no companion command (trends-relay.test.ts reads the command files and
 * fails if they mention the hooks). The constructor throws when NODE_ENV is "production". Without the hooks the client resolves with
 * the system resolver, rejects every non-public answer and dials only the validated address.
 * The fixture is reachable only through the dial hook. So `fixture.accepts` counts direct connections too: it must equal the number of
 * dials the hook made. After the relay is killed it must not move.
 */
import assert from "node:assert/strict";
import { connect, createServer, type Socket } from "node:net";
import test, { afterEach } from "node:test";
import { WebSocketServer, WebSocket as ServerSocket } from "ws";
import { createTrendsRelayClient } from "../studio/companion/trends-relay";
import { createTrendsRelayManager, type RelayFrame, type TrendsRelayRoute } from "./trends-relay";
import { DEVICE_ID, FakeAuthority, LEASE_ID, closesWithin, leaseCheck, refused, socks, until, wait } from "./trends-relay.testkit";

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { while (cleanups.length) await cleanups.pop()!(); });
const PUBLIC = "93.184.216.34";

async function rig(resolveAnswer: () => string[] = () => [PUBLIC]) {
  // The local fixture. It echoes. It counts every accept, whoever connected.
  const sockets = new Set<Socket>();
  const fixture = { accepts: 0, port: 0 };
  const fixtureServer = createServer(socket => { fixture.accepts += 1; sockets.add(socket); socket.on("close", () => sockets.delete(socket)); socket.on("error", () => undefined); socket.on("data", (chunk: Buffer | string) => socket.write(Buffer.concat([Buffer.from("echo:"), Buffer.from(chunk)]))); });
  await new Promise<void>(resolve => fixtureServer.listen(0, "127.0.0.1", () => resolve()));
  fixture.port = (fixtureServer.address() as { port: number }).port;
  cleanups.push(() => new Promise<void>(resolve => { for (const s of sockets) s.destroy(); fixtureServer.close(() => resolve()); }));

  // The gateway side: the manager, and a real WebSocket server that wraps each Mac connection in a route, as acceptMacRelay does.
  const authority = new FakeAuthority();
  authority.check = leaseCheck({ deviceKind: "mac_companion", deviceId: DEVICE_ID, destinations: ["instagram.com", "cdninstagram.com"] });
  const manager = createTrendsRelayManager({ authority });
  cleanups.push(() => manager.closeAll("test_done"));
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  await new Promise<void>(resolve => wss.once("listening", () => resolve()));
  cleanups.push(() => new Promise<void>(resolve => { for (const c of wss.clients) c.terminate(); wss.close(() => resolve()); }));
  const route = new Promise<TrendsRelayRoute & { ws: ServerSocket }>(resolve => wss.once("connection", ws => {
    const r: TrendsRelayRoute & { ws: ServerSocket } = {
      kind: "mac_companion", deviceId: DEVICE_ID, locationId: "loc-a", boundLeaseId: LEASE_ID, relayProtocol: 1, ws,
      isOpen: () => ws.readyState === ServerSocket.OPEN,
      send: (frame: RelayFrame) => { if (ws.readyState !== ServerSocket.OPEN) throw new Error("closed"); ws.send(JSON.stringify(frame)); },
      bufferedAmount: () => ws.bufferedAmount,
    };
    ws.on("message", raw => { const frame = JSON.parse(raw.toString()) as RelayFrame; if (frame.type !== "hello") manager.handleFrame(r, frame); });
    ws.on("close", () => { void manager.routeLost(r, "route_lost"); });
    resolve(r);
  }));

  // The Mac side: the real client with the two test hooks.
  const dials: Array<{ address: string; port: number }> = [];
  const client = createTrendsRelayClient(
    { endpoint: `ws://127.0.0.1:${(wss.address() as { port: number }).port}/v1/trends-device`, token: "e2e-token-".padEnd(40, "x"), platform: "instagram", destinations: ["instagram.com", "cdninstagram.com"] },
    { resolve: async () => resolveAnswer(), dial: (address, port) => { dials.push({ address, port }); return connect({ host: "127.0.0.1", port: fixture.port }); } },
  );
  const controller = new AbortController();
  const ended = client.run(controller.signal);
  cleanups.push(() => controller.abort());
  const macRoute = await route;
  const opened = await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route: macRoute });
  assert.ok(opened.ok, `open: ${opened.ok ? "" : opened.reason}`);
  return { fixture, dials, manager, macRoute, relay: opened.relay, client, ended, controller, authority };
}

test("end to end: the browser's SOCKS stream reaches the fixture only through the Mac client, and killing the relay ends it with no direct connection", async () => {
  const { fixture, dials, manager, relay, authority, macRoute } = await rig();
  assert.equal(relay.proxyHost, "127.0.0.1");
  const stream = await socks(relay.proxyPort, "www.instagram.com", 443);
  assert.equal(stream.rep, 0x00, "an allowed host connects");
  const echoed = new Promise<string>(resolve => stream.socket.once("data", chunk => resolve(chunk.toString())));
  stream.socket.write("hello");
  assert.equal(await echoed, "echo:hello");
  assert.equal(fixture.accepts, 1);
  assert.deepEqual(dials, [{ address: PUBLIC, port: 443 }], "the Mac dialed the validated address, on 443, once");

  // Kill the relay (as a lease stop does).
  const closed = closesWithin(stream.socket, 3000);
  assert.equal(manager.closeLease(LEASE_ID, "test_kill"), true);
  assert.equal(await closed, true, "the client's connection is closed");
  await relay.closed;
  assert.equal(await refused(relay.proxyPort), true, "the listener is gone");
  await wait(150);
  assert.equal(fixture.accepts, 1, "no further connection reached the fixture");
  assert.equal(dials.length, 1, "no direct or fallback dial after the kill");
  assert.equal(manager.status(LEASE_ID).state, "closed");
  assert.ok(authority.finished.length >= 1, "the lease was ended with its usage");
  // The same lease never reopens.
  const again = await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route: macRoute });
  assert.equal(again.ok, false);
});

test("end to end: refused hosts, ports and rebinding answers never reach the fixture", async () => {
  let answer = [PUBLIC];
  const { fixture, dials, relay } = await rig(() => answer);
  const cases: Array<[string, string, number, number?]> = [
    ["host outside the grant", "example.com", 443], ["generic google", "www.google.com", 443], ["another platform", "www.facebook.com", 443],
    ["port 80", "www.instagram.com", 80], ["port 8443", "www.instagram.com", 8443], ["localhost", "localhost", 443], ["internal name", "db.internal", 443], ["metadata name", "metadata.google.internal", 443],
    ["ip literal (v4 type)", "x", 443, 0x01], ["ip literal as a name", "127.0.0.1", 443], ["metadata ip as a name", "169.254.169.254", 443], ["ipv6 type", "x", 443, 0x04],
  ];
  for (const [label, host, port, addressType] of cases) {
    const result = await socks(relay.proxyPort, host, port, { addressType }).catch(() => ({ rep: -1 }));
    assert.notEqual(result.rep, 0x00, label);
  }
  for (const [label, bad] of [["private", "10.0.0.7"], ["metadata", "169.254.169.254"], ["loopback", "127.0.0.1"], ["cgnat", "100.64.1.1"], ["ula", "fd00::1"], ["link-local", "fe80::2"], ["nat64 private", "64:ff9b::a00:7"]] as const) {
    answer = [bad];
    const result = await socks(relay.proxyPort, "www.instagram.com", 443);
    assert.notEqual(result.rep, 0x00, `rebinding to ${label}`);
    result.socket.destroy();
  }
  assert.equal(dials.length, 0, "the Mac never dialed");
  assert.equal(fixture.accepts, 0, "the fixture was never reached");
  // SOCKS BIND and UDP ASSOCIATE are refused too.
  for (const command of [0x02, 0x03]) {
    const result = await socks(relay.proxyPort, "www.instagram.com", 443, { command });
    assert.notEqual(result.rep, 0x00, `command ${command}`);
  }
  assert.equal(fixture.accepts, 0);
  // And an allowed host still works afterwards.
  answer = [PUBLIC];
  assert.equal((await socks(relay.proxyPort, "scontent.cdninstagram.com", 443)).rep, 0x00);
  assert.equal(fixture.accepts, 1);
});

test("end to end: losing a Mac lease socket ends that lease alone", async () => {
  const { fixture, relay, macRoute, authority, manager } = await rig();
  const stream = await socks(relay.proxyPort, "www.instagram.com", 443);
  assert.equal(stream.rep, 0x00);
  const closed = closesWithin(stream.socket, 3000);
  macRoute.ws.terminate();
  assert.equal(await closed, true);
  await until(() => manager.status(LEASE_ID).state === "closed");
  assert.equal(await refused(relay.proxyPort), true);
  assert.equal(authority.finished.length, 1, "the route ended its own lease");
  assert.equal(authority.lost.length, 0, "the other leases on the Mac stay independent");
  await wait(100);
  assert.equal(fixture.accepts, 1);
});

test("end to end: a lease stop seen by the server fence closes the stream within a tick", async () => {
  const { relay, authority, manager } = await rig();
  const stream = await socks(relay.proxyPort, "www.instagram.com", 443);
  assert.equal(stream.rep, 0x00);
  authority.verifyReply = { ok: false, reason: "lease_stopped" };
  assert.equal(await closesWithin(stream.socket, 8000), true, "the stream does not outlive the stop");
  assert.equal(manager.status(LEASE_ID).state, "closed");
});
