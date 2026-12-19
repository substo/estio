/**
 * Studio Trends phase 5 (subtask 3): an unlinked Android relay phone loses its Trends access in the same moment.
 *
 * The CRM unlink (`unlinkSmsRelayDevice`) revokes the phone and its WhatsApp tunnel binding. It cannot reach the Studio database, so
 * this runs after it: it revokes the phone's Trends grants and stops its active leases through `deviceStore.disconnectDevice`, for
 * both apps. The relay listener sees the stop at its next fence (3 s) and closes. It is best effort: the unlink has already
 * succeeded, a failure here is logged by code only, and the phone's grants still end when the gateway closes its route or when the
 * lease expires. It never touches WhatsApp or SMS state.
 */
import type { TrendsApp } from "../contract";
import type { DeviceStore } from "./store";

const APPS: readonly TrendsApp[] = ["estio", "substo"];

export async function disconnectAndroidTrendsAccess(
  store: Pick<DeviceStore, "disconnectDevice">,
  input: { locationId: string; deviceId: string },
  log: (event: string, detail?: Record<string, string | number>) => void = () => undefined,
): Promise<{ revokedGrants: number; stoppedLeases: number }> {
  const total = { revokedGrants: 0, stoppedLeases: 0 };
  for (const app of APPS) {
    try {
      const result = await store.disconnectDevice({ app, locationId: input.locationId, deviceKind: "android_relay", deviceId: input.deviceId, reason: "device_revoked", revokeGrants: true });
      if (result.ok) {
        total.revokedGrants += Number(result.data.revokedGrants) || 0;
        total.stoppedLeases += Number(result.data.stoppedLeases) || 0;
      } else log("android_trends_disconnect_refused", { app });
    } catch { log("android_trends_disconnect_failed", { app }); }
  }
  return total;
}

/** For the two unlink call sites: loads the Studio store lazily so a missing Studio database never breaks an unlink. */
export async function disconnectAndroidTrendsAccessBestEffort(input: { locationId: string; deviceId: string }): Promise<void> {
  try {
    const { deviceStore } = await import("./devices");
    await disconnectAndroidTrendsAccess(deviceStore, input, event => console.warn("[Trends] " + event));
  } catch { console.warn("[Trends] android_trends_disconnect_unavailable"); }
}
