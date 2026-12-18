import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { connectionsHandlers } from "@/lib/studio/trends/connections";

export const dynamic = "force-dynamic";

export const POST = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return connectionsHandlers.share(request, locationId);
});
