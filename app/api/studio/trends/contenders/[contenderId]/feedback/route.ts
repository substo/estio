import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { rankingCommands } from "@/lib/studio/trends/ranking/commands-runtime";
import { createRankingCommandHandlers } from "@/lib/studio/trends/ranking/routes";

const handlers = createRankingCommandHandlers(rankingCommands);
export const dynamic = "force-dynamic";

export const GET = withStudioRoute<{ contenderId: string }, Request>(async (request, { params }) => {
  const { locationId, contenderId } = await studioRouteParams(params, request);
  return handlers.feedback(locationId, contenderId);
});

export const POST = withStudioRoute<{ contenderId: string }, Request>(async (request, { params }) => {
  const { locationId, contenderId } = await studioRouteParams(params, request);
  return handlers.recordFeedback(request, locationId, contenderId);
});
