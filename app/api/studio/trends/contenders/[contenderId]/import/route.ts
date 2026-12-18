import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import * as inbox from "@/lib/studio/trends/inbox";
import { createTrendsRouteHandlers } from "@/lib/studio/trends/route-handlers";

const handlers = createTrendsRouteHandlers(inbox);
export const dynamic = "force-dynamic";

export const POST = withStudioRoute<{ contenderId: string }, Request>(async (request, { params }) => {
  const { locationId, contenderId } = await studioRouteParams(params, request);
  return handlers.importLink(request, locationId, contenderId);
});
