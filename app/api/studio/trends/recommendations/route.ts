import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { listTrendsRecommendations } from "@/lib/studio/trends/ranking/recommendations-runtime";
import { createRecommendationListHandler } from "@/lib/studio/trends/ranking/routes";

const list = createRecommendationListHandler(listTrendsRecommendations);
export const dynamic = "force-dynamic";

export const GET = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  return list(request, locationId);
});
