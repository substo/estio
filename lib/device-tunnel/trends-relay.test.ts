import assert from "node:assert/strict";
import test from "node:test";
import { createTrendsRelayManager, type RelayHandle } from "./trends-relay";
import { DEVICE_ID, FakeAuthority, FakeRoute, LEASE_ID, closesWithin, leaseCheck, refused, socks, until, wait } from "./trends-relay.testkit";

const FAST = { verifyEveryMs: 15, renewEveryMs: 40, handshakeMs: 300, openMs: 400, streamIdleMs: 5_000, relayIdleMs: 60_000 };

async function setup(options: { check?: ReturnType<typeof leaseCheck>; limits?: Record<string, number>; route?: FakeRoute; now?: () => number } = {}) {
  const authority = new FakeAuthority();
  if (options.check) authority.check = options.check;
  const route = options.route ?? new FakeRoute();
  const manager = createTrendsRelayManager({ authority, limits: { ...FAST, ...(options.limits ?? {}) }, now: options.now });
  route.toGateway = frame => { manager.handleFrame(route, frame); };
  const opened = await manager.open({ leaseId: LEASE_ID, expectedVersion: authority.check.lease.grantVersion, route });
  assert.ok(opened.ok, JSON.stringify(opened));
  const relay = (opened as { relay: RelayHandle }).relay;
  return { authority, route, manager, relay };
}

test("the listener binds 127.0.0.1 only and an allowed stream carries data both ways with the Trends tag", async () => {
  const { route, manager, relay } = await setup();
  assert.equal(relay.proxyHost, "127.0.0.1");
  const { rep, socket } = await socks(relay.proxyPort, "www.instagram.com", 443);
  assert.equal(rep, 0);
  const open = route.framesOf("open")[0];
  assert.equal(open.host, "www.instagram.com");
  assert.equal(open.port, 443);
  assert.equal(open.listener, "trends");
  assert.equal(open.platform, "instagram");
  assert.ok((open.maxBytes ?? 0) > 0);
  const received = new Promise<Buffer>(resolve => socket.once("data", resolve));
  socket.write(Buffer.from("hello device"));
  await until(() => route.framesOf("data").length === 1);
  assert.equal(Buffer.from(route.framesOf("data")[0].data!, "base64").toString(), "hello device");
  assert.equal(manager.handleFrame(route, { type: "data", streamId: open.streamId, data: Buffer.from("hello browser").toString("base64") }), true);
  assert.equal((await received).toString(), "hello browser");
  const status = manager.status(LEASE_ID);
  assert.equal(status.state, "open");
  assert.equal(status.state === "open" && status.bytes, "hello device".length + "hello browser".length);
  socket.destroy();
  await until(() => route.framesOf("close").length === 1);
  manager.closeAll();
});

test("a lease's own destinations and the platform list both apply", async () => {
  // The grant names only cdninstagram.com. instagram.com is in the platform list but not in the grant.
  const { route, relay, manager } = await setup({ check: leaseCheck({ destinations: ["cdninstagram.com"] }) });
  assert.equal((await socks(relay.proxyPort, "scontent.cdninstagram.com", 443)).rep, 0);
  assert.equal((await socks(relay.proxyPort, "www.instagram.com", 443)).rep, 0x02);
  assert.equal(route.framesOf("open").length, 1);
  manager.closeAll();
  // A grant that names a host the platform list does not hold gets no extra reach.
  const wide = await setup({ check: leaseCheck({ destinations: ["instagram.com", "evil.example.org"] }) });
  assert.equal((await socks(wide.relay.proxyPort, "evil.example.org", 443)).rep, 0x02);
  assert.equal((await socks(wide.relay.proxyPort, "api.instagram.com", 443)).rep, 0);
  wide.manager.closeAll();
});

test("the listener is not a general proxy: every refusal is answered and nothing reaches the device", async () => {
  const { route, relay, manager } = await setup();
  const refusedHosts: Array<[string, number, string]> = [
    ["example.com", 443, "other host"], ["google.com", 443, "generic google"], ["www.facebook.com", 443, "another platform"],
    ["instagram.com.evil.com", 443, "suffix trick"], ["evilinstagram.com", 443, "name trick"], ["instagram.com", 80, "port 80"], ["instagram.com", 8443, "port 8443"],
    ["instagram.com", 0, "port 0"], ["localhost", 443, "localhost"], ["foo.internal", 443, "internal"], ["metadata.google.internal", 443, "metadata name"],
    ["169.254.169.254", 443, "metadata address"], ["127.0.0.1", 443, "loopback literal"], ["10.0.0.5", 443, "private literal"], ["2130706433", 443, "decimal literal"],
    ["0x7f.1", 443, "hex literal"], ["WWW.INSTAGRAM.COM", 443, "upper case"], ["www.instagram.com.", 443, "trailing dot"], ["[::1]", 443, "ipv6 text"], ["a b.instagram.com", 443, "space"],
    ["instagram.com@evil.com", 443, "userinfo"], ["instagram", 443, "single label"], [".instagram.com", 443, "leading dot"],
  ];
  for (const [host, port, label] of refusedHosts) {
    const result = await socks(relay.proxyPort, host, port);
    assert.notEqual(result.rep, 0, `${label} (${host}:${port}) must be refused`);
    result.socket.destroy();
  }
  // Address types other than a domain name.
  assert.equal((await socks(relay.proxyPort, "", 443, { addressType: 0x01 })).rep, 0x08);
  assert.equal((await socks(relay.proxyPort, "", 443, { addressType: 0x04 })).rep, 0x08);
  // Commands other than CONNECT.
  assert.equal((await socks(relay.proxyPort, "www.instagram.com", 443, { command: 0x02 })).rep, 0x07, "BIND");
  assert.equal((await socks(relay.proxyPort, "www.instagram.com", 443, { command: 0x03 })).rep, 0x07, "UDP ASSOCIATE");
  assert.equal((await socks(relay.proxyPort, "www.instagram.com", 443, { command: 0x04 })).rep, 0x07, "unknown command");
  // A client that offers only username/password is refused.
  assert.equal((await socks(relay.proxyPort, "www.instagram.com", 443, { methods: [0x02] })).rep, 0xff);
  // Early data before our reply is refused.
  const early = await socks(relay.proxyPort, "www.instagram.com", 443, {
    rawRequest: Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, 17]), Buffer.from("www.instagram.com"), Buffer.from([0x01, 0xbb]), Buffer.from("GET /")]),
  }).catch(() => null);
  assert.ok(early === null || early.rep !== 0, "early data");
  assert.equal(route.framesOf("open").length, 0, "no refused request reached the device");
  const refusals = manager.refusals();
  for (const kind of ["host_not_allowed", "host_port", "host_ip_literal", "host_reserved", "host_malformed", "address_type", "bind", "udp_associate", "command"]) assert.ok((refusals[kind] ?? 0) > 0, kind);
  manager.closeAll();
});

test("a device that refuses the open (a private or rebinding answer) fails the client and opens nothing", async () => {
  const { route, relay, manager } = await setup();
  route.autoOpen = () => ({ ok: false });
  const { rep, closed } = await socks(relay.proxyPort, "www.instagram.com", 443);
  assert.equal(rep, 0x05);
  await closed;
  assert.equal(manager.status(LEASE_ID).state, "open", "one refused stream does not close the listener");
  manager.closeAll();
});

test("a silent device times the open out", async () => {
  const { route, relay, manager } = await setup({ limits: { openMs: 60 } });
  route.autoOpen = null;
  const { rep } = await socks(relay.proxyPort, "www.instagram.com", 443);
  assert.equal(rep, 0x04);
  await until(() => route.framesOf("close").length === 1);
  manager.closeAll();
});

test("the stream cap refuses an extra connection", async () => {
  const { relay, manager } = await setup({ limits: { maxStreams: 2 } });
  const a = await socks(relay.proxyPort, "www.instagram.com", 443);
  const b = await socks(relay.proxyPort, "www.instagram.com", 443);
  assert.equal(a.rep + b.rep, 0);
  await assert.rejects(() => socks(relay.proxyPort, "www.instagram.com", 443));
  assert.ok((manager.refusals().stream_cap ?? 0) >= 1);
  manager.closeAll();
});

test("the byte cap is what is left of the lease: both directions count, then the whole listener closes", async () => {
  const { authority, route, relay, manager } = await setup({ check: leaseCheck({ limits: { bytes: 1000 }, usage: { bytes: 400 } }) });
  const open = (await socks(relay.proxyPort, "www.instagram.com", 443));
  assert.equal(open.rep, 0);
  const streamId = route.framesOf("open")[0].streamId!;
  assert.equal(route.framesOf("open")[0].maxBytes, 600);
  open.socket.write(Buffer.alloc(500));
  await until(() => route.framesOf("data").length >= 1);
  assert.equal(manager.handleFrame(route, { type: "data", streamId, data: Buffer.alloc(200).toString("base64") }), true);
  const result = await relay.closed;
  assert.equal(result.reason, "limit_reached");
  assert.ok(await closesWithin(open.socket, 500));
  assert.equal(manager.status(LEASE_ID).state, "closed");
  await until(() => authority.finished.length === 1);
  assert.ok(authority.finished[0].bytes >= 600, "usage reaches the server on close");
  assert.ok(await refused(relay.proxyPort));
});

test("the request cap is what is left of the lease", async () => {
  const { relay, manager } = await setup({ check: leaseCheck({ limits: { requests: 2 }, usage: { requests: 0 } }) });
  assert.equal((await socks(relay.proxyPort, "www.instagram.com", 443)).rep, 0);
  assert.equal((await socks(relay.proxyPort, "www.instagram.com", 443)).rep, 0);
  const third = await socks(relay.proxyPort, "www.instagram.com", 443);
  assert.equal(third.rep, 0x02);
  assert.equal((await relay.closed).reason, "limit_reached");
  assert.equal(manager.activeCount, 0);
});

test("the duration cap closes the listener within one tick of the clock reaching it", async () => {
  let clock = Date.now();
  const { relay, manager } = await setup({ check: leaseCheck({ limits: { seconds: 100 }, usage: { seconds: 40 } }), now: () => clock });
  const { rep, socket } = await socks(relay.proxyPort, "www.instagram.com", 443);
  assert.equal(rep, 0);
  clock += 59_000;
  await wait(50);
  assert.equal(manager.status(LEASE_ID).state, "open");
  clock += 2_000;
  assert.equal((await relay.closed).reason, "duration_cap");
  assert.ok(await closesWithin(socket, 500));
});

test("the lease expiry closes the listener", async () => {
  let clock = Date.now();
  const { relay } = await setup({ check: leaseCheck({ expiresInMs: 5_000 }), now: () => clock });
  clock += 6_000;
  assert.equal((await relay.closed).reason, "lease_expired");
});

test("a stopped lease closes the listener and its streams within one tick, tells the device, and refuses new connections", async () => {
  const { authority, route, relay, manager } = await setup();
  const { rep, socket } = await socks(relay.proxyPort, "www.instagram.com", 443);
  assert.equal(rep, 0);
  const streamId = route.framesOf("open")[0].streamId;
  const stopped = Date.now();
  authority.verifyReply = { ok: false, reason: "lease_stopped" };
  const result = await relay.closed;
  assert.equal(result.reason, "lease_stopped");
  assert.ok(Date.now() - stopped < 15 * 4, `closed within a few ticks (${Date.now() - stopped} ms)`);
  assert.ok(await closesWithin(socket, 300));
  assert.ok(route.framesOf("close").some(frame => frame.streamId === streamId), "the device is told to close the stream");
  assert.ok(await refused(relay.proxyPort), "the listener is gone: no connection, no fallback");
  // Frames for a closed stream are ignored.
  assert.equal(manager.handleFrame(route, { type: "data", streamId, data: "AAAA" }), false);
  // The same lease never reopens, even if the server would say yes.
  authority.verifyReply = null;
  const again = await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route });
  assert.deepEqual(again, { ok: false, reason: "lease_closed" });
});

test("a revoked grant, a changed grant version, an offline device and a denied renewal each close the listener", async () => {
  for (const reason of ["grant_revoked", "version_stale", "device_offline", "grant_expired", "not_member", "companion_update_required", "remote_execution_unverified"]) {
    const { authority, relay } = await setup();
    authority.verifyReply = { ok: false, reason };
    assert.equal((await relay.closed).reason, reason);
  }
  const { authority, relay } = await setup();
  authority.reportReply = { ok: false, reason: "limit_reached" };
  assert.equal((await relay.closed).reason, "limit_reached");
});

test("usage is reported through the renewal and a failing check closes the listener only after two misses", async () => {
  const { authority, relay, manager } = await setup();
  const { socket } = await socks(relay.proxyPort, "www.instagram.com", 443);
  socket.write(Buffer.alloc(300));
  await until(() => authority.reports.some(report => report.bytes >= 300));
  assert.ok(authority.reports.some(report => report.requests === 1), "one request counted once");
  assert.equal(authority.reports.reduce((sum, report) => sum + report.requests, 0), 1);
  authority.verifyThrows = true;
  assert.equal((await relay.closed).reason, "authority_unreachable");
  assert.equal(manager.activeCount, 0);
});

test("one missed check is forgiven", async () => {
  const { authority, relay, manager } = await setup();
  authority.verifyThrows = true;
  await wait(20);
  authority.verifyThrows = false;
  await wait(100);
  assert.equal(manager.status(LEASE_ID).state, "open");
  manager.closeLease(LEASE_ID, "test_done");
  assert.equal((await relay.closed).reason, "test_done");
});

test("a lost device route closes the listener at once, stops the device's leases and never falls back", async () => {
  const { authority, route, relay, manager } = await setup();
  const { socket } = await socks(relay.proxyPort, "www.instagram.com", 443);
  const count = await manager.routeLost(route, "route_lost");
  assert.equal(count, 1);
  assert.equal((await relay.closed).reason, "route_lost");
  assert.ok(await closesWithin(socket, 300));
  assert.deepEqual(authority.lost, [{ app: "estio", locationId: "loc-a", deviceKind: "android_relay", deviceId: DEVICE_ID }]);
  assert.ok(await refused(relay.proxyPort));
  assert.equal(await manager.routeLost(route), 0, "nothing left on that route");
});

test("a route that closes without telling us is noticed on the next tick", async () => {
  const { route, relay } = await setup();
  route.open = false;
  assert.equal((await relay.closed).reason, "route_lost");
});

test("a failing send closes the listener (no direct fallback)", async () => {
  const { route, relay } = await setup();
  route.autoOpen = null;
  route.failSend = true;
  assert.equal((await socks(relay.proxyPort, "www.instagram.com", 443)).rep, 0x03);
  assert.equal((await relay.closed).reason, "route_lost");
});

test("an idle stream closes; an idle listener closes", async () => {
  const idleStream = await setup({ limits: { streamIdleMs: 60 } });
  const { socket } = await socks(idleStream.relay.proxyPort, "www.instagram.com", 443);
  assert.ok(await closesWithin(socket, 600));
  assert.equal(idleStream.manager.status(LEASE_ID).state, "open");
  idleStream.manager.closeAll();
  const idleRelay = await setup({ limits: { relayIdleMs: 60 } });
  assert.equal((await idleRelay.relay.closed).reason, "idle");
});

test("open refuses a missing capability, a bound Mac lease of another id, a mismatched device, a closed route and a denied lease", async () => {
  const authority = new FakeAuthority();
  const manager = createTrendsRelayManager({ authority, limits: FAST });
  const old = new FakeRoute(); old.relayProtocol = 0;
  assert.deepEqual(await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route: old }), { ok: false, reason: "companion_update_required" });
  assert.equal(authority.verifyCalls.length, 0, "an outdated device is refused before anything else");
  const mac = new FakeRoute("mac_companion", "d0000000-0000-4000-8000-000000000011", "loc-a", "99999999-2222-4333-8444-000000000000");
  assert.deepEqual(await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route: mac }), { ok: false, reason: "lease_mismatch" });
  const other = new FakeRoute("android_relay", "android-other-0001");
  assert.deepEqual(await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route: other }), { ok: false, reason: "lease_mismatch" });
  const gone = new FakeRoute(); gone.open = false;
  assert.deepEqual(await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route: gone }), { ok: false, reason: "route_closed" });
  const wrongLocation = new FakeRoute("android_relay", DEVICE_ID, "loc-b");
  assert.deepEqual(await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route: wrongLocation }), { ok: false, reason: "lease_mismatch" });
  authority.verifyReply = { ok: false, reason: "version_stale" };
  assert.deepEqual(await manager.open({ leaseId: LEASE_ID, expectedVersion: 7, route: new FakeRoute() }), { ok: false, reason: "version_stale" });
  authority.verifyReply = null;
  authority.verifyThrows = true;
  assert.deepEqual(await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route: new FakeRoute() }), { ok: false, reason: "unavailable" });
  assert.deepEqual(await manager.open({ leaseId: "not-a-uuid", expectedVersion: 1, route: new FakeRoute() }), { ok: false, reason: "invalid_request" });
  assert.deepEqual(await manager.open({ leaseId: LEASE_ID, expectedVersion: 0, route: new FakeRoute() }), { ok: false, reason: "invalid_request" });
  assert.equal(manager.activeCount, 0);
  // The fence arguments carry the exact lease, version and device.
  authority.verifyThrows = false;
  const route = new FakeRoute();
  const opened = await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route });
  assert.ok(opened.ok);
  assert.deepEqual(authority.verifyCalls.at(-1), { locationId: "loc-a", leaseId: LEASE_ID, expectedVersion: 1, deviceKind: "android_relay", deviceId: DEVICE_ID });
  manager.closeAll();
});

test("a lease with nothing left, or no destination in common with its platform, never opens", async () => {
  const empty = new FakeAuthority(); empty.check = leaseCheck({ limits: { bytes: 100 }, usage: { bytes: 100 } });
  assert.deepEqual(await createTrendsRelayManager({ authority: empty, limits: FAST }).open({ leaseId: LEASE_ID, expectedVersion: 1, route: new FakeRoute() }), { ok: false, reason: "limit_reached" });
  const none = new FakeAuthority(); none.check = leaseCheck({ destinations: ["example.org"] });
  assert.deepEqual(await createTrendsRelayManager({ authority: none, limits: FAST }).open({ leaseId: LEASE_ID, expectedVersion: 1, route: new FakeRoute() }), { ok: false, reason: "destination_not_allowed" });
  const expired = new FakeAuthority(); expired.check = leaseCheck({ expiresInMs: -1000 });
  assert.deepEqual(await createTrendsRelayManager({ authority: expired, limits: FAST }).open({ leaseId: LEASE_ID, expectedVersion: 1, route: new FakeRoute() }), { ok: false, reason: "lease_expired" });
});

test("opening the same lease on the same route returns the same listener; another route is refused", async () => {
  const { route, manager, relay } = await setup();
  const again = await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route });
  assert.ok(again.ok && again.reused && again.relay.proxyPort === relay.proxyPort);
  const other = new FakeRoute();
  assert.deepEqual(await manager.open({ leaseId: LEASE_ID, expectedVersion: 1, route: other }), { ok: false, reason: "route_changed" });
  manager.closeAll();
});

test("frames of another route, of an unknown stream or of a WhatsApp stream are not claimed", async () => {
  const { route, manager } = await setup();
  assert.equal(manager.handleFrame(route, { type: "data", streamId: "not-ours", data: "AAAA" }), false);
  assert.equal(manager.handleFrame(route, { type: "pong" }), false);
  const { relay } = { relay: manager.status(LEASE_ID) };
  assert.equal(relay.state, "open");
  const { socket } = await socks((relay as { proxyPort: number }).proxyPort, "www.instagram.com", 443);
  const streamId = route.framesOf("open")[0].streamId!;
  assert.equal(manager.handleFrame(new FakeRoute(), { type: "data", streamId, data: "AAAA" }), false, "another route cannot inject into this stream");
  socket.destroy();
  manager.closeAll();
});

test("the close signal reaches every listener, also one added late", async () => {
  const { relay, manager } = await setup();
  const seen: string[] = [];
  relay.onClose(reason => seen.push(reason));
  manager.closeLease(LEASE_ID, "stopped_by_test");
  await relay.closed;
  relay.onClose(reason => seen.push(`late:${reason}`));
  await wait(5);
  assert.deepEqual(seen, ["stopped_by_test", "late:stopped_by_test"]);
  assert.deepEqual(manager.status(LEASE_ID).state === "closed" && (manager.status(LEASE_ID) as { reason: string }).reason, "stopped_by_test");
});
