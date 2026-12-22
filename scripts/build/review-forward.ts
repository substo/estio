// Install only on the first direct TLS listener, before any body parser or
// rewrite. No environment proxy, caller destination, redirect or retry.
import type { KeyObject } from "node:crypto";
import { request, type IncomingMessage, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import { pipeline } from "node:stream/promises";
import { digest, wireHeader } from "../../lib/auth/review-wire";
import { reviewIntake } from "./review-wire";

const unsupported = () => Error("Unsupported forwarding request");
const received = new WeakSet<IncomingMessage>();
const transport = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
  "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"]);

function available(req: IncomingMessage, res: ServerResponse) {
  return res.req === req && res.socket === req.socket && !req.socket.destroyed && !req.aborted &&
    !res.headersSent && !res.destroyed && !res.writableEnded;
}

function original(req: IncomingMessage) {
  const peer = req.socket.remoteAddress;
  if (!peer || !isIP(peer) || peer.includes("%")) throw unsupported();
  const raw = req.rawHeaders.slice();
  const headers: Record<string, string> = Object.create(null);
  for (let i = 0; i < raw.length; i += 2) {
    const name = raw[i].toLowerCase();
    if (name === "connection") {
      if (!/^(close|keep-alive)$/i.test(raw[i+1])) throw unsupported();
    } else {
      if (transport.has(name) || name === "x-real-ip") throw unsupported();
      headers[name] = raw[i+1];
    }
  }
  if (headers["content-length"] !== req.headers["content-length"] ||
      headers["content-type"] !== req.headers["content-type"]) throw unsupported();
  return { raw, headers, peer, method: req.method, path: req.url };
}

function refuse(res: ServerResponse, status: number) {
  if (res.destroyed || res.writableEnded) return;
  if (res.headersSent) return res.destroy();
  res.writeHead(status, { "Cache-Control": "private, no-store", Connection: "close" }).end();
}

// Stream only end-to-end response fields. Keep repeated Set-Cookie fields
// separate. Never make a private response eligible for shared caching.
export async function relayReviewResponse(reply: IncomingMessage, res: ServerResponse) {
  if (res.destroyed || res.writableEnded) {
    reply.destroy();
    return;
  }
  try {
    const status = reply.statusCode;
    if (!status || status < 200 || status > 599) throw unsupported();
    const skip = new Set([...transport, wireHeader, "cache-control", "cdn-cache-control",
      "cloudflare-cdn-cache-control", "surrogate-control", ...String(reply.headers.connection ?? "")
        .toLowerCase().split(",").map(value => value.trim())]);
    const headers: string[] = ["Cache-Control", "private, no-store"];
    for (let i = 0; i < reply.rawHeaders.length; i += 2) {
      const field = reply.rawHeaders[i];
      if (!skip.has(field.toLowerCase())) headers.push(field, reply.rawHeaders[i+1]);
    }
    res.writeHead(status, headers);
    await pipeline(reply, res);
  } catch {
    reply.destroy();
    refuse(res, 502);
  }
}

export function reviewForwarder(line: string, port: 3001 | 3002, key: KeyObject, live = () => true) {
  const intake = reviewIntake(line, port, key, live);
  let active = true;

  // Separate intake from dispatch so the listener can withdraw a route
  // while a complete request is waiting. The envelope never leaves here.
  async function prepare(req: IncomingMessage, res: ServerResponse) {
    if (!active || !available(req, res) || received.has(req)) throw unsupported();
    received.add(req);
    const { raw, headers, peer, method, path } = original(req);
    const signed = await intake.receive(req);
    const ready = performance.now();
    const current = () => active && live() && available(req, res) && req.method === method && req.url === path &&
      req.socket.remoteAddress === peer && raw.length === req.rawHeaders.length &&
      raw.every((field, i) => field === req.rawHeaders[i]);
    if (!current()) throw unsupported();
    let used = false;
    return {
      content: digest(signed.bytes),
      async send() {
        if (used) throw unsupported();
        used = true;
        if (!current() || performance.now() - ready > 10000) throw unsupported();
        return new Promise<IncomingMessage>((resolve, reject) => {
          let responded = false;
          const upstream = request({
            host: "127.0.0.1", port: signed.port, agent: false, method, path,
            headers: { ...headers, connection: "close", "x-forwarded-host": "estio.co",
              "x-forwarded-proto": "https", "x-forwarded-port": "443", "x-forwarded-for": peer,
              [wireHeader]: signed.token },
          }, reply => {
            responded = true;
            if (reply.rawHeaders.some(value => value.includes(signed.token))) {
              reply.destroy();
              reject(unsupported());
            } else resolve(reply);
          });
          // A submitted Note can commit after the tab closes. Do not retry
          // or cancel an in-flight write when the browser loses its reply.
          const stop = () => { upstream.destroy(); reject(unsupported()); };
          const timer = setTimeout(stop, 60000);
          timer.unref();
          upstream.once("error", () => reject(unsupported()));
          upstream.once("close", () => {
            clearTimeout(timer);
            if (!responded) reject(unsupported());
          });
          upstream.end(signed.bytes);
        });
      }
    };
  }

  return {
    close() { active = false; intake.close(); },
    prepare,
    async handle(req: IncomingMessage, res: ServerResponse) {
      let pending;
      try { pending = await prepare(req, res); }
      catch { refuse(res, 400); return; }
      try { await relayReviewResponse(await pending.send(), res); }
      catch { refuse(res, 502); }
    },
  };
}
