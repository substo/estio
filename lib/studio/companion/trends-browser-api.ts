/**
 * Studio Trends phase 5 (subtask 2): the companion's calls to the two Trends device routes. The device token is the only credential.
 * The body of a share holds one URL and a request key. No Location, app or account is ever sent: the server takes them from the device and
 * the grant. Response bodies are bounded and never logged. A failure carries only a bounded classification.
 */
import { z } from "zod";
import { appOrigin, deviceTokenPattern, type DeviceCredentials } from "./config";
import { TRENDS_PLATFORMS, type TrendsPlatform } from "../trends/contract";

export interface TrendsApiOptions { fetcher?: typeof fetch; timeoutMs?: number }

export type ShareOutcome =
  | { ok: true; contenderId: string; created: boolean; state: string }
  | { ok: false; kind: "denied"; status: number; reason: string; linkReason?: string }
  | { ok: false; kind: "unreachable" };
export type RelayTokenOutcome =
  | { kind: "ok"; token: string; gatewayUrl: string; platform: TrendsPlatform; destinations: string[]; leaseExpiresAt: number }
  | { kind: "denied"; reason: string }
  | { kind: "unreachable" };
export type RenewOutcome =
  | { kind: "ok"; expiresAt: number }
  | { kind: "denied"; reason: string }
  | { kind: "unreachable" };

const shareBody = z.object({ contenderId: z.string().uuid(), created: z.boolean(), state: z.string().max(40) });
const leaseBody = z.object({ lease: z.object({ expiresAt: z.string().max(40), stoppedAt: z.string().max(40).nullable().optional() }) });
const relayTokenBody = z.object({
  token: z.string().min(20).max(4096), gatewayUrl: z.string().url().max(512), platform: z.enum(TRENDS_PLATFORMS), destinations: z.array(z.string().max(253)).min(1).max(20),
  leaseExpiresAt: z.string().max(40), expiresInSeconds: z.number().int().min(1).max(600),
});
const failureBody = z.object({ reason: z.string().max(60).optional(), detail: z.object({ linkReason: z.string().max(60).optional() }).passthrough().optional() }).passthrough();

const MAX_BYTES = 64 * 1024;
async function readBounded(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = []; let bytes = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_BYTES) { await reader.cancel(); return null; }
      chunks.push(part.value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; }
}

export function createTrendsDeviceApi(credentials: DeviceCredentials, options: TrendsApiOptions = {}) {
  const origin = appOrigin(credentials.origin);
  if (!deviceTokenPattern.test(credentials.token)) throw new Error("invalid_device_token");
  async function post(path: "trends-share" | "trends-lease" | "trends-relay-token", body: unknown): Promise<{ status: number; json: unknown } | null> {
    try {
      const response = await (options.fetcher ?? fetch)(`${origin}/api/studio/device/${path}`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(options.timeoutMs ?? 15_000),
        headers: { authorization: `Bearer ${credentials.token}`, "content-type": "application/json" }, body: JSON.stringify(body),
      });
      return { status: response.status, json: await readBounded(response) };
    } catch { return null; }
  }
  const denial = (status: number, json: unknown) => {
    const parsed = failureBody.safeParse(json);
    return { status, reason: parsed.success && parsed.data.reason ? parsed.data.reason : `http_${status}`, linkReason: parsed.success ? parsed.data.detail?.linkReason : undefined };
  };
  return {
    /** Sends exactly one URL. Idempotent for one `requestKey`. */
    async share(input: { url: string; requestKey: string }): Promise<ShareOutcome> {
      const reply = await post("trends-share", { url: input.url, requestKey: input.requestKey });
      if (!reply) return { ok: false, kind: "unreachable" };
      if (reply.status >= 200 && reply.status < 300) {
        const parsed = shareBody.safeParse(reply.json);
        return parsed.success ? { ok: true, ...parsed.data } : { ok: false, kind: "denied", status: reply.status, reason: "invalid_response" };
      }
      if (reply.status >= 500 || reply.status === 429) return { ok: false, kind: "unreachable" };
      return { ok: false, kind: "denied", ...denial(reply.status, reply.json) };
    },
    /** Heartbeat and usage for one lease. A server denial is final: the lease is stopped there. */
    async renew(leaseId: string, usage: { bytes: number; requests: number }): Promise<RenewOutcome> {
      const reply = await post("trends-lease", { action: "renew", leaseId, bytes: usage.bytes, requests: usage.requests });
      if (!reply || reply.status >= 500 || reply.status === 429) return { kind: "unreachable" };
      if (reply.status >= 200 && reply.status < 300) {
        const parsed = leaseBody.safeParse(reply.json);
        const expiresAt = parsed.success ? Date.parse(parsed.data.lease.expiresAt) : NaN;
        return parsed.success && !parsed.data.lease.stoppedAt && Number.isFinite(expiresAt) ? { kind: "ok", expiresAt } : { kind: "denied", reason: "invalid_response" };
      }
      return { kind: "denied", reason: denial(reply.status, reply.json).reason };
    },
    /** A 60-second, single-use tunnel token for one active relay lease of this Mac. The server decides; a denial is final for this lease. */
    async relayToken(leaseId: string): Promise<RelayTokenOutcome> {
      const reply = await post("trends-relay-token", { leaseId });
      if (!reply || reply.status >= 500 || reply.status === 429) return { kind: "unreachable" };
      if (reply.status >= 200 && reply.status < 300) {
        const parsed = relayTokenBody.safeParse(reply.json);
        const expires = parsed.success ? Date.parse(parsed.data.leaseExpiresAt) : NaN;
        if (!parsed.success || !Number.isFinite(expires)) return { kind: "denied", reason: "invalid_response" };
        return { kind: "ok", token: parsed.data.token, gatewayUrl: parsed.data.gatewayUrl, platform: parsed.data.platform, destinations: parsed.data.destinations, leaseExpiresAt: expires };
      }
      return { kind: "denied", reason: denial(reply.status, reply.json).reason };
    },
    /** The Mac's own visible stop. Best effort: the server also ends the lease at its expiry. */
    async stop(leaseId: string): Promise<boolean> {
      const reply = await post("trends-lease", { action: "stop", leaseId });
      return reply !== null && reply.status >= 200 && reply.status < 300;
    },
  };
}
export type TrendsDeviceApi = ReturnType<typeof createTrendsDeviceApi>;
