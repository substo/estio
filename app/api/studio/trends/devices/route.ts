import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { trendsDevices } from "@/lib/studio/trends/devices/devices";
import { createDeviceRouteHandlers } from "@/lib/studio/trends/devices/route-handlers";

export const dynamic = "force-dynamic";
const handlers = createDeviceRouteHandlers(trendsDevices);

export const GET = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return handlers.summary(request, locationId);
});

export const POST = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return handlers.command(request, locationId);
});
