import { getStudioAccess } from "@/lib/studio/access";
import { codeContextPack, getPageKnowledge } from "@/lib/studio/knowledge-code-context";
import { studioRouteParams, withStudioRoute } from "@/lib/studio/route-context";
import { studioDb } from "@/lib/studio/studio-db";

import { validCodeLookup } from "@/lib/studio/knowledge-code-policy";

export const dynamic = "force-dynamic";
export const GET = withStudioRoute(async (request, { params }) => {
  const { locationId } = await studioRouteParams(params, request);
  const headers = { "Cache-Control": "private, no-store" };
  if (!await getStudioAccess(locationId)) return Response.json({ error: "Studio access required." }, { status: 403, headers });
  const route = new URL(request.url).searchParams.get("route");
  if (!route || !validCodeLookup(route)) return Response.json({ error: "Provide a page route or feature key." }, { status: 400, headers });
  const page = await getPageKnowledge(studioDb, locationId, route);
  if (!page) return Response.json({ error: "Page knowledge is unavailable." }, { status: 404, headers });
  return new Response(codeContextPack(page), { headers: { ...headers, "Content-Type": "text/plain; charset=utf-8" } });
});
