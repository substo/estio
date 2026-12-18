import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { createRankingPatternSplitHandler } from "@/lib/studio/trends/ranking/patterns-route";
import { rankingPatterns } from "@/lib/studio/trends/ranking/patterns-runtime";

export const dynamic = "force-dynamic";
const handle = createRankingPatternSplitHandler(rankingPatterns);

export const POST = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return handle(request, locationId);
});
