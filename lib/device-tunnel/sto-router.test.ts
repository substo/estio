import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { StoRouter, type Route } from "./sto-router";
import { stoStreams, type StoFrame } from "./sto-streams";
import { trustedStoGateway } from "../studio/companion/sto-computer";

const tick = () => new Promise(resolve => setImmediate(resolve));
class Link extends EventEmitter {
  readyState = Number(WebSocket.OPEN);
  bufferedAmount = 0;
  frames: StoFrame[] = [];
  send(data: string) { this.frames.push(JSON.parse(data)); }
  close() { this.terminate(); }
  terminate() {
    if (this.readyState !== WebSocket.CLOSED) {
      this.readyState = WebSocket.CLOSED;
      this.emit("close");
    }
  }
  asSocket() { return this as unknown as WebSocket; }
}
test("a single login changes route on failure without replaying the interrupted stream", async t => {
  const routes: Route[] = [];
  const phone = new Link(), mac = new Link();
  const router = new StoRouter("policy", "mac", true, null,
    async (route, changed) => { if (changed) routes.push(route); return true; }, () => {});
  t.after(() => router.close());
  router.attach("mobile", phone.asSocket());
  router.attach("computer", mac.asSocket());
  await tick();
  assert.equal(router.route, "computer");
  assert.ok(await router.initialRoute());
  assert.equal(router.initialized, true);
  await tick();
  const streamId = randomUUID();
  const messages: StoFrame[] = [];
  router.on("message", data => messages.push(JSON.parse(data.toString())));
  router.send(JSON.stringify({ type: "open", streamId, host: "web.whatsapp.com", port: 443 }));
  const receive = (link: Link, frame: object) => link.emit("message", JSON.stringify({ streamId, ...frame }));
  receive(phone, { type: "open_result", ok: true });
  receive(mac, { type: "data", data: "QQ==" });
  assert.equal(messages.length, 0);
  receive(mac, { type: "open_result", ok: true });
  router.send(JSON.stringify({ type: "data", streamId, data: "QQ==" }));
  mac.terminate();
  await tick();
  assert.equal(router.route, "mobile");
  assert.equal(phone.frames.some(frame => frame.streamId === streamId), false);
  receive(mac, { type: "data", data: "QQ==" });
  assert.equal(messages.length, 1);
  router.attach("computer", new Link().asSocket());
  await tick();
  router.refresh(true, true);
  await tick();
  assert.equal(router.route, "mobile");
  router.links.get("computer")!.since -= 31_000;
  router.refresh(true, false);
  await tick();
  assert.equal(router.route, "mobile");
  router.refresh(true, true);
  await tick();
  router.refresh(false, false);
  await tick();
  phone.terminate();
  await tick();
  assert.deepEqual(routes, ["mobile", "computer", "mobile", "computer", "mobile", "server"]);
});

test("expiry, denied control updates and missing Mac consent cannot grant access", async () => {
  const expired = new StoRouter("policy", "mac", true, new Date(0), async () => true, () => {});
  expired.refresh(true, true);
  assert.equal(expired.readyState, WebSocket.CLOSED);
  const mac = new Link();
  const denied = new StoRouter("policy", null, true, null, async () => false, () => {});
  denied.attach("computer", mac.asSocket());
  assert.equal(mac.readyState, WebSocket.CLOSED);
  denied.attach("mobile", new Link().asSocket());
  await tick();
  assert.equal(denied.readyState, WebSocket.CLOSED);
  assert.throws(() => denied.send(JSON.stringify({ type: "open", streamId: randomUUID() })));
});

test("Mac and server reject foreign hosts, mixed DNS, arbitrary ports and late answers", async () => {
  const frames: StoFrame[] = [];
  let dials = 0;
  const streams = stoStreams(frame => frames.push(frame), async () => ["8.8.8.8", "127.0.0.1"],
    (() => { dials++; throw new Error("forbidden"); }) as any);
  const open = { type: "open", host: "web.whatsapp.com", port: 443, streamId: randomUUID() };
  for (const change of [{ host: "whatsapp.com.example.org" }, { listener: "studio" }, { port: 80 }, {}]) {
    await streams.handle({ ...open, ...change });
  }
  assert.equal(frames.length, 4);
  assert.ok(frames.every(frame => frame.ok === false));
  const pending = stoStreams(frame => frames.push(frame), async () => ["8.8.8.8"],
    (() => { dials++; throw new Error("cancelled"); }) as any);
  const work = pending.handle(open);
  pending.close();
  await work;
  assert.equal(dials, 0);
  assert.ok(trustedStoGateway("wss://node.egress.estio.co/device-tunnel/v1/device"));
  assert.ok(!trustedStoGateway("wss://node.estio.co.example.org/device-tunnel/v1/device"));
});


test("an allowed destination uses the approved DNS result and forwards bytes once", async () => {
  const replies: StoFrame[] = [], writes: Buffer[] = [];
  let destroyed = false;
  const socket = Object.assign(new EventEmitter(), {
    writableLength: 0, write(data: Buffer) { writes.push(data); },
    setTimeout() {}, destroy() { destroyed = true; },
  });
  const streams = stoStreams(frame => replies.push(frame), async () => ["8.8.8.8"], ((target: any) => {
    assert.deepEqual(target, { host: "8.8.8.8", port: 443 });
    return socket;
  }) as any);
  const streamId = randomUUID();
  await streams.handle({ type: "open", streamId, host: "web.whatsapp.com", port: 443 });
  socket.emit("connect");
  await streams.handle({ type: "data", streamId, data: "QQ==" });
  socket.emit("data", Buffer.from("B"));
  streams.close();
  socket.emit("data", Buffer.from("C"));
  assert.equal(destroyed, true);
  assert.deepEqual(writes, [Buffer.from("A")]);
  assert.deepEqual(replies, [{ type: "open_result", streamId, ok: true }, { type: "data", streamId, data: "Qg==" }]);
});
