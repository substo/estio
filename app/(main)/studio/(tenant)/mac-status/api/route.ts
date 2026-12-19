import { StudioTenantContextError, studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { getMacConnectionStatus } from "@/lib/studio/workspace/mac-status-server";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export const GET = withStudioRoute(async (request, { params }) => {
  try {
    if (!request.headers.get("X-Studio-Tenant")) throw new StudioTenantContextError(409, "Reload to check the current location.");
    const { locationId } = await studioRouteParams(params, request);
    const sessionId = request.headers.get("X-Studio-Session");
    const status = sessionId ? await getMacConnectionStatus(locationId, sessionId) : null;
    if (!status) return Response.json({ error: "Mac status access denied." }, { status: 403, headers });
    return Response.json(status, { headers });
  } catch (error) {
    if (error instanceof StudioTenantContextError) throw error;
    return Response.json({ error: "Mac status unavailable. Try again." }, { status: 503, headers });
  }
});
