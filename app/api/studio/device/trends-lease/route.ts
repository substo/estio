import { deviceAuthority, deviceStore } from "@/lib/studio/trends/devices/devices";
import { createDeviceLeaseRouteHandlers } from "@/lib/studio/trends/devices/route-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handlers = createDeviceLeaseRouteHandlers({ store: deviceStore, authority: deviceAuthority });

/** The paired Mac renews or stops its own Trends lease. Device token only: no session, no cookies. */
export async function POST(request: Request) {
  return handlers.lease(request);
}
