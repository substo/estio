import { DEVICE_ONLINE_SECONDS, deviceOnline } from "../devices-policy";

export interface MacStatus {
  state: "connected" | "offline" | "unpaired";
  checkedAt: number;
  expiresAt: number;
}

export type InitialMacStatus = MacStatus | "unavailable" | null;

const refreshMs = 60_000;

/** The heartbeat reports connection. Devices checks whether this Mac can run each task. */
export function describeMac(paired: boolean, lastHeartbeat: string | null, now = Date.now()): MacStatus {
  const connected = paired && deviceOnline(lastHeartbeat, {}, now);
  const heartbeatExpiry = connected ? Date.parse(lastHeartbeat!) + DEVICE_ONLINE_SECONDS * 1000 : Infinity;
  return {
    state: connected ? "connected" : paired ? "offline" : "unpaired",
    checkedAt: now,
    expiresAt: Math.min(now + refreshMs, heartbeatExpiry),
  };
}
