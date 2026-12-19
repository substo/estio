/**
 * Test helpers for the Trends relay (subtask 3): a fake device route, a fake lease authority, a lease check builder and a SOCKS5 client.
 * Used only by tests. Nothing here touches a database, a real device or the network beyond 127.0.0.1.
 */
import { connect, type Socket } from "node:net";
import type { RelayLeaseCheck } from "../studio/trends/devices/store";
import type { RelayAuthority, RelayFrame, RelayUsage, TrendsRelayRoute, VerifyResult } from "./trends-relay";

export const LEASE_ID = "11111111-2222-4333-8444-555555555555";
export const DEVICE_ID = "android-test-0001";

export function leaseCheck(overrides: { platform?: "instagram" | "facebook" | "tiktok" | "youtube"; destinations?: string[]; limits?: { bytes?: number; seconds?: number; requests?: number };
  usage?: { bytes?: number; seconds?: number; requests?: number }; expiresInMs?: number; deviceKind?: "android_relay" | "mac_companion"; deviceId?: string; version?: number } = {}): RelayLeaseCheck {
  const platform = overrides.platform ?? "instagram";
  const expires = new Date(Date.now() + (overrides.expiresInMs ?? 600_000)).toISOString();
  return {
    principal: { app: "estio", locationId: "loc-a", userId: "user-a" },
    lease: {
      id: LEASE_ID, grantId: "99999999-2222-4333-8444-555555555555", operation: "device_relay", platform, deviceKind: overrides.deviceKind ?? "android_relay",
      deviceId: overrides.deviceId ?? DEVICE_ID, sessionId: "session-test-0001", grantVersion: overrides.version ?? 1, ttlSeconds: 600,
      openedAt: new Date().toISOString(), lastRenewedAt: new Date().toISOString(), expiresAt: expires, renewCount: 0, stoppedAt: null, stopReason: null,
      usage: { bytes: overrides.usage?.bytes ?? 0, seconds: overrides.usage?.seconds ?? 0, requests: overrides.usage?.requests ?? 0 },
      limits: { bytes: overrides.limits?.bytes ?? 10_000_000, seconds: overrides.limits?.seconds ?? 1800, requests: overrides.limits?.requests ?? 100 },
    },
    grant: { id: "99999999-2222-4333-8444-555555555555", version: overrides.version ?? 1, platforms: [platform], destinations: overrides.destinations ?? ["instagram.com", "cdninstagram.com"], expiresAt: expires },
    platform, serverNow: new Date().toISOString(),
  };
}

export class FakeRoute implements TrendsRelayRoute {
  open = true;
  sent: RelayFrame[] = [];
  relayProtocol = 1;
  failSend = false;
  buffered = 0;
  /** What answers an `open` frame. Default: the device accepts. */
  autoOpen: ((frame: RelayFrame) => { ok: boolean } | null) | null = () => ({ ok: true });
  /** Set by the test: delivers a frame from the device to the manager, as the gateway does for a WebSocket message. */
  toGateway: ((frame: RelayFrame) => void) | null = null;
  constructor(public kind: "android_relay" | "mac_companion" = "android_relay", public deviceId = DEVICE_ID, public locationId = "loc-a", public boundLeaseId: string | null = null) {}
  isOpen() { return this.open; }
  bufferedAmount() { return this.buffered; }
  send(frame: RelayFrame) {
    if (!this.open || this.failSend) throw new Error("route closed");
    this.sent.push(frame);
    if (frame.type === "open" && this.autoOpen) {
      const answer = this.autoOpen(frame);
      if (answer) setImmediate(() => this.toGateway?.({ type: "open_result", streamId: frame.streamId, ok: answer.ok, ...(answer.ok ? {} : { error: "refused" }) }));
    }
  }
  framesOf(type: string) { return this.sent.filter(frame => frame.type === type); }
}

export class FakeAuthority implements RelayAuthority {
  check = leaseCheck();
  verifyReply: VerifyResult | null = null;
  verifyThrows = false;
  verifyCalls: Array<{ locationId: string; leaseId: string; expectedVersion: number; deviceKind: string; deviceId: string }> = [];
  reportReply: { ok: true; expiresAt: number } | { ok: false; reason: string } | null = null;
  reports: RelayUsage[] = [];
  finished: RelayUsage[] = [];
  lost: Array<{ app: string; locationId: string; deviceKind: string; deviceId: string }> = [];
  async verify(input: { locationId: string; leaseId: string; expectedVersion: number; deviceKind: "mac_companion" | "android_relay"; deviceId: string }): Promise<VerifyResult> {
    this.verifyCalls.push(input);
    if (this.verifyThrows) throw new Error("database down");
    return this.verifyReply ?? { ok: true, check: this.check };
  }
  async report(_principal: unknown, _leaseId: string, usage: RelayUsage) {
    this.reports.push(usage);
    return this.reportReply ?? { ok: true as const, expiresAt: Date.now() + 600_000 };
  }
  async finish(_principal: unknown, _leaseId: string, usage: RelayUsage) { this.finished.push(usage); }
  async routeLost(input: { app: string; locationId: string; deviceKind: string; deviceId: string }) { this.lost.push(input); }
}

export const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
export async function until(predicate: () => boolean, ms = 2000, step = 5) {
  const end = Date.now() + ms;
  while (!predicate()) { if (Date.now() > end) throw new Error("until: timed out"); await wait(step); }
}

export interface SocksOptions { command?: number; addressType?: number; rawRequest?: Buffer; methods?: number[]; skipGreeting?: boolean }
/** A tiny SOCKS5 client. Resolves with the reply code (the second byte) and the live socket. */
export function socks(port: number, host: string, targetPort: number, options: SocksOptions = {}): Promise<{ rep: number; socket: Socket; closed: Promise<void> }> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1");
    const closed = new Promise<void>(done => socket.once("close", () => done()));
    let stage: "greeting" | "reply" | "done" = "greeting";
    let buffer = Buffer.alloc(0);
    socket.on("error", error => { if (stage !== "done") reject(error); });
    socket.on("close", () => { if (stage !== "done") reject(new Error("closed before reply")); });
    socket.on("connect", () => socket.write(Buffer.from([0x05, options.methods?.length ?? 1, ...(options.methods ?? [0x00])])));
    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (stage === "greeting") {
        if (buffer.length < 2) return;
        const method = buffer[1];
        buffer = buffer.subarray(2);
        if (method !== 0x00) { resolve({ rep: 0xff, socket, closed }); return; }
        stage = "reply";
        const name = Buffer.from(host, "latin1");
        const request = options.rawRequest ?? (options.addressType === 0x01
          ? Buffer.from([0x05, options.command ?? 0x01, 0x00, 0x01, 127, 0, 0, 1, targetPort >> 8, targetPort & 255])
          : options.addressType === 0x04
            ? Buffer.concat([Buffer.from([0x05, options.command ?? 0x01, 0x00, 0x04]), Buffer.alloc(15), Buffer.from([1, targetPort >> 8, targetPort & 255])])
            : Buffer.concat([Buffer.from([0x05, options.command ?? 0x01, 0x00, 0x03, name.length]), name, Buffer.from([targetPort >> 8, targetPort & 255])]));
        socket.write(request);
        return;
      }
      if (buffer.length < 10) return;
      const rep = buffer[1];
      const rest = buffer.subarray(10);
      stage = "done";
      socket.removeListener("data", onData);
      resolve({ rep, socket, closed });
      if (rest.length) socket.emit("data", rest);
    };
    socket.on("data", onData);
  });
}
/** Resolves true when the socket closes (or errors) within `ms`. */
export const closesWithin = (socket: Socket, ms: number) => new Promise<boolean>(resolve => {
  if (socket.destroyed) return resolve(true);
  const timer = setTimeout(() => resolve(false), ms);
  socket.once("close", () => { clearTimeout(timer); resolve(true); });
});
/** Whether a connection to 127.0.0.1:port is refused (nothing listens). */
export const refused = (port: number) => new Promise<boolean>(resolve => {
  const socket = connect(port, "127.0.0.1");
  socket.once("connect", () => { socket.destroy(); resolve(false); });
  socket.once("error", () => resolve(true));
});
