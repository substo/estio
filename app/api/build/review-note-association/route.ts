import { associationRequestBound } from "@/lib/auth/association-ingress";
import { BuildForbidden } from "@/lib/build/project-access";
import { AssociationDisabled, libraryNoteAssociation } from "@/lib/build/review-note-association";
import { associationDisabled, associationSuccess } from "@/lib/build/review-note-association-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
function failure(status: number, error: string) {
  return Response.json({ error }, { status, headers });
}

export async function POST(request: Request) {
  try {
    if (!associationRequestBound(request)) throw new BuildForbidden();
    if (request.headers.get("x-dearbuild-routing") === "pin-v1") {
      const { reviewPin } = await import("@/lib/build/review-pin");
      const response = await reviewPin(request);
      if (response.status) return failure(response.status, "Pin correction unavailable");
      return Response.json(response.result, {headers});
    }
    if (request.headers.get("x-dearbuild-routing")==="audit-v1") {
      const { routingAudit }=await import("@/lib/build/routing-audit");
      const response=await routingAudit(request);
      if (response.status) return failure(response.status,"Routing feedback unavailable");
      return Response.json(response.result,{headers});
    }
    if (request.headers.has("x-dearbuild-routing")) {
      const { routingEntry } = await import("@/lib/build/routing-entry");
      const route = routingEntry();
      if (!route) return failure(404, "Routing unavailable");
      const response = await route(request);
      if ("invalid" in response) return failure(400, "Invalid routing request");
      return Response.json(response.result, { headers });
    }
    // The service pins the owner before it reads the original stream.
    const result = await libraryNoteAssociation(request);
    if (result?.status === "invalid") return failure(400, "Invalid review note association");
    if (result?.status === "conflict") return failure(409, "Review note association conflict");
    return Response.json(associationSuccess.parse(result), { headers });
  } catch (error) {
    if (error instanceof AssociationDisabled) return failure(404, associationDisabled.shape.error.value);
    if (error instanceof BuildForbidden) return failure(403, "Forbidden");
    // A failure to return a receipt does not establish that the write rolled back.
    return failure(503, "Review note association unavailable");
  }
}
