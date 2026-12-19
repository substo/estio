import { ownerRequestActor, readOwnerRequest } from "@/lib/build/owner-request";
import { ownerIdentityOperation, ownerIdentityReceipt, pageFeatureReview } from "@/lib/build/product-identity-api";
import { confirmProductIdentity, readPageFeatures } from "@/lib/build/product-identity-store";
import { BuildForbidden } from "@/lib/build/project-access";
import { BuildConflict } from "@/lib/build/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "private, no-store" };
function failure(status: number, error: string) {
  return Response.json({ error }, { status, headers });
}

export async function POST(request: Request) {
  try {
    const actor = await ownerRequestActor(request);
    if (process.env.DEARBUILD_OWNER_IDENTITY_ENABLED !== "1") return failure(404, "Product identity disabled");

    let input;
    try { input = await readOwnerRequest(request, ownerIdentityOperation); }
    catch { return failure(400, "Invalid product identity request"); }
    if (input.action === "review-page-features") {
      return Response.json(pageFeatureReview.parse(await readPageFeatures(request, input, actor)), { headers });
    }
    const result = await confirmProductIdentity(request, input, actor);
    return Response.json(ownerIdentityReceipt.parse(result), { headers });
  } catch (error) {
    if (error instanceof BuildForbidden) return failure(403, "Forbidden");
    if (error instanceof BuildConflict) return failure(409, "Product identity conflict");
    return failure(503, "Product identity unavailable");
  }
}
