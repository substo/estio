import "server-only";
import { associationRequestBound } from "../auth/association-ingress";
import { guidancePath, sharePath } from "../auth/host-routing-policy";
import db from "../db";
import { BuildForbidden } from "./project-access";
import { readLocalReleaseEvidence } from "./release-evidence";
import { libraryGuidance, type GuidanceDependencies } from "./review-guidance";
import { guidanceErrors, reviewSuccess, shareSuccess } from "./review-guidance-api";
import { libraryGuidanceOwnerReview, type OwnerReviewDependencies } from "./review-guidance-owner";
import { pinLibraryOwner } from "./review-note-history";

const headers = { "Cache-Control": "private, no-store" };
function failure(status: keyof typeof guidanceErrors) {
  return Response.json({ error: guidanceErrors[status] }, { status, headers });
}

async function readRelease() {
  const local = await readLocalReleaseEvidence();
  return local.status === "local-match" ? local.current : null;
}

// Bind the operation before reading any bytes. No request parameter, environment
// switch or default connection can provide a missing trusted dependency.
export function guidanceHandler(...args:
  | [typeof sharePath, Omit<GuidanceDependencies, "readRelease">?]
  | [typeof guidancePath, Omit<OwnerReviewDependencies, "readRelease">?]) {
  const [path, deps] = args;
  return async function POST(request: Request) {
    try {
      if (!associationRequestBound(request, path)) throw new BuildForbidden();
      if (!deps) {
        const owner = await pinLibraryOwner(request, db, path);
        await owner.authorize(db, false);
        return failure(404);
      }
      const result = path === sharePath
        ? await libraryGuidance(request, { ...deps, readRelease })
        : await libraryGuidanceOwnerReview(request, { ...deps, readRelease });
      if (result?.status === "invalid") return failure(400);
      if (result?.status === "conflict") return failure(409);
      const schema = path === sharePath ? shareSuccess : reviewSuccess;
      return Response.json(schema.parse(result), { headers });
    } catch (error) {
      return failure(error instanceof BuildForbidden ? 403 : 503);
    }
  };
}
