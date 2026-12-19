import { auth } from "@clerk/nextjs/server";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { getTrendsInboxAccess } from "@/lib/studio/trends/inbox";
import { interactiveTrendsBrowser } from "@/lib/studio/trends/devices/devices";
import { createInteractiveBrowserRoute } from "@/lib/studio/trends/devices/cloud-browser/interactive-route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const handle = createInteractiveBrowserRoute({
  browser: interactiveTrendsBrowser,
  async authenticate(locationId) {
    const identity = await auth();
    if (!identity.userId || !identity.sessionId || identity.actor) return null;
    const context = await getTrendsInboxAccess(locationId);
    if (!context?.member || context.access.userId !== identity.userId) return null;
    return { ...context.access, sessionId: identity.sessionId };
  },
});

export const POST = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return handle(request, locationId);
});
