/**
 * Studio Trends phase 5 (subtask 3): the Mac's relay client. It lets the gateway's Trends listener use this Mac's network for ONE lease.
 *
 * It speaks the device tunnel protocol (frames open / open_result / data / close / ping) over one WebSocket the gateway accepted for a
 * 60-second, single-use token bound to the lease. It carries Trends streams only:
 *   - an `open` is accepted only when it carries the Trends listener tag and this lease's platform,
 *   - the host must be a domain name inside the lease's suffixes (granted destinations inside the platform's final list), port 443,
 *   - this Mac resolves the name itself, and EVERY answer must be a public address (no private, loopback, link-local, carrier-grade NAT,
 *     unique-local, metadata, or IPv4 hidden in IPv6). One bad answer refuses the stream: no choosing the good one.
 *   - it dials the validated address, never the name again, so a second answer cannot slip in. It tries nothing else: no fallback dial.
 *   - streams, bytes and idle time are capped. When the WebSocket closes or the signal aborts, every stream closes.
 * It reads no page, no cookie and no credential: it moves bytes of TLS the browser opened end to end.
 *
 * Test hooks. `testOnly` replaces DNS and the dial so a test can point an allowlisted name at a local fixture. It is a constructor
 * argument only: no environment variable, no command-line flag and no companion command passes it, and the constructor throws when
 * NODE_ENV is "production". A test also checks that the companion's command file never mentions it.
 */
import { lookup } from "node:dns/promises";
import { connect, type Socket } from "node:net";
import { WebSocket } from "ws";
import type { TrendsPlatform } from "../trends/contract";
import {
  allPublic, effectiveSuffixes, relayHostIssue, RELAY_LIMITS, TRENDS_RELAY_LISTENER_TAG, TRENDS_RELAY_PROTOCOL_VERSION, relayAddressIssue,
} from "../trends/devices/relay-policy";

export interface RelayResolver { (host: string): Promise<string[]> }
export interface RelayDialer { (address: string, port: number): Socket }
export interface TrendsRelayTestHooks { resolve?: RelayResolver; dial?: RelayDialer }

export interface TrendsRelayClientOptions {
  /** The gateway's `wss://…/v1/trends-device` URL and the 60-second token. */
  endpoint: string;
  token: string;
  platform: TrendsPlatform;
  /** The grant's destinations. The client enforces them inside the platform's list. */
  destinations: readonly string[];
  maxStreams?: number;
  streamIdleMs?: number;
  connectMs?: number;
}
export type RelayEnd = { reason: "aborted" | "gateway_closed" | "gateway_error" | "refused_by_gateway" | "failed" };

const systemResolver: RelayResolver = async host => (await lookup(host, { all: true, verbatim: true })).map(entry => entry.address);
const systemDial: RelayDialer = (address, port) => connect({ host: address, port });
const MAX_FRAME = 512 * 1024;

export function createTrendsRelayClient(options: TrendsRelayClientOptions, testOnly?: TrendsRelayTestHooks) {
  if (testOnly && process.env.NODE_ENV === "production") throw new Error("relay test hooks are not available in production");
  const resolve: RelayResolver = testOnly?.resolve ?? systemResolver;
  const dial: RelayDialer = testOnly?.dial ?? systemDial;
  const suffixes = effectiveSuffixes(options.destinations, options.platform);
  const maxStreams = Math.min(options.maxStreams ?? RELAY_LIMITS.maxStreams, RELAY_LIMITS.maxStreams);
  const streamIdleMs = options.streamIdleMs ?? RELAY_LIMITS.streamIdleMs;
  const connectMs = options.connectMs ?? 15_000;
  const counters = { opened: 0, refused: 0, dialed: 0, bytes: 0 };
  const refusals = new Map<string, number>();
  const refuse = (kind: string) => { counters.refused += 1; refusals.set(kind, (refusals.get(kind) ?? 0) + 1); };
  if (suffixes.length === 0) throw new Error("no_destination_in_common");

  async function run(signal: AbortSignal): Promise<RelayEnd> {
    if (signal.aborted) return { reason: "aborted" };
    const streams = new Map<string, { socket: Socket; bytes: number; max: number; idle: NodeJS.Timeout | null }>();
    const pending = new Set<string>();
    let ws: WebSocket;
    try {
      ws = new WebSocket(options.endpoint, { headers: { authorization: `Bearer ${options.token}` }, maxPayload: MAX_FRAME, handshakeTimeout: 15_000, followRedirects: false });
    } catch { return { reason: "failed" }; }

    return new Promise<RelayEnd>(done => {
      let finished = false;
      const send = (frame: Record<string, unknown>) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame)); };
      const closeStream = (id: string, notify: boolean) => {
        const stream = streams.get(id);
        pending.delete(id);
        if (!stream) return;
        streams.delete(id);
        if (stream.idle) clearTimeout(stream.idle);
        stream.socket.destroy();
        if (notify) send({ type: "close", streamId: id });
      };
      const finish = (reason: RelayEnd["reason"]) => {
        if (finished) return;
        finished = true;
        signal.removeEventListener("abort", onAbort);
        for (const id of [...streams.keys()]) closeStream(id, false);
        pending.clear();
        try { ws.close(1000, "relay ended"); } catch { /* already closed */ }
        setTimeout(() => { try { ws.terminate(); } catch { /* gone */ } }, 500).unref?.();
        done({ reason });
      };
      const onAbort = () => finish("aborted");
      signal.addEventListener("abort", onAbort, { once: true });

      const touch = (id: string) => {
        const stream = streams.get(id);
        if (!stream) return;
        if (stream.idle) clearTimeout(stream.idle);
        stream.idle = setTimeout(() => closeStream(id, true), streamIdleMs);
        stream.idle.unref?.();
      };

      async function open(frame: Record<string, unknown>) {
        const id = typeof frame.streamId === "string" && frame.streamId.length > 0 && frame.streamId.length <= 64 ? frame.streamId : null;
        if (!id) return;
        const reject = (kind: string) => { refuse(kind); send({ type: "open_result", streamId: id, ok: false, error: kind }); };
        // Only the Trends listener's opens count, for this lease's platform. Anything else is not ours.
        if (frame.listener !== TRENDS_RELAY_LISTENER_TAG) return reject("not_trends");
        if (frame.platform !== options.platform) return reject("wrong_platform");
        if (streams.has(id) || pending.has(id) || streams.size + pending.size >= maxStreams) return reject("stream_cap");
        const issue = relayHostIssue(frame.host, frame.port, suffixes);
        if (issue) return reject(`host_${issue}`);
        const host = frame.host as string;
        pending.add(id);
        let addresses: string[];
        try { addresses = await resolve(host); } catch { pending.delete(id); return reject("dns_failed"); }
        if (finished || !pending.has(id)) return;
        // Every answer must be public. One private, link-local, carrier-grade NAT, unique-local, loopback or metadata answer refuses the stream.
        if (!allPublic(addresses)) { pending.delete(id); return reject(`address_${addresses.map(relayAddressIssue).find(Boolean) ?? "none"}`); }
        const address = addresses.find(item => item.includes(".")) ?? addresses[0];
        const max = Math.min(Number.isSafeInteger(frame.maxBytes) && (frame.maxBytes as number) > 0 ? (frame.maxBytes as number) : RELAY_LIMITS.hardStreamBytes, RELAY_LIMITS.hardStreamBytes);
        let socket: Socket;
        try { socket = dial(address, 443); } catch { pending.delete(id); return reject("dial_failed"); }
        counters.dialed += 1;
        const timeout = setTimeout(() => { if (pending.has(id)) { pending.delete(id); socket.destroy(); reject("connect_timeout"); } }, connectMs);
        timeout.unref?.();
        socket.on("error", () => { clearTimeout(timeout); if (pending.delete(id)) reject("connect_failed"); else closeStream(id, true); });
        socket.once("connect", () => {
          clearTimeout(timeout);
          if (finished || !pending.delete(id)) { socket.destroy(); return; }
          const stream = { socket, bytes: 0, max, idle: null as NodeJS.Timeout | null };
          streams.set(id, stream);
          counters.opened += 1;
          send({ type: "open_result", streamId: id, ok: true });
          touch(id);
          socket.on("data", (raw: Buffer | string) => {
            const chunk = typeof raw === "string" ? Buffer.from(raw) : raw;
            stream.bytes += chunk.length; counters.bytes += chunk.length;
            if (stream.bytes > stream.max) { refuse("stream_byte_cap"); closeStream(id, true); return; }
            for (let offset = 0; offset < chunk.length; offset += RELAY_LIMITS.chunkBytes) send({ type: "data", streamId: id, data: chunk.subarray(offset, offset + RELAY_LIMITS.chunkBytes).toString("base64") });
            touch(id);
          });
          socket.on("close", () => closeStream(id, true));
        });
      }

      ws.on("open", () => send({ type: "hello", networkType: "mac", trendsRelay: { protocolVersion: TRENDS_RELAY_PROTOCOL_VERSION } }));
      ws.on("message", raw => {
        if (finished) return;
        let frame: Record<string, unknown>;
        try { frame = JSON.parse(raw.toString()); } catch { return finish("failed"); }
        switch (frame.type) {
          case "open": void open(frame).catch(() => { if (typeof frame.streamId === "string") send({ type: "open_result", streamId: frame.streamId, ok: false, error: "failed" }); }); return;
          case "data": {
            const id = typeof frame.streamId === "string" ? frame.streamId : "";
            const stream = streams.get(id);
            if (!stream || typeof frame.data !== "string") return;
            const data = Buffer.from(frame.data, "base64");
            stream.bytes += data.length; counters.bytes += data.length;
            if (data.length === 0 || data.length > RELAY_LIMITS.chunkBytes * 4 || stream.bytes > stream.max) { refuse("stream_byte_cap"); closeStream(id, true); return; }
            stream.socket.write(data);
            touch(id);
            return;
          }
          case "close": if (typeof frame.streamId === "string") closeStream(frame.streamId, false); return;
          case "ping": send({ type: "pong", networkType: "mac" }); return;
          default: return; // ready, and anything this client does not know, is ignored
        }
      });
      ws.on("unexpected-response", () => finish("refused_by_gateway"));
      ws.on("close", () => finish("gateway_closed"));
      ws.on("error", () => finish("gateway_error"));
    });
  }

  return { run, stats: () => ({ ...counters, refusals: Object.fromEntries(refusals) }), suffixes };
}
export type TrendsRelayClient = ReturnType<typeof createTrendsRelayClient>;
