import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { createServer, get, IncomingMessage, ServerResponse } from "node:http";
import { Socket, type AddressInfo } from "node:net";
import { Duplex } from "node:stream";
import test from "node:test";
import { TLSSocket } from "node:tls";
import { digest, wireHeader } from "../../lib/auth/review-wire";
import { relayReviewResponse, reviewForwarder } from "./review-forward";
import { supervisedReview } from "./review-supervisor";

const { privateKey } = generateKeyPairSync("ed25519");
const line = JSON.stringify({ generation: "1".repeat(32), routed: {
  at: "2026-12-20T14:00:00+00:00", buildId: "build", fingerprint: "b".repeat(64),
  revision: "a".repeat(40), slot: "blue",
} }) + "\n";

function fixture(extra: string[] = [], upload = false) {
  const socket = Object.defineProperties(new TLSSocket(new Socket(), { isServer: true }), {
    localPort: { value: 443 }, servername: { value: "estio.co" }, remoteAddress: { value: "::1" },
  });
  const req = Object.assign(new IncomingMessage(socket), {
    method: "GET", url: "/dearbuild", complete: true, httpVersion: "1.1",
    rawHeaders: ["Host", "estio.co", ...extra],
  });
  if (!upload) req.push(null);
  const res = new ServerResponse(req);
  res.assignSocket(socket);
  return { req, res, socket };
}

function supervisor() {
  const requests: string[] = [];
  const control = new Duplex({
    read() {},
    write(bytes, _, done) { requests.push(bytes.toString("ascii").trim()); done(); },
  });
  const relay = supervisedReview(control, 3001, privateKey);
  const message = (route = line) => requests.at(-1) + " " + route;
  const send = (text: string) => control.emit("data", Buffer.from(text));
  assert.match(requests[0], /^[a-f0-9]{32}$/);
  return { requests, control, relay, message, send };
}

test("no forwarding before observation, with malformed control, or after a supervisor disconnect", async () => {
  for (const bad of ["wrong-nonce","two-frames","oversize","wrong-port","malformed","ended"]) {
    const { control, relay, message, send } = supervisor();
    const { req, res, socket } = fixture();
    await assert.rejects(relay.prepare(req, res), /unavailable/);
    if (bad === "ended") control.destroy();
    else send(bad === "wrong-nonce" ? "x"+message().slice(1) : bad === "two-frames" ? message()+message() :
      bad === "oversize" ? " ".repeat(1058) : bad === "wrong-port" ? message(line.replace("blue","green")) : message("{}\n"));
    assert.equal(await relay.ready, false);
    await relay.closed;
    send(message());
    await assert.rejects(relay.prepare(req, res), /unavailable/);
    socket.destroy();
  }
});

test("renew only the same observed route and withdraw a prepared request on loss of supervision", async t => {
  t.mock.timers.enable({ apis:["setTimeout","Date"], now:Date.now() });
  for (const reason of ["expired","generation","replay","closed","error","extra","stall","manual"]) {
    const { requests, control, relay, message, send } = supervisor();
    const first = message();
    send(first.slice(0,5));
    send(first.slice(5));
    assert.ok(await relay.ready);
    t.mock.timers.tick(15001);
    assert.equal(requests.length, 2);
    assert.notEqual(requests[0], requests[1]);
    send(message());
    t.mock.timers.tick(15001);
    assert.equal(requests.length, 3);
    const { req, res, socket } = fixture();
    const pending = await relay.prepare(req, res);
    if (reason === "expired") t.mock.timers.tick(15001);
    if (reason === "generation") send(message(line.replace("1".repeat(32),"2".repeat(32))));
    if (reason === "replay") send(first);
    if (reason === "closed") control.destroy();
    if (reason === "error") control.emit("error", Error("private diagnostic"));
    if (reason === "extra") { send(message()); send(message()); }
    if (reason === "stall") t.mock.timers.setTime(Date.now()+30001);
    if (reason === "manual") relay.close();
    await assert.rejects(pending.send(), /Unsupported forwarding request/);
    await relay.closed;
    assert.ok(control.destroyed);
    socket.destroy();
  }
});

test("rejects untrusted transport fields and responses for other requests", async () => {
  const relay = reviewForwarder(line, 3001, privateKey);
  for (const extra of [["Connection", "cookie"], ["TE", "trailers"], ["Proxy-Authorization", "test"],
    ["X-Real-IP", "127.0.0.1"], ["X-Forwarded-Port", "443"], [wireHeader, "spoof"]]) {
    const { req, res, socket } = fixture(extra);
    await assert.rejects(relay.prepare(req, res));
    socket.destroy();
  }
  const first = fixture(), second = fixture();
  await assert.rejects(relay.prepare(first.req, second.res));
  first.socket.destroy();
  second.socket.destroy();
  relay.close();
});

test("withdrawal, disconnection or changed routing stops a complete submission", async () => {
  for (const reason of ["withdraw", "disconnect", "path", "headers"]) {
    const relay = reviewForwarder(line, 3001, privateKey);
    const { req, res, socket } = fixture(["Connection", "keep-alive"]);
    const first = relay.prepare(req, res);
    await assert.rejects(relay.prepare(req, res));
    const pending = await first;
    assert.deepEqual(Object.keys(pending).sort(), ["content", "send"]);
    assert.equal(pending.content, digest(""));
    if (reason === "withdraw") relay.close();
    if (reason === "disconnect") socket.destroy();
    if (reason === "path") req.url += "?";
    if (reason === "headers") req.rawHeaders.push("Cookie", "changed");
    await assert.rejects(pending.send(), /Unsupported forwarding request/);
    req.url = "/dearbuild";
    req.rawHeaders.splice(4);
    await assert.rejects(pending.send(), /Unsupported forwarding request/);
    socket.destroy();
    relay.close();
  }
});

test("the ordinary handler cannot forward Review requests, unrelated paths or a changed upload", async () => {
  for (const [path, reason] of [
    ["/api/build/review", "reserved"], ["/studio/library", "reserved"], ["/api/build/chat-relay", "unrelated"],
    ["/api/build/product-memory?revision=1", "query"], ["/api/build/product-memory", "withdraw"],
    ["/api/build/owner-chat", "changed"], ["/api/build/product-memory", "proof"],
  ]) {
    const relay = reviewForwarder(line, 3001, privateKey);
    const { req, res, socket } = fixture(["Content-Length", "2", "Content-Type", "application/json"], true);
    req.method = "POST";
    req.url = path;
    req.headers = { host: "estio.co", "content-length": "2", "content-type": "application/json" };
    if (reason === "proof") req.rawHeaders.push(wireHeader, "fixture");
    let status = 0;
    Object.assign(res, { writeHead(code: number) { status = code; return { end() {} }; } });
    const finished = relay.ordinary(req, res);
    const readsBody = reason === "withdraw" || reason === "changed";
    assert.equal(status, readsBody ? 0 : 400, reason);
    if (reason === "withdraw") relay.close();
    if (reason === "changed") req.url = "/api/build/product-memory";
    req.push(Buffer.from("{}"));
    req.push(null);
    await finished;
    assert.equal(status, reason === "withdraw" ? 503 : 400, reason);
    relay.close();
    socket.destroy();
  }
});

test("keeps separate cookies and status, drops internal and hop fields and forces private caching", async t => {
  const server = createServer((req, res) => {
    const reply = Object.assign(new IncomingMessage(req.socket), {
      statusCode: 403, headers: { connection: "Keep-Alive, Internal" },
      rawHeaders: ["Cache-Control", "public", "CDN-Cache-Control", "public", wireHeader, "internal",
        "Connection", "Keep-Alive, Internal", "Internal", "hidden", "Set-Cookie", "a=1", "Set-Cookie", "b=2"],
    });
    reply.push(Buffer.from("refused"));
    reply.push(null);
    void relayReviewResponse(reply, res);
  });
  server.listen(0, "127.0.0.1");
  t.after(() => { server.close(); server.closeAllConnections(); });
  await once(server, "listening");
  const client = get({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, agent: false });
  const [response] = await once(client, "response") as [IncomingMessage];
  assert.equal(response.statusCode, 403);
  assert.equal(response.headers["cache-control"], "private, no-store");
  assert.deepEqual(response.headers["set-cookie"], ["a=1", "b=2"]);
  for (const field of ["cdn-cache-control", wireHeader, "internal"]) assert.equal(response.headers[field], undefined);
  let body = "";
  for await (const chunk of response) body += chunk;
  assert.equal(body, "refused");
});
