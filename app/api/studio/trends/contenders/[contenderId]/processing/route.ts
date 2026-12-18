import { auth } from "@clerk/nextjs/server";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { studioDb } from "@/lib/studio/studio-db";
import { getTrendsInboxAccess } from "@/lib/studio/trends/inbox";
import { trendsProcessingLocations } from "@/lib/studio/trends/processing-policy";
import { createTrendsProcessingHandlers } from "@/lib/studio/trends/processing-route-handlers";

const handlers = createTrendsProcessingHandlers({
  db: studioDb, getAccess: getTrendsInboxAccess,
  isImpersonating: async () => Boolean((await auth()).actor),
  enabled: locationId => trendsProcessingLocations().has(locationId),
});
export const dynamic = "force-dynamic";

export const GET = withStudioRoute<{ contenderId: string }, Request>(async (request, { params }) => {
  const { locationId, contenderId } = await studioRouteParams(params, request);
  return handlers.get(locationId, contenderId);
});

export const POST = withStudioRoute<{ contenderId: string }, Request>(async (request, { params }) => {
  const { locationId, contenderId } = await studioRouteParams(params, request);
  return handlers.post(request, locationId, contenderId);
});
