import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import * as inbox from "@/lib/studio/trends/inbox";
import { createTrendsRouteHandlers } from "@/lib/studio/trends/route-handlers";

const handlers = createTrendsRouteHandlers(inbox);
export const dynamic = "force-dynamic";

export const POST = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return handlers.settings(request, locationId);
});
