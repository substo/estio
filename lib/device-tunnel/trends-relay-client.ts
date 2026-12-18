/**
 * Studio Trends phase 5 (subtask 3): how the app (the cloud browser of subtask 4) binds to the relay for ONE active lease.
 *
 *   const relay = createTrendsRelayGatewayClient();
 *   const bound = await relay.open({ leaseId, grantVersion, deviceKind, deviceId, locationId });
 *   if (bound.ok) launch the browser with `--proxy-server=socks5://127.0.0.1:<bound.proxyPort>` and host resolution disabled
 *                 (the gateway resolves nothing: the SOCKS request carries the name, the device resolves it);
 *   ... when the work ends or the lease is stopped: await relay.close(leaseId);
 *   ... poll relay.status(leaseId) (or just watch the browser's connections fail): `{ state: "closed" }` is final for that lease.
 *
 * The gateway opens the listener only when the server confirms the lease is active for `device_relay` on that exact device, fenced
 * by lease id and grant version. The same lease never reopens. The proxy address is always loopback; anything else is refused here.
 * Needs `DEVICE_TUNNEL_INTERNAL_SECRET` (same as the YouTube egress client). `DEVICE_TUNNEL_GATEWAY_URL` defaults to loopback :3220.
 */
export interface RelayBinding {
  proxyHost: "127.0.0.1"; proxyPort: number; leaseId: string; platform: string; closesAt: number; reused: boolean;
}
export type RelayOpenResult = { ok: true } & RelayBinding | { ok: false; reason: string };
export type RelayStatusResult =
  | { state: "open"; proxyPort: number; streams: number; bytes: number; requests: number; closesAt: number }
  | { state: "closed"; reason: string; closedAt: number }
  | { state: "unknown" };

export interface RelayOpenInput { leaseId: string; grantVersion: number; deviceKind: "android_relay" | "mac_companion"; deviceId: string; locationId: string }

export function createTrendsRelayGatewayClient(env: NodeJS.ProcessEnv = process.env, fetcher: typeof fetch = fetch) {
  const secret = env.DEVICE_TUNNEL_INTERNAL_SECRET?.trim();
  const base = (env.DEVICE_TUNNEL_GATEWAY_URL?.trim() || "http://127.0.0.1:3220").replace(/\/+$/, "");
  const headers = { "content-type": "application/json", "x-device-tunnel-secret": secret ?? "" };
  const guard = (signal?: AbortSignal) => AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(10_000)]);
  async function json(response: Response): Promise<Record<string, unknown>> { try { const value = await response.json(); return value && typeof value === "object" ? value as Record<string, unknown> : {}; } catch { return {}; } }
  return {
    configured: Boolean(secret),
    /** Opens (or re-attaches to) the lease's loopback SOCKS listener. A refusal is final for that reason; this never retries. */
    async open(input: RelayOpenInput, signal?: AbortSignal): Promise<RelayOpenResult> {
      if (!secret) return { ok: false, reason: "relay_not_configured" };
      let response: Response;
      try { response = await fetcher(`${base}/trends/relay/open`, { method: "POST", headers, body: JSON.stringify(input), signal: guard(signal) }); }
      catch { return { ok: false, reason: "gateway_unreachable" }; }
      const body = await json(response);
      const port = Number(body.proxyPort);
      if (!response.ok || body.available !== true) return { ok: false, reason: typeof body.reason === "string" && body.reason.length <= 60 ? body.reason : `http_${response.status}` };
      // Only the server's own loopback is ever acceptable as the proxy address.
      if (body.proxyHost !== "127.0.0.1" || !Number.isInteger(port) || port < 1 || port > 65535) return { ok: false, reason: "invalid_gateway_answer" };
      const closesAt = Date.parse(String(body.closesAt));
      return { ok: true, proxyHost: "127.0.0.1", proxyPort: port, leaseId: input.leaseId, platform: String(body.platform ?? ""), closesAt: Number.isFinite(closesAt) ? closesAt : 0, reused: body.reused === true };
    },
    /** Closes the listener and every stream now. Safe to call twice. True when a listener was open. */
    async close(leaseId: string, signal?: AbortSignal): Promise<boolean> {
      if (!secret) return false;
      try {
        const response = await fetcher(`${base}/trends/relay/close`, { method: "POST", headers, body: JSON.stringify({ leaseId }), signal: guard(signal) });
        return response.ok && (await json(response)).closed === true;
      } catch { return false; }
    },
    async status(leaseId: string, signal?: AbortSignal): Promise<RelayStatusResult> {
      if (!secret || !/^[0-9a-fA-F-]{36}$/.test(leaseId)) return { state: "unknown" };
      try {
        const response = await fetcher(`${base}/trends/relay/${leaseId}`, { headers: { "x-device-tunnel-secret": secret }, signal: guard(signal) });
        const body = await json(response);
        if (!response.ok) return { state: "unknown" };
        if (body.state === "open") return { state: "open", proxyPort: Number(body.proxyPort), streams: Number(body.streams), bytes: Number(body.bytes), requests: Number(body.requests), closesAt: Number(body.closesAt) };
        if (body.state === "closed") return { state: "closed", reason: String(body.reason ?? "closed"), closedAt: Number(body.closedAt) };
        return { state: "unknown" };
      } catch { return { state: "unknown" }; }
    },
  };
}
