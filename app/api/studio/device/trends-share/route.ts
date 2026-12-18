import { deviceAuthority, trendsShare } from "@/lib/studio/trends/devices/devices";
import { createDeviceShareRouteHandlers } from "@/lib/studio/trends/devices/route-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handlers = createDeviceShareRouteHandlers({ service: trendsShare, authority: deviceAuthority });

/** The paired Mac sends one URL it chose to the Trends inbox. Device token only: no session, no cookies. No fetch, no import. */
export async function POST(request: Request) {
  return handlers.share(request);
}
