import { readOwnerRequest } from "@/lib/build/owner-request";
import { setupRequest, setupPreview } from "@/lib/build/pilot/setup-api";
import { pilotSetupEnabled } from "@/lib/build/pilot/setup-gate";
import { runPilotSetup } from "@/lib/build/pilot/setup-store";
import { BuildForbidden, withOwnerLookup } from "@/lib/build/project-access";
import { BuildConflict } from "@/lib/build/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const failure = (status: number, error: string) => Response.json({ error }, { status, headers });

export async function POST(request: Request) {
  if (!pilotSetupEnabled()) return failure(404, "Pilot setup unavailable");
  try {
    return await withOwnerLookup(request, "POST", async (actor, check) => {
      let input;
      try { input = await readOwnerRequest(request, setupRequest); }
      catch { return failure(400, "Invalid pilot setup request"); }
      return Response.json(setupPreview.parse(await runPilotSetup(input, actor, check)), { headers });
    });
  } catch (error) {
    if (error instanceof BuildForbidden) return failure(403, "Forbidden");
    if (error instanceof BuildConflict) return failure(409, "Pilot setup changed or conflicts with existing records");
    return failure(503, "Pilot setup unavailable");
  }
}
