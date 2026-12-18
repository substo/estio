import { deviceAuthority, deviceStore } from "@/lib/studio/trends/devices/devices";
import { createDeviceRelayTokenRouteHandlers } from "@/lib/studio/trends/devices/route-handlers";
import { TRENDS_RELAY_PROTOCOL_VERSION } from "@/lib/studio/trends/devices/relay-policy";
import { issueTrendsRelayToken } from "@/lib/device-tunnel/trends-relay-token";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The gateway's public socket URL for Mac relay sockets: DEVICE_TUNNEL_PUBLIC_URL (wss, no credentials) + /v1/trends-device. */
function gatewayUrl(): string | null {
  const raw = String(process.env.DEVICE_TUNNEL_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  try {
    const url = new URL(raw);
    if (url.protocol !== "wss:" || url.username || url.password || url.search || url.hash) return null;
    return `${raw}/v1/trends-device`;
  } catch { return null; }
}

const handlers = createDeviceRelayTokenRouteHandlers({ store: deviceStore, authority: deviceAuthority, issue: issueTrendsRelayToken, gatewayUrl, protocol: TRENDS_RELAY_PROTOCOL_VERSION });

/** The paired Mac asks for a 60-second, single-use tunnel token for one active relay lease of its own. Device token only: no session, no cookies. */
export async function POST(request: Request) {
  return handlers.token(request);
}
