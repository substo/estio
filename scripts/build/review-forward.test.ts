import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import { createServer, get, IncomingMessage, ServerResponse } from "node:http";
import { Socket, type AddressInfo } from "node:net";
import test from "node:test";
import { TLSSocket } from "node:tls";
import { digest, wireHeader } from "../../lib/auth/review-wire";
import { relayReviewResponse, reviewForwarder } from "./review-forward";

const { privateKey } = generateKeyPairSync("ed25519");
const line = JSON.stringify({ generation: "1".repeat(32), routed: {
  at: "2026-12-20T14:00:00+00:00", buildId: "build", fingerprint: "b".repeat(64),
  revision: "a".repeat(40), slot: "blue",
} }) + "\n";

function fixture(extra: string[] = []) {
  const socket = Object.defineProperties(new TLSSocket(new Socket(), { isServer: true }), {
    localPort: { value: 443 }, servername: { value: "estio.co" }, remoteAddress: { value: "::1" },
  });
  const req = Object.assign(new IncomingMessage(socket), {
    method: "GET", url: "/dearbuild", complete: true, httpVersion: "1.1",
    rawHeaders: ["Host", "estio.co", ...extra],
  });
  req.push(null);
  const res = new ServerResponse(req);
  res.assignSocket(socket);
  return { req, res, socket };
}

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
