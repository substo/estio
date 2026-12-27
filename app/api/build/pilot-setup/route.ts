import { z } from "zod";
import { atlasRequest } from "@/lib/build/pilot/atlas-api";
import { libraryLinkRequest } from "@/lib/build/pilot/library-links-api";
import { pageFeatureRequest } from "@/lib/build/pilot/page-feature-api";
import { ruleRequest } from "@/lib/build/pilot/rule-api";
import { readOwnerRequest } from "@/lib/build/owner-request";
import { setupRequest, setupPreview } from "@/lib/build/pilot/setup-api";
import { atlasEnabled, pageFeaturesEnabled, libraryLinksEnabled, pilotSetupEnabled, productRulesEnabled } from "@/lib/build/pilot/setup-gate";
import { runPilotSetup } from "@/lib/build/pilot/setup-store";
import { BuildForbidden, withOwnerLookup } from "@/lib/build/project-access";
import { BuildConflict } from "@/lib/build/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const allowed = z.discriminatedUnion("action",[...setupRequest.options,...pageFeatureRequest.options,...ruleRequest.options,...libraryLinkRequest.options,...atlasRequest.options]);
const headers = { "Cache-Control": "private, no-store" };
const failure = (status: number, error: string) => Response.json({ error }, { status, headers });

export async function POST(request: Request) {
  if (!pilotSetupEnabled()) return failure(404, "Pilot setup unavailable");
  try {
    return await withOwnerLookup(request, "POST", async (actor, check) => {
      let input;
      try { input = await readOwnerRequest(request, allowed); }
      catch { return failure(400, "Invalid pilot setup request"); }
      if (input.action === "review-atlas" || input.action === "import-atlas") {
        if (!atlasEnabled()) return failure(404, "Atlas review unavailable");
        const { reviewAtlas } = await import("@/lib/build/pilot/atlas-store");
        return Response.json(await reviewAtlas(input, actor, check), { headers });
      }
      if (input.action === "review-library-links" || input.action === "confirm-library-link" || input.action === "remove-library-link") {
        if (!libraryLinksEnabled()) return failure(404, "Library links unavailable");
        const { runLibraryLinks } = await import("@/lib/build/pilot/library-links");
        return Response.json(await runLibraryLinks(input, actor, check), { headers });
      }
      if (input.action === "review-page-feature" || input.action === "confirm-page-feature") {
        if (!pageFeaturesEnabled()) return failure(404, "Page feature review unavailable");
        const { runPageFeature } = await import("@/lib/build/pilot/page-feature-store");
        return Response.json(await runPageFeature(input,actor,check), { headers });
      }
      if ("draft" in input) {
        if (!productRulesEnabled()) return failure(404, "Product rules unavailable");
        const { runProductRule } = await import("@/lib/build/product-memory-store");
        return Response.json(await runProductRule(input, actor, check), { headers });
      }
      return Response.json(setupPreview.parse(await runPilotSetup(input, actor, check)), { headers });
    });
  } catch (error) {
    if (error instanceof BuildForbidden) return failure(403, "Forbidden");
    if (error instanceof BuildConflict) return failure(409, "Pilot setup changed or conflicts with existing records");
    return failure(503, "Pilot setup unavailable");
  }
}
