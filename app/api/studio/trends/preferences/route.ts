import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { rankingCommands } from "@/lib/studio/trends/ranking/commands-runtime";
import { createRankingCommandHandlers } from "@/lib/studio/trends/ranking/routes";

const handlers = createRankingCommandHandlers(rankingCommands);
export const dynamic = "force-dynamic";

export const GET = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return handlers.preferences(locationId);
});

export const POST = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return handlers.savePreferences(request, locationId);
});
