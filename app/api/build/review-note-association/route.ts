import { associationPath } from "@/lib/auth/host-routing-policy";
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
    if (request.method !== "POST" || request.url !== "https://estio.co" + associationPath) throw new BuildForbidden();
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
