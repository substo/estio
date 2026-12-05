import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { getStudioAccess } from "@/lib/studio/access";
import { listSubjectCascades } from "@/lib/studio/knowledge-cascades";

const query = z.object({ locationId: z.string().min(1).max(255), subjectId: z.string().uuid() });

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const scope = query.safeParse({ locationId: searchParams.get("locationId"), subjectId: searchParams.get("subjectId") });
  if (!scope.success) return new Response(null, { status: 404 });
  const { locationId, subjectId } = scope.data;
  const [session, access] = await Promise.all([auth(), getStudioAccess(locationId)]);
  if (!access || session.actor) return new Response(null, { status: 404 });
  return Response.json(await listSubjectCascades(locationId, subjectId), { headers: { "Cache-Control": "private, no-store" } });
}
