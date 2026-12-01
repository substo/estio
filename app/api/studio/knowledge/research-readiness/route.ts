import { knowledgeWebResearchAvailable } from "@/lib/studio/knowledge-consumer-readiness";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";

export const dynamic = "force-dynamic";
export const GET = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  const workflow = new URL(request.url).searchParams.get("workflow");
  if (workflow !== "video" && workflow !== "text") return Response.json({ ready: false }, { status: 400 });
  return Response.json({ ready: await knowledgeWebResearchAvailable(locationId, workflow) }, {
    headers: { "Cache-Control": "private, no-store" },
  });
});
