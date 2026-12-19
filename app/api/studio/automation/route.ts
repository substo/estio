import { readAutomationDashboard } from "@/lib/studio/automation-dashboard-read";
import { StudioTenantContextError, studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export const GET = withStudioRoute(async (request, { params }) => {
  // A poll from a tab opened before a Location switch must not load the new tenant.
  if (!request.headers.get("X-Studio-Tenant")) {
    return Response.json({ error: "Reload Automation for the selected location." }, { status: 409, headers });
  }
  try {
    const { locationId } = await studioRouteParams(params, request);
    const dashboard = await readAutomationDashboard(locationId);
    return dashboard ? Response.json(dashboard, { headers })
      : Response.json({ error: "Automation access denied." }, { status: 403, headers });
  } catch (error) {
    if (error instanceof StudioTenantContextError) throw error;
    return Response.json({ error: "Automation is temporarily unavailable." }, { status: 503, headers });
  }
});
