/**
 * Studio Trends phase 5 (subtask 3): the restricted relay's rules. Pure: no database, no network, no environment.
 *
 * Shared by the gateway's Trends listener, the Mac relay client and the tests, so the three cannot drift. The Android app embeds the same
 * lists and rules in Kotlin (TrendsRelayPolicy.kt); a test compares the two files.
 *
 * The relay is not a proxy. A stream may open only when ALL of these hold:
 *   - the host is a domain name (never an IP literal, never `localhost`, never a single label, never a reserved or metadata name),
 *   - the port is 443,
 *   - the host sits inside a suffix that BOTH the lease's grant names AND the platform's final list (PLATFORM_DESTINATIONS) holds.
 * The device repeats the host rule, and refuses every address that is not public after it resolves the name.
 */
import { PLATFORM_DESTINATIONS, destinationIssue } from "./policy";
import type { TrendsPlatform } from "../contract";

/** The protocol of the Trends relay on the device tunnel. A device reports it; the server accepts only this version or newer. */
export const TRENDS_RELAY_PROTOCOL_VERSION = 1;
export const MIN_TRENDS_RELAY_PROTOCOL = 1;
/**
 * The Android app version that carries the relay (BuildConfig.VERSION_NAME, sent as `app_version` in every heartbeat). The server refuses
 * a device_relay lease for an older app. Older apps keep working for WhatsApp and SMS.
 */
export const MIN_ANDROID_TRENDS_RELAY_VERSION = "1.1";
export const TRENDS_RELAY_LISTENER_TAG = "trends";

export const RELAY_LIMITS = {
  /** Open streams per lease. */
  maxStreams: 16,
  /** A SOCKS client has this long to finish the handshake. */
  handshakeMs: 10_000,
  /** The device has this long to answer an open. */
  openMs: 20_000,
  /** A stream with no traffic for this long closes. */
  streamIdleMs: 60_000,
  /** A listener with no stream and no traffic for this long closes. */
  relayIdleMs: 300_000,
  /** How often the gateway re-checks the lease (read only). A stop closes the listener within one such tick. */
  verifyEveryMs: 3_000,
  /** How often the gateway reports usage through renewLease. */
  renewEveryMs: 30_000,
  /** One device-tunnel frame. */
  chunkBytes: 48 * 1024,
  /** One stream on the device may move at most this much, whatever the lease says. */
  hardStreamBytes: 128 * 1024 * 1024,
} as const;

const within = (host: string, suffix: string) => host === suffix || host.endsWith(`.${suffix}`);

/** The suffixes a relay may reach for one lease: a host must sit in the grant's destinations and in the platform's final list. */
export function effectiveSuffixes(grantDestinations: readonly string[], platform: TrendsPlatform): string[] {
  const out = new Set<string>();
  for (const p of PLATFORM_DESTINATIONS[platform] ?? []) {
    for (const d of grantDestinations) {
      if (within(p, d)) out.add(p);
      else if (within(d, p)) out.add(d);
    }
  }
  return [...out].filter(suffix => destinationIssue(suffix) === null);
}

const BLOCKED_NAME = /(^|\.)(localhost|local|internal|lan|home|corp|test|invalid|example|onion|arpa|intranet|private)$/;
const METADATA = new Set(["metadata", "metadata.google.internal", "metadata.goog", "instance-data", "instance-data.ec2.internal"]);
const HOST = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;

export type HostIssue = "malformed" | "ip_literal" | "reserved" | "port" | "not_allowed";
/** Null when a stream to `host:port` may open. `suffixes` come from `effectiveSuffixes`. A trailing dot, upper case and a port other than 443 are refused. */
export function relayHostIssue(host: unknown, port: unknown, suffixes: readonly string[]): HostIssue | null {
  if (typeof host !== "string" || host.length === 0 || host.length > 253) return "malformed";
  if (port !== 443) return "port";
  if (/[:[\]%/@\\\s]/.test(host) || /^[0-9.]+$/.test(host) || /^0x/i.test(host)) return "ip_literal";
  if (host !== host.toLowerCase() || host.endsWith(".") || !HOST.test(host)) return /^[0-9a-f:.]+$/i.test(host) ? "ip_literal" : "malformed";
  if (METADATA.has(host) || BLOCKED_NAME.test(host)) return "reserved";
  return suffixes.some(suffix => within(host, suffix)) ? null : "not_allowed";
}

// ---- Addresses --------------------------------------------------------------------------------------------------------------------

/** Eight 16-bit words of an IPv6 address (dotted tails and `::` expanded), or null. */
export function ipv6Words(address: string): number[] | null {
  let text = address.toLowerCase().split("%")[0];
  const dotted = text.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (dotted) {
    const parts = dotted[2].split(".").map(Number);
    if (parts.some(n => n > 255)) return null;
    text = `${dotted[1]}${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  if (!/^[0-9a-f:]+$/.test(text)) return null;
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const fill = 8 - head.length - tail.length;
  if (fill < (halves.length === 2 ? 1 : 0)) return null;
  const words = [...head, ...Array(halves.length === 2 ? fill : 0).fill("0"), ...tail];
  if (words.length !== 8 || words.some(w => !/^[0-9a-f]{1,4}$/.test(w))) return null;
  return words.map(w => parseInt(w, 16));
}

function ipv4Denied(a: number, b: number, c: number): boolean {
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && c === 0) || (a === 192 && b === 0 && c === 2) || (a === 192 && b === 88 && c === 99) || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113) || a >= 224;
}

export type AddressIssue = "malformed" | "private" | "loopback" | "link_local" | "carrier_nat" | "unique_local" | "metadata" | "nat64" | "mapped_private" | "reserved";

/**
 * Why a resolved address may not be dialed, or null for a public address. Stricter than lib/security/public-network.ts: it also covers IPv4
 * written inside IPv6 (mapped, compatible, 6to4, NAT64 well-known prefix), carrier-grade NAT, unique-local, link-local, site-local and the
 * cloud metadata address. Every address of a name must pass; one bad answer refuses the stream (no picking the good one: that is rebinding).
 */
export function relayAddressIssue(address: string): AddressIssue | null {
  const v4 = address.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number);
    if ([a, b, c, d].some(n => n > 255)) return "malformed";
    if (a === 169 && b === 254 && c === 169 && d === 254) return "metadata";
    if (a === 127) return "loopback";
    if (a === 169 && b === 254) return "link_local";
    if (a === 100 && b >= 64 && b <= 127) return "carrier_nat";
    return ipv4Denied(a, b, c) ? "private" : null;
  }
  const w = ipv6Words(address);
  if (!w) return "malformed";
  const embedded = (hi: number, lo: number) => relayAddressIssue(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  if (w.every(x => x === 0)) return "reserved";
  if (w.slice(0, 7).every(x => x === 0) && w[7] === 1) return "loopback";
  if (w.slice(0, 5).every(x => x === 0) && w[5] === 0xffff) return embedded(w[6], w[7]) ? "mapped_private" : null;
  if (w.slice(0, 6).every(x => x === 0)) return "reserved"; // ::/96, IPv4-compatible
  // NAT64 well-known prefix 64:ff9b::/96: a public IPv4 behind it is fine (IPv6-only mobile networks), a private one is not. Other 64:ff9b:: use is refused.
  if (w[0] === 0x64 && w[1] === 0xff9b) return w.slice(2, 6).every(x => x === 0) && !embedded(w[6], w[7]) ? null : "nat64";
  if (w[0] === 0x2002) return embedded(w[1], w[2]) ? "mapped_private" : null; // 6to4
  if ((w[0] & 0xfe00) === 0xfc00) return "unique_local";
  if ((w[0] & 0xffc0) === 0xfe80) return "link_local";
  if ((w[0] & 0xffc0) === 0xfec0) return "reserved"; // site-local
  if ((w[0] & 0xff00) === 0xff00) return "reserved"; // multicast
  if (w[0] === 0x2001 && (w[1] === 0 || w[1] === 0xdb8)) return "reserved"; // Teredo, documentation
  if (w[0] === 0x100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return "reserved"; // discard
  return null;
}
/** True when every answer is public. An empty answer is not public. */
export const allPublic = (addresses: readonly string[]): boolean => addresses.length > 0 && addresses.every(a => relayAddressIssue(a) === null);

// ---- Device capability -------------------------------------------------------------------------------------------------------------

/** True when dotted version `have` (such as "1.1" or "1.2.3") is at least `need`. A missing or unreadable version is not. Mirrors the SQL. */
export function versionAtLeast(have: unknown, need: string): boolean {
  if (typeof have !== "string") return false;
  const prefix = have.trim().match(/^\d{1,9}(?:\.\d{1,9}){0,3}/);
  if (!prefix) return false;
  const a = prefix[0].split(".").map(Number);
  const b = need.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0; const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return true;
}

/** What a Mac reports in its heartbeat and a relay hello carries. */
export interface TrendsRelayCapability { protocolVersion: number }
export function readTrendsRelayCapability(value: unknown): TrendsRelayCapability | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = (value as Record<string, unknown>).protocolVersion;
  return Number.isSafeInteger(v) && (v as number) >= 1 && (v as number) <= 1000 ? { protocolVersion: v as number } : null;
}
/** Whether a stored report may carry relay streams. The same rule as SQL studio_trends_device_relay_denial for a Mac. */
export function macRelayAllows(report: unknown, minimum: number = MIN_TRENDS_RELAY_PROTOCOL): boolean {
  const cap = readTrendsRelayCapability(report && typeof report === "object" ? (report as Record<string, unknown>).trendsRelay : null);
  return cap !== null && cap.protocolVersion >= minimum;
}
