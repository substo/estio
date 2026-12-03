import { getStudioAccess } from "@/lib/studio/access";
import { getApprovedKnowledgeContext, validKnowledgeContextLookup } from "@/lib/studio/knowledge-approved-context";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { studioDb } from "@/lib/studio/studio-db";


export const dynamic = "force-dynamic";
export const GET = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  const headers = { "Cache-Control": "private, no-store" };
  if (!await getStudioAccess(locationId)) return Response.json({ error: "Studio access required." }, { status: 403, headers });
  const url = new URL(request.url);
  const route = url.searchParams.get("topic") ?? url.searchParams.get("route");
  if (!route || !validKnowledgeContextLookup(route)) return Response.json({ error: "Provide a Knowledge topic or product route." }, { status: 400, headers });
  const page = await getApprovedKnowledgeContext(studioDb, locationId, route, url.searchParams.get("subject") ?? undefined);
  if (!page) return Response.json({ error: "Approved Knowledge is unavailable." }, { status: 404, headers });
  return new Response(page, { headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
});
