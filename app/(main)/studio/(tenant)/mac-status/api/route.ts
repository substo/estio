import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { getMacVideoStatus } from "@/lib/studio/video-assembly";
import { describeMac } from "@/lib/studio/workspace/mac-status";

export const dynamic = "force-dynamic";
export const GET = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  // getMacVideoStatus checks Studio access and scopes the report to this user.
  const status = describeMac(await getMacVideoStatus(locationId));
  return Response.json(status, { headers: { "Cache-Control": "private, no-store" } });
});
