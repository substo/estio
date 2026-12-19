/**
 * Studio Trends phase 5 (subtask 3): the gateway's restricted Trends relay listener.
 *
 * One listener per active relay or claimed cloud browser lease. It has its own stream
 * set, its own allowlist (the lease's granted destinations inside the platform's final list), its own caps, and its bytes never touch the
 * WhatsApp send-proof counters (the gateway routes a Trends stream's frames here before any WhatsApp code sees them).
 *
 * Rules, all enforced here and again on the device:
 *   - A listener opens only for a lease the server confirms right now (`authority.verify`), on exactly the device that carries it, at the
 *     grant version the caller expects, and only for a device that reported the relay capability.
 *   - It binds 127.0.0.1 on an ephemeral port. Only SOCKS5 CONNECT to a domain name is accepted: no IP literal, no BIND, no UDP ASSOCIATE,
 *     no port other than 443, no host outside the lease's suffixes, no localhost, `.internal` or metadata name.
 *   - Caps per lease: open streams, bytes (what is left of the lease's limit), requests, duration (what is left of the lease's seconds and
 *     its expiry), idle streams and an idle listener.
 *   - The listener re-checks the lease every `verifyEveryMs` (read only) and reports usage every `renewEveryMs` through `renewLease`. A stop,
 *     a revoke, an expiry, a grant version change, a device that went offline or a denied renewal closes the listener and every stream.
 *   - A closed listener never reopens the same lease. On close the lease is ended on the server (`stopLease`), so it cannot reopen anywhere.
 *   - There is no direct fallback. If the device route is gone, connections to the listener fail. Nothing dials out from here.
 */
import { createServer, type Server, type Socket } from "node:net";
import { randomUUID } from "node:crypto";
import type { TrendsApp, TrendsPlatform } from "../studio/trends/contract";
import { isRemoteOperation, type DeviceKind } from "../studio/trends/devices/policy";
import type { Principal, RelayLeaseCheck } from "../studio/trends/devices/store";
import { effectiveSuffixes, MIN_TRENDS_RELAY_PROTOCOL, RELAY_LIMITS, relayHostIssue, TRENDS_RELAY_LISTENER_TAG, type HostIssue } from "../studio/trends/devices/relay-policy";

export interface RelayFrame {
  type: string;
  streamId?: string;
  host?: string;
  port?: number;
  data?: string;
  ok?: boolean;
  error?: string;
  /** Set on `open` frames of this listener only. The device accepts a Trends stream only with this tag. */
  listener?: string;
  /** The destination class (the lease's platform) the device checks against its own embedded list. */
  platform?: string;
  /** The most this stream may move, both ways. The device also keeps its own hard cap. */
  maxBytes?: number;
}

/** The device that carries traffic. The gateway wraps an Android tunnel WebSocket or a Mac relay WebSocket in this. */
export interface TrendsRelayRoute {
  readonly kind: DeviceKind;
  readonly deviceId: string;
  readonly locationId: string;
  /** A Mac relay socket is issued for one lease. Null for an Android tunnel. */
  readonly boundLeaseId: string | null;
  /** The relay protocol the device reported. 0 when it never reported one. */
  relayProtocol: number;
  isOpen(): boolean;
  /** Throws when the route cannot carry the frame. */
  send(frame: RelayFrame): void;
  bufferedAmount?(): number;
}

export type VerifyResult = { ok: true; check: RelayLeaseCheck } | { ok: false; reason: string };
export interface RelayUsage { bytes: number; requests: number }
export interface RelayAuthority {
  /** Read only. Fenced by lease id, grant version, device kind and id. */
  verify(input: { locationId: string; leaseId: string; expectedVersion: number; deviceKind: DeviceKind; deviceId: string }): Promise<VerifyResult>;
  /** Usage report through renewLease. A denial means the server stopped the lease. */
  report(principal: Principal, leaseId: string, usage: RelayUsage): Promise<{ ok: true; expiresAt: number } | { ok: false; reason: string }>;
  /** Ends the lease with its last usage (stopLease). Best effort. */
  finish(principal: Principal, leaseId: string, usage: RelayUsage): Promise<void>;
  /** The device route died while listeners were open. Stops the device's leases (disconnectDevice). */
  routeLost(input: { app: TrendsApp; locationId: string; deviceKind: DeviceKind; deviceId: string }): Promise<void>;
}

export type OpenRefusal = "lease_closed" | "route_closed" | "route_changed" | "companion_update_required" | "lease_mismatch" | "destination_not_allowed" | "listen_failed" | string;
export interface RelayHandle {
  leaseId: string;
  proxyHost: "127.0.0.1";
  proxyPort: number;
  platform: TrendsPlatform;
  /** Epoch ms. The listener closes at the latest then. */
  closesAt: number;
  /** Resolves once, when the listener and every stream are closed. */
  closed: Promise<{ reason: string }>;
  onClose(listener: (reason: string) => void): void;
}
export type RelayStatus =
  | { state: "open"; proxyPort: number; streams: number; bytes: number; requests: number; closesAt: number }
  | { state: "closed"; reason: string; closedAt: number }
  | { state: "unknown" };

export interface TrendsRelayManagerDeps {
  authority: RelayAuthority;
  now?: () => number;
  limits?: Partial<{ [K in keyof typeof RELAY_LIMITS]: number }>;
  /** Called with a short code for diagnostics. Never a host, address, token or body. */
  log?: (event: string, detail?: Record<string, string | number>) => void;
  minRelayProtocol?: number;
}

const CLOSED_KEPT = 2000;
const CLOUD_AUTHORITY_TIMEOUT_MS = 1_000;
const SOCKS_OK = Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]);
const socksFail = (code: number) => Buffer.from([0x05, code, 0x00, 0x01, 0, 0, 0, 0, 0, 0]);
/** Reasons that mean the server already ended the lease. Everything else we end ourselves. */
const SERVER_STOPPED = new Set(["lease_stopped", "lease_expired", "grant_revoked", "grant_expired", "version_stale", "lease_not_found", "not_member", "trends_disabled",
  "operation_disabled", "remote_execution_unverified", "device_unsupported", "device_not_owned", "connection_unavailable", "limit_reached", "wrong_realm"]);

interface StreamState { id: string; socket: Socket; phase: "pending" | "open"; idle: NodeJS.Timeout | null; openTimer: NodeJS.Timeout | null; bytes: number; maxBytes: number; promote: () => void }
interface RelayState {
  leaseId: string;
  expectedVersion: number;
  route: TrendsRelayRoute;
  check: RelayLeaseCheck;
  suffixes: string[];
  platform: TrendsPlatform;
  server: Server;
  port: number;
  sockets: Set<Socket>;
  streams: Map<string, StreamState>;
  bytesCap: number; requestsCap: number;
  bytes: number; requests: number;
  pendingBytes: number; pendingRequests: number;
  deadline: number; expiresAt: number;
  lastActivity: number; lastRenew: number;
  ticker: NodeJS.Timeout | null; inflight: boolean; misses: number;
  open: boolean;
  listeners: Set<(reason: string) => void>;
  finish: (value: { reason: string }) => void;
  handle: RelayHandle;
}

export function createTrendsRelayManager(deps: TrendsRelayManagerDeps) {
  const now = deps.now ?? Date.now;
  const limits = { ...RELAY_LIMITS, ...(deps.limits ?? {}) };
  const log = deps.log ?? (() => undefined);
  const minProtocol = deps.minRelayProtocol ?? MIN_TRENDS_RELAY_PROTOCOL;
  const relays = new Map<string, RelayState>();
  const closed = new Map<string, { reason: string; at: number }>();
  /** streamId -> relay. A frame from a device reaches a relay only through here. */
  const streamIndex = new Map<string, RelayState>();
  const refusals = new Map<string, number>();
  const refuse = (kind: string) => refusals.set(kind, (refusals.get(kind) ?? 0) + 1);

  const principalOf = (relay: RelayState): Principal => relay.check.principal;
  const isCloud = (relay: RelayState) => relay.check.lease.operation === "cloud_browser";
  const checkInput = (leaseId: string, expectedVersion: number, route: TrendsRelayRoute) => ({
    locationId: route.locationId, leaseId, expectedVersion, deviceKind: route.kind, deviceId: route.deviceId,
  });
  function matches(check: RelayLeaseCheck, previous: RelayLeaseCheck): boolean {
    return check.lease.id === previous.lease.id && check.lease.grantId === previous.lease.grantId &&
      check.lease.grantVersion === previous.lease.grantVersion && check.lease.operation === previous.lease.operation &&
      check.lease.deviceKind === previous.lease.deviceKind && check.lease.deviceId === previous.lease.deviceId &&
      check.principal.app === previous.principal.app && check.principal.locationId === previous.principal.locationId &&
      check.principal.userId === previous.principal.userId && check.platform === previous.platform &&
      check.cloudTargetHost === previous.cloudTargetHost && check.cloudInteractive === previous.cloudInteractive &&
      check.grant.connectionId === previous.grant.connectionId && check.cloudConnectionVersion === previous.cloudConnectionVersion;
  }

  function sendTo(relay: RelayState, frame: RelayFrame): boolean {
    try {
      if (!relay.route.isOpen()) return false;
      relay.route.send(frame);
      return true;
    } catch { return false; }
  }

  function removeStream(relay: RelayState, stream: StreamState, notifyDevice: boolean, reply?: Buffer) {
    if (!relay.streams.delete(stream.id)) { stream.socket.destroy(); return; }
    streamIndex.delete(stream.id);
    if (stream.idle) clearTimeout(stream.idle);
    if (stream.openTimer) clearTimeout(stream.openTimer);
    if (reply && !stream.socket.destroyed) { stream.socket.end(reply); setTimeout(() => stream.socket.destroy(), 200).unref?.(); } else stream.socket.destroy();
    if (notifyDevice) sendTo(relay, { type: "close", streamId: stream.id });
  }

  function close(relay: RelayState, reason: string) {
    if (!relay.open) return;
    relay.open = false;
    relays.delete(relay.leaseId);
    if (relay.ticker) clearInterval(relay.ticker);
    relay.server.close();
    for (const stream of [...relay.streams.values()]) removeStream(relay, stream, true);
    for (const socket of relay.sockets) socket.destroy();
    relay.sockets.clear();
    closed.set(relay.leaseId, { reason, at: now() });
    trimClosed();
    log("relay_closed", { reason });
    const usage = { bytes: relay.pendingBytes, requests: relay.pendingRequests };
    relay.pendingBytes = 0; relay.pendingRequests = 0;
    // The lease ends on the server too, so it cannot be opened again on another gateway or after a restart. Best effort.
    if (!SERVER_STOPPED.has(reason) || usage.bytes > 0 || usage.requests > 0) void deps.authority.finish(principalOf(relay), relay.leaseId, usage).catch(() => undefined);
    for (const listener of relay.listeners) { try { listener(reason); } catch { /* a listener must not break the close */ } }
    relay.finish({ reason });
  }

  function trimClosed() {
    while (closed.size > CLOSED_KEPT) closed.delete(closed.keys().next().value as string);
  }

  // ---- A client connection on the listener (a browser, speaking SOCKS5) -------------------------------------------------------

  function onClient(relay: RelayState, socket: Socket) {
    if (!relay.open || relay.sockets.size >= limits.maxStreams) { refuse("stream_cap"); socket.destroy(); return; }
    relay.sockets.add(socket);
    socket.setNoDelay(true);
    let phase: "greeting" | "request" | "pending" | "stream" = "greeting";
    let buffer = Buffer.alloc(0);
    let stream: StreamState | null = null;
    const handshake = setTimeout(() => { if (phase !== "stream") { refuse("handshake_timeout"); socket.destroy(); } }, limits.handshakeMs);
    handshake.unref?.();
    const fail = (code: number, kind: string) => { refuse(kind); if (!socket.destroyed) socket.write(socksFail(code), () => socket.destroy()); setTimeout(() => socket.destroy(), 200).unref?.(); };
    socket.on("close", () => {
      clearTimeout(handshake);
      relay.sockets.delete(socket);
      if (stream) removeStream(relay, stream, true);
    });
    socket.on("error", () => undefined);

    const forward = (chunk: Buffer) => {
      if (!stream || !relay.open) return;
      for (let offset = 0; offset < chunk.length; offset += limits.chunkBytes) {
        const part = chunk.subarray(offset, offset + limits.chunkBytes);
        if (!count(relay, stream, part.length)) return;
        if (!sendTo(relay, { type: "data", streamId: stream.id, data: part.toString("base64") })) { close(relay, "route_lost"); return; }
      }
      touch(relay, stream);
      const buffered = relay.route.bufferedAmount?.() ?? 0;
      if (buffered > 2 * 1024 * 1024) {
        socket.pause();
        const poll = setInterval(() => {
          if (socket.destroyed || !relay.open) { clearInterval(poll); return; }
          if ((relay.route.bufferedAmount?.() ?? 0) < 512 * 1024) { clearInterval(poll); socket.resume(); }
        }, 25);
        poll.unref?.();
      }
    };

    const parse = () => {
      for (;;) {
        if (phase === "greeting") {
          if (buffer.length < 2) return;
          if (buffer[0] !== 0x05) return fail(0x01, "not_socks5");
          const methods = buffer[1];
          if (buffer.length < 2 + methods) return;
          const noAuth = buffer.subarray(2, 2 + methods).includes(0x00);
          buffer = buffer.subarray(2 + methods);
          if (!noAuth) { socket.write(Buffer.from([0x05, 0xff]), () => socket.destroy()); return refuse("no_method"); }
          socket.write(Buffer.from([0x05, 0x00]));
          phase = "request";
          continue;
        }
        if (phase !== "request") return;
        if (buffer.length < 4) return;
        if (buffer[0] !== 0x05 || buffer[2] !== 0x00) return fail(0x01, "bad_request");
        if (buffer[1] !== 0x01) return fail(0x07, buffer[1] === 0x02 ? "bind" : buffer[1] === 0x03 ? "udp_associate" : "command"); // only CONNECT
        if (buffer[3] !== 0x03) return fail(0x08, "address_type"); // never an IPv4 or IPv6 literal
        if (buffer.length < 5) return;
        const hostLength = buffer[4];
        if (hostLength === 0) return fail(0x01, "empty_host");
        const total = 5 + hostLength + 2;
        if (buffer.length < total) return;
        if (buffer.length > total) return fail(0x01, "early_data"); // a client must wait for our reply before sending
        const host = buffer.subarray(5, 5 + hostLength).toString("latin1");
        const port = buffer.readUInt16BE(5 + hostLength);
        buffer = Buffer.alloc(0);
        const issue: HostIssue | null = relayHostIssue(host, port, relay.suffixes);
        if (issue || (isCloud(relay) && !relay.check.cloudInteractive && host !== relay.check.cloudTargetHost)) {
          fail(0x02, issue ? `host_${issue}` : "cloud_host_mismatch");
          return;
        }
        if (relay.requests >= relay.requestsCap) { fail(0x02, "request_cap"); close(relay, "limit_reached"); return; }
        if (relay.streams.size >= limits.maxStreams) return fail(0x01, "stream_cap");
        if (relay.bytes >= relay.bytesCap) { fail(0x02, "byte_cap"); close(relay, "limit_reached"); return; }
        if (!relay.route.isOpen()) { fail(0x03, "route_closed"); close(relay, "route_lost"); return; }
        const id = randomUUID();
        stream = { id, socket, phase: "pending", idle: null, openTimer: null, bytes: 0, maxBytes: Math.min(relay.bytesCap - relay.bytes, limits.hardStreamBytes), promote: () => { phase = "stream"; } };
        relay.streams.set(id, stream);
        streamIndex.set(id, relay);
        relay.requests += 1; relay.pendingRequests += 1;
        phase = "pending";
        clearTimeout(handshake);
        socket.pause();
        const opening = stream;
        stream.openTimer = setTimeout(() => {
          if (opening.phase !== "pending") return;
          refuse("open_timeout");
          if (isCloud(relay)) close(relay, "destination_unreachable");
          else { fail(0x04, "open_timeout"); removeStream(relay, opening, true); }
        }, limits.openMs);
        stream.openTimer.unref?.();
        const sent = sendTo(relay, { type: "open", streamId: id, host, port: 443, listener: TRENDS_RELAY_LISTENER_TAG, platform: relay.platform, maxBytes: stream.maxBytes });
        if (!sent) { fail(0x03, "route_closed"); close(relay, "route_lost"); return; }
        socket.resume();
        return;
      }
    };

    socket.on("data", chunk => {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (phase === "stream") { forward(data); return; }
      if (phase === "pending") { refuse("early_data"); socket.destroy(); return; }
      buffer = Buffer.concat([buffer, data]);
      if (buffer.length > 600) { refuse("handshake_size"); socket.destroy(); return; }
      parse();
    });
  }

  function touch(relay: RelayState, stream: StreamState) {
    relay.lastActivity = now();
    if (stream.idle) clearTimeout(stream.idle);
    stream.idle = setTimeout(() => removeStream(relay, stream, true), limits.streamIdleMs);
    stream.idle.unref?.();
  }
  /** Counts bytes against the stream and the lease. False (and the relay is closed) when a cap is hit. */
  function count(relay: RelayState, stream: StreamState, bytes: number): boolean {
    stream.bytes += bytes; relay.bytes += bytes; relay.pendingBytes += bytes;
    if (relay.bytes > relay.bytesCap) { refuse("byte_cap"); close(relay, "limit_reached"); return false; }
    if (stream.bytes > stream.maxBytes) { refuse("stream_byte_cap"); removeStream(relay, stream, true); return false; }
    return true;
  }

  // ---- Frames from the device ---------------------------------------------------------------------------------------------------

  /** True when the frame belongs to a Trends stream on `route`. The gateway then skips every WhatsApp code path. */
  function handleFrame(route: TrendsRelayRoute, frame: RelayFrame): boolean {
    const id = typeof frame.streamId === "string" ? frame.streamId : "";
    const relay = id ? streamIndex.get(id) : undefined;
    if (!relay || relay.route !== route) return false;
    const stream = relay.streams.get(id);
    if (!stream || !relay.open) return true;
    if (frame.type === "open_result") {
      if (stream.phase !== "pending") return true;
      if (stream.openTimer) clearTimeout(stream.openTimer);
      stream.openTimer = null;
      if (frame.ok !== true) {
        refuse("device_refused");
        if (isCloud(relay)) close(relay, "destination_unreachable");
        else removeStream(relay, stream, false, socksFail(0x05));
        return true;
      }
      stream.phase = "open";
      stream.promote();
      stream.socket.write(SOCKS_OK);
      touch(relay, stream);
      return true;
    }
    if (frame.type === "data") {
      if (stream.phase !== "open" || typeof frame.data !== "string") return true;
      const data = Buffer.from(frame.data, "base64");
      if (data.length === 0 || data.length > limits.chunkBytes * 4) { removeStream(relay, stream, true); return true; }
      if (!count(relay, stream, data.length)) return true;
      touch(relay, stream);
      stream.socket.write(data);
      return true;
    }
    if (frame.type === "close") { removeStream(relay, stream, false); return true; }
    return true;
  }

  // ---- The lease check ---------------------------------------------------------------------------------------------------------

  async function verifyLive(relay: RelayState) {
    const verification = deps.authority.verify(checkInput(relay.leaseId, relay.expectedVersion, relay.route));
    let deadline: NodeJS.Timeout | undefined;
    const bounded = isCloud(relay)
      ? Promise.race([verification, new Promise<VerifyResult>(resolve => {
        deadline = setTimeout(() => resolve({ ok: false, reason: "authority_unreachable" }), CLOUD_AUTHORITY_TIMEOUT_MS);
      })])
      : verification;
    const verified = await bounded.finally(() => clearTimeout(deadline));
    if (!verified.ok) close(relay, verified.reason);
    else if (!matches(verified.check, relay.check)) close(relay, "lease_mismatch");
    return relay.open;
  }

  async function tick(relay: RelayState) {
    if (!relay.open) return;
    const t = now();
    if (t >= relay.deadline) return close(relay, "duration_cap");
    if (t >= relay.expiresAt) return close(relay, "lease_expired");
    if (!relay.route.isOpen()) return close(relay, "route_lost");
    if (relay.streams.size === 0 && relay.sockets.size === 0 && t - relay.lastActivity >= limits.relayIdleMs) return close(relay, "idle");
    if (relay.inflight) return;
    relay.inflight = true;
    let taken: RelayUsage | null = null;
    try {
      if (!await verifyLive(relay)) return;
      relay.misses = 0;
      if (now() - relay.lastRenew >= limits.renewEveryMs) {
        taken = { bytes: relay.pendingBytes, requests: relay.pendingRequests };
        relay.pendingBytes = 0; relay.pendingRequests = 0;
        const renewed = await deps.authority.report(principalOf(relay), relay.leaseId, taken);
        taken = null;
        if (!relay.open) return;
        if (!renewed.ok) return close(relay, renewed.reason);
        relay.lastRenew = now();
        relay.expiresAt = Math.min(renewed.expiresAt, relay.deadline);
      }
    } catch {
      if (taken) { relay.pendingBytes += taken.bytes; relay.pendingRequests += taken.requests; }
      relay.misses += 1;
      // One missed check is a database blip. Two in a row close the listener (fail closed).
      if ((isCloud(relay) || relay.misses >= 2) && relay.open) close(relay, "authority_unreachable");
    } finally {
      relay.inflight = false;
    }
  }

  // ---- Public API ---------------------------------------------------------------------------------------------------------------

  async function open(input: { leaseId: string; expectedVersion: number; route: TrendsRelayRoute }): Promise<{ ok: true; relay: RelayHandle; reused: boolean } | { ok: false; reason: OpenRefusal }> {
    const { leaseId, expectedVersion, route } = input;
    if (typeof leaseId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(leaseId) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1) return { ok: false, reason: "invalid_request" };
    if (closed.has(leaseId)) return { ok: false, reason: "lease_closed" };
    const existing = relays.get(leaseId);
    if (existing) {
      if (existing.route !== route) return { ok: false, reason: "route_changed" };
      if (existing.expectedVersion !== expectedVersion) return { ok: false, reason: "lease_mismatch" };
      return { ok: true, relay: existing.handle, reused: true };
    }
    if (!route.isOpen()) return { ok: false, reason: "route_closed" };
    if (route.relayProtocol < minProtocol) return { ok: false, reason: "companion_update_required" };
    if (route.boundLeaseId !== null && route.boundLeaseId !== leaseId) return { ok: false, reason: "lease_mismatch" };
    let verified: VerifyResult;
    try {
      verified = await deps.authority.verify(checkInput(leaseId, expectedVersion, route));
    } catch { return { ok: false, reason: "unavailable" }; }
    if (!verified.ok) return { ok: false, reason: verified.reason };
    const check = verified.check;
    if (check.lease.id !== leaseId || check.lease.grantVersion !== expectedVersion || check.lease.deviceKind !== route.kind ||
      check.lease.deviceId !== route.deviceId || !isRemoteOperation(check.lease.operation) || check.principal.locationId !== route.locationId) {
      return { ok: false, reason: "lease_mismatch" };
    }
    // Another call may have opened it while we waited for the server.
    if (closed.has(leaseId)) return { ok: false, reason: "lease_closed" };
    const raced = relays.get(leaseId);
    if (raced) return raced.route === route && raced.expectedVersion === expectedVersion
      ? { ok: true, relay: raced.handle, reused: true } : { ok: false, reason: "route_changed" };
    const suffixes = effectiveSuffixes(check.grant.destinations, check.platform);
    if (suffixes.length === 0) return { ok: false, reason: "destination_not_allowed" };
    if (check.lease.operation === "cloud_browser" && (!check.cloudTargetHost || relayHostIssue(check.cloudTargetHost, 443, suffixes))) {
      return { ok: false, reason: "destination_not_allowed" };
    }
    const t = now();
    const secondsLeft = Math.max(0, check.lease.limits.seconds - check.lease.usage.seconds);
    const bytesLeft = Math.max(0, check.lease.limits.bytes - check.lease.usage.bytes);
    const requestsLeft = Math.max(0, check.lease.limits.requests - check.lease.usage.requests);
    if (secondsLeft === 0 || bytesLeft === 0 || requestsLeft === 0) return { ok: false, reason: "limit_reached" };
    const expiresAt = Math.min(Date.parse(check.lease.expiresAt), Date.parse(check.grant.expiresAt));
    const deadline = t + secondsLeft * 1000;
    if (!Number.isFinite(expiresAt) || expiresAt <= t) return { ok: false, reason: "lease_expired" };

    let finish!: (value: { reason: string }) => void;
    const closedPromise = new Promise<{ reason: string }>(resolve => { finish = resolve; });
    const server = createServer();
    const relay: RelayState = {
      leaseId, expectedVersion, route, check, suffixes, platform: check.platform, server, port: 0, sockets: new Set(), streams: new Map(),
      bytesCap: bytesLeft, requestsCap: requestsLeft, bytes: 0, requests: 0, pendingBytes: 0, pendingRequests: 0,
      deadline, expiresAt: Math.min(expiresAt, deadline), lastActivity: t, lastRenew: t, ticker: null, inflight: false, misses: 0, open: true,
      listeners: new Set(), finish, handle: undefined as unknown as RelayHandle,
    };
    server.on("connection", socket => onClient(relay, socket));
    server.on("error", () => undefined);
    try {
      await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve()); });
    } catch { return { ok: false, reason: "listen_failed" }; }
    // A close or a competing open can arrive while the socket binds.
    const concurrent = relays.get(leaseId);
    if (closed.has(leaseId) || !route.isOpen() || concurrent) {
      relay.open = false;
      server.close();
      for (const socket of relay.sockets) socket.destroy();
      if (closed.has(leaseId)) return { ok: false, reason: "lease_closed" };
      return concurrent?.route === route && concurrent.expectedVersion === expectedVersion
        ? { ok: true, relay: concurrent.handle, reused: true } : { ok: false, reason: "route_changed" };
    }
    const address = server.address();
    if (!address || typeof address === "string" || address.address !== "127.0.0.1") { server.close(); return { ok: false, reason: "listen_failed" }; }
    relay.port = address.port;
    relay.handle = {
      leaseId, proxyHost: "127.0.0.1", proxyPort: address.port, platform: check.platform, closesAt: relay.expiresAt, closed: closedPromise,
      onClose: listener => { if (relay.open) relay.listeners.add(listener); else queueMicrotask(() => listener(closed.get(leaseId)?.reason ?? "closed")); },
    };
    relays.set(leaseId, relay);
    relay.ticker = setInterval(() => void tick(relay), isCloud(relay) ? Math.min(1_000, limits.verifyEveryMs) : limits.verifyEveryMs);
    relay.ticker.unref?.();
    if (isCloud(relay)) {
      try { await verifyLive(relay); }
      catch { close(relay, "authority_unreachable"); }
      if (!relay.open) return { ok: false, reason: "lease_closed" };
    }
    log("relay_opened", { platform: check.platform });
    return { ok: true, relay: relay.handle, reused: false };
  }

  /** Closes the listener and every stream now. A closed lease never reopens. */
  function closeLease(leaseId: string, reason = "requested"): boolean {
    const relay = relays.get(leaseId);
    if (!relay) {
      if (!closed.has(leaseId)) closed.set(leaseId, { reason, at: now() });
      trimClosed();
      return false;
    }
    close(relay, reason);
    return true;
  }

  /** Recheck after a committed stop or grant change. The database decides which listeners to close. */
  async function recheck({ app, locationId }: Pick<Principal, "app" | "locationId">) {
    await Promise.all([...relays.values()].filter(relay => {
      const owner = principalOf(relay);
      return owner.app === app && owner.locationId === locationId;
    }).map(relay => verifyLive(relay).catch(() => close(relay, "authority_unreachable"))));
  }

  /** The route died, was replaced or lost its capability. Closes its listeners now and stops the device's leases on the server. */
  async function routeLost(route: TrendsRelayRoute, reason = "route_lost"): Promise<number> {
    const affected = [...relays.values()].filter(relay => relay.route === route);
    if (affected.length === 0) return 0;
    const app = affected[0].check.principal.app;
    for (const relay of affected) close(relay, reason);
    // A Mac socket carries one lease. Its loss is not evidence that the whole paired Mac disconnected.
    if (route.boundLeaseId === null) {
      await deps.authority.routeLost({ app, locationId: route.locationId, deviceKind: route.kind, deviceId: route.deviceId }).catch(() => undefined);
    }
    return affected.length;
  }

  function closeAll(reason = "manager_closed") { for (const relay of [...relays.values()]) close(relay, reason); }

  function status(leaseId: string): RelayStatus {
    const relay = relays.get(leaseId);
    if (relay) return { state: "open", proxyPort: relay.port, streams: relay.streams.size, bytes: relay.bytes, requests: relay.requests, closesAt: relay.expiresAt };
    const done = closed.get(leaseId);
    return done ? { state: "closed", reason: done.reason, closedAt: done.at } : { state: "unknown" };
  }

  return {
    open, handleFrame, closeLease, routeLost, closeAll, status, recheck,
    /** Whether any listener uses this route. */
    carries: (route: TrendsRelayRoute) => [...relays.values()].some(relay => relay.route === route),
    get activeCount() { return relays.size; },
    /** Counts of refused connections by kind. For tests and diagnostics. */
    refusals: () => Object.fromEntries(refusals),
  };
}
export type TrendsRelayManager = ReturnType<typeof createTrendsRelayManager>;
