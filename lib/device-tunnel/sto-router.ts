import { EventEmitter } from "node:events";
import { WebSocket } from "ws";
import { stoStreams, type StoFrame } from "./sto-streams";

export type Route = "computer" | "mobile" | "server";
type Peer = Exclude<Route, "server">;
type Link = { socket: WebSocket; since: number; seen: number; failures: number };
const preference: Route[] = ["computer", "mobile", "server"];

// One authorized binding owns one browser, one SOCKS listener and a single
// route at a time. Never replay a CONNECT, TLS payload or WhatsApp send.
export class StoRouter extends EventEmitter {
  readonly links = new Map<Peer, Link>();
  private streams = new Map<string, boolean>();
  private used = false;
  private starting = true;
  get initialized() { return !this.starting; }
  private publishing = false;
  async initialRoute() {
    const start = Date.now();
    while (!this.stopped && (this.switching || (!this.used && this.selected !== "computer" &&
        (this.macAllowed ? Date.now() - start < 32_000 : this.selected === "server" && Date.now() - start < 5_000)))) {
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!this.usable) return false;
    this.starting = false;
    this.choose(false);
    return true;
  }
  private server = stoStreams(frame => this.receive("server", frame));
  private stopped = false;
  private switching = false;
  private wake = false;
  private expires: number;
  private lastGrant = Date.now();
  private selected: Route = "server";
  private macAllowed: boolean;
  private timer: NodeJS.Timeout;
  get readyState() { return this.stopped ? WebSocket.CLOSED : WebSocket.OPEN; }
  get bufferedAmount() { return this.current()?.socket.bufferedAmount ?? 0; }
  get route() { return this.selected; }
  get mobileOnline() { return this.links.has("mobile"); }
  get usable() { return !this.stopped && !this.switching && this.valid(); }
  private valid() { return Date.now() < this.expires && Date.now() - this.lastGrant < 15_000; }
  private current() { return this.selected === "server" ? undefined : this.links.get(this.selected); }

  constructor(readonly policy: string, readonly computer: string | null, macAllowed: boolean, expires: Date | null,
    private readonly publish: (route: Route, changed: boolean) => Promise<boolean>,
    private readonly reset: () => void) {
    super();
    this.expires = expires?.getTime() ?? Infinity;
    this.macAllowed = macAllowed;
    this.timer = setInterval(() => {
      if (!this.valid()) return this.close();
      for (const [kind, link] of this.links) {
        if (Date.now() - link.seen > 35_000) this.drop(kind, link);
        else this.write(link, JSON.stringify({ type: "ping" }));
      }
    }, 10_000);
    this.timer.unref();
  }

  refresh(macAllowed: boolean, promote: boolean) {
    if (!this.valid()) return this.close();
    this.lastGrant = Date.now();
    this.macAllowed = macAllowed;
    if (!macAllowed) this.remove("computer");
    this.choose(promote);
  }

  attach(kind: Peer, ws: WebSocket) {
    if (!this.valid() || this.stopped || (kind === "computer" && (!this.computer || !this.macAllowed))) {
      return ws.close(4003, "Route unavailable");
    }
    const previous = this.links.get(kind);
    if (previous) this.drop(kind, previous);
    const link = { socket: ws, since: Date.now(), seen: Date.now(), failures: 0 };
    this.links.set(kind, link);
    ws.on("close", () => this.drop(kind, link));
    ws.on("error", () => this.drop(kind, link));
    ws.on("message", data => {
      if (this.links.get(kind) !== link) return;
      try {
        const frame = JSON.parse(data.toString());
        if (frame.type === "pong" || frame.type === "hello") {
          link.seen = Date.now();
          return;
        }
        this.receive(kind, frame);
      } catch { this.drop(kind, link); }
    });
    this.write(link, JSON.stringify({ type: "ready", bindingId: this.bindingId, gatewayNodeId: this.nodeId }));
    this.choose(false);
  }

  bindingId = "";
  nodeId = "";
  private write(link: Link, data: string) {
    const ws = link.socket;
    if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 2 * 1024 * 1024) return ws.terminate();
    try { ws.send(data); } catch { ws.terminate(); }
  }
  remove(kind: Peer) {
    const link = this.links.get(kind);
    if (link) this.drop(kind, link);
  }
  private drop(kind: Peer, link: Link) {
    if (this.links.get(kind) !== link) return;
    this.links.delete(kind);
    link.socket.terminate();
    this.choose(false);
  }
  private choose(promote: boolean) {
    if (this.stopped) return;
    if (!this.valid()) return this.close();
    if (this.publishing) { this.wake = true; return; }
    const preferred = preference.find(route => route === "server" || this.links.has(route))!;
    const lost = this.selected !== "server" && !this.current();
    const stable = preferred !== "server" && Date.now() - this.links.get(preferred)!.since >= 30_000;
    const next = !this.used || lost || (promote && stable) ? preferred : this.selected;
    const changed = next !== this.selected;
    this.publishing = true;
    this.switching = changed;
    if (changed) {
      const previous = this.current();
      if (previous) for (const streamId of this.streams.keys()) this.write(previous, JSON.stringify({ type: "close", streamId }));
      this.server.close();
      this.reset();
      this.streams.clear();
      this.selected = next;
    }
    void this.publish(next, changed).then(ok => {
      if (!ok) return this.close();
      this.publishing = this.switching = false;
      if (this.wake) { this.wake = false; this.choose(false); }
    }).catch(() => this.close());
  }

  private receive(route: Route, frame: StoFrame) {
    if (!this.usable || this.selected !== route || !frame.streamId || !this.streams.has(frame.streamId)) return;
    if (!["data", "close", "open_result"].includes(frame.type)) return;
    if (frame.type === "data" && (!this.streams.get(frame.streamId) || typeof frame.data !== "string")) return;
    if (frame.type === "open_result") {
      if (this.streams.get(frame.streamId) || typeof frame.ok !== "boolean") return;
      if (frame.ok) this.streams.set(frame.streamId, true);
    }
    if (frame.type === "close" || (frame.type === "open_result" && frame.ok !== true)) this.streams.delete(frame.streamId);
    this.emit("message", Buffer.from(JSON.stringify(frame)));
    if (frame.type === "open_result" && route !== "server") {
      const link = this.links.get(route);
      if (link && (link.failures = frame.ok === true ? 0 : link.failures + 1) >= 3) this.drop(route, link);
    }
  }

  send(data: string) {
    const frame: StoFrame = JSON.parse(data);
    if (frame.type === "ready" || frame.type === "ping") return;
    if (!frame.streamId || "listener" in frame) return;
    if (frame.type === "close") this.streams.delete(frame.streamId);
    if (!this.usable) {
      if (frame.type === "close") return;
      throw new Error("Route changing");
    }
    if (frame.type === "data" && !this.streams.get(frame.streamId)) return;
    if (frame.type === "open") {
      this.used = true;
      this.streams.set(frame.streamId, false);
    }
    if (this.selected === "server") void this.server.handle(frame).catch(() => this.close());
    else if (this.current()) this.write(this.current()!, data);
    else throw new Error("No current route");
  }

  close(_code?: number, _message?: string) {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.timer);
    this.server.close();
    for (const link of this.links.values()) link.socket.terminate();
    this.links.clear();
    this.streams.clear();
    this.emit("close");
  }
}
