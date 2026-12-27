import { randomBytes, type KeyObject } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import type { ReviewTransport } from "./review-wire";
import { checkServingWeb } from "./review-check";
import { reviewForwarder } from "./review-forward";

// Only the trusted local supervisor supplies this inherited socket pair.
// Never connect to a caller-selected address or accept control from HTTP.
const refreshMs = 15_000;
const lifetimeMs = 30_000;
const maxFrame = 33 + 1024;
const unavailable = () => Error("Review route unavailable");

export function supervisedReview(control: Duplex, port: 3001 | 3002, key: KeyObject,
  transport: ReviewTransport = "direct") {
  // The installed listener runs on Node 20, which lacks Promise.withResolvers.
  let markReady!: (available: boolean) => void;
  let markClosed!: () => void;
  const ready = new Promise<boolean>(resolve => { markReady = resolve; });
  const closed = new Promise<void>(resolve => { markClosed = resolve; });
  let forwarder: ReturnType<typeof reviewForwarder> | undefined;
  let original: string | undefined;
  let pending: string | undefined;
  let frame = "";
  let stopped = false;
  let refresh: NodeJS.Timeout | undefined;
  let deadline: NodeJS.Timeout | undefined;
  let started = performance.now(), wall = Date.now();
  let sent = started, sentWall = wall;

  function close() {
    if (stopped) return;
    stopped = true;
    clearTimeout(refresh);
    clearTimeout(deadline);
    forwarder?.close();
    forwarder = undefined;
    original = pending = undefined;
    frame = "";
    control.destroy();
    markReady(false);
    markClosed();
  }

  // An event loop stall can delay timers. Check the original deadline at
  // receipt, before signing, and again just before the first upstream byte.
  function live() {
    const elapsed = Date.now() - wall;
    if (control.destroyed || !control.readable || !control.writable || elapsed < 0 ||
        elapsed >= lifetimeMs || performance.now() - started >= lifetimeMs) close();
    return !stopped;
  }

  function challenge() {
    if (!live() || pending) return close();
    try {
      pending = randomBytes(16).toString("hex");
      sent = performance.now();
      sentWall = Date.now();
      control.write(pending + "\n");
    } catch { close(); }
  }

  async function receive(data: unknown) {
    if (!live() || !pending || !Buffer.isBuffer(data) || data.length + frame.length > maxFrame)
      return close();
    frame += data.toString("latin1");
    if (!frame.includes("\n")) return;
    if (!frame.startsWith(pending + " ") || frame.indexOf("\n") !== frame.length - 1)
      return close();
    const line = frame.slice(33);
    pending = undefined;
    frame = "";
    try {
      if (original !== undefined && line !== original) return close();
      if (transport === "private" && !(await checkServingWeb(line, port, key))) return close();
      if (!live()) return;
      if (!forwarder) {
        forwarder = reviewForwarder(line, port, key, live, transport);
        original = line;
      }
    } catch { return close(); }
    // Each successful check renews the same route. A different generation
    // needs a new supervisor and cannot inherit any prepared submissions.
    started = sent;
    wall = sentWall;
    if (!live()) return;
    const elapsed = Math.max(performance.now() - started, Date.now() - wall);
    clearTimeout(deadline);
    deadline = setTimeout(close, lifetimeMs - elapsed).unref();
    refresh = setTimeout(challenge, Math.max(1000, refreshMs - elapsed)).unref();
    markReady(true);
  }

  control.on("error", close).once("end", close).once("close", close).once("finish", close);
  if (control.readableDidRead || control.readableFlowing !== null || control.readableLength) close();
  else {
    deadline = setTimeout(close, lifetimeMs).unref();
    control.on("data", receive);
    challenge();
  }
  async function handle(kind: "handle" | "ordinary", req: IncomingMessage, res: ServerResponse) {
    if (live() && forwarder) return forwarder[kind](req, res);
    if (res.destroyed || res.writableEnded) return;
    if (res.headersSent) return res.destroy();
    res.writeHead(503, { "Cache-Control":"private, no-store", Connection:"close" }).end();
  }

  return {
    ready,
    closed,
    close,
    async prepare(req: IncomingMessage, res: ServerResponse) {
      if (!live() || !forwarder) throw unavailable();
      return forwarder.prepare(req, res);
    },
    handle: (req: IncomingMessage, res: ServerResponse) => handle("handle", req, res),
    ordinary: (req: IncomingMessage, res: ServerResponse) => handle("ordinary", req, res),
  };
}
