import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { trendsDevices } from "@/lib/studio/trends/devices/devices";
import { createCloudBrowserRouteHandler } from "@/lib/studio/trends/devices/route-handlers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const visit = createCloudBrowserRouteHandler(trendsDevices);

export const POST = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return visit(request, locationId);
});
