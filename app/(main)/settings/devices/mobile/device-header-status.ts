import type { SmsRelayDevice } from "./actions";

type Phone = Pick<SmsRelayDevice, "paired" | "status" | "platform" | "lastSeenAt" | "capabilities">;

// The Android gateway polls every 15 seconds. The iPhone pilot has a shorter heartbeat window.
export function phoneOnline(device: Phone, now = Date.now()) {
  const maxAge = device.platform === "ios" ? (device.capabilities.includes("ios_carrier_sms") ? 30_000 : 120_000) : 60_000;
  const elapsed = device.lastSeenAt ? now - Date.parse(device.lastSeenAt) : Infinity;
  return device.paired && device.status.toLowerCase() === "online" && elapsed >= 0 && elapsed <= maxAge;
}

export function getDeviceHeaderStatus(devices: readonly Phone[], loading: boolean) {
  if (loading) return "Checking phones…";
  const paired = devices.filter(device => device.paired);
  if (!paired.length) return "No phones paired yet.";
  return `${paired.filter(device => phoneOnline(device)).length} of ${paired.length} online`;
}

export function formatLastSeen(iso: string | null): string {
    if (!iso) return "Never";
    const diff = Date.now() - new Date(iso).getTime();
    const mins = Math.floor(diff / 60_000);
    if (mins < 1) return "Just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return `${Math.floor(hrs / 24)}d ago`;
}
