import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { createMonitorRouteHandlers } from "@/lib/studio/trends/monitor-route-handlers";
import { monitors } from "@/lib/studio/trends/monitors";

export const dynamic = "force-dynamic";
const handlers = createMonitorRouteHandlers(monitors);

export const GET = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return handlers.list(request, locationId);
});

export const POST = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return handlers.command(request, locationId);
});
