import { deploymentHeader } from "@/lib/build/deployment-queue";
import { libraryReadHeader } from "@/lib/build/library-owner-check-api";
import { requestParams } from "@/lib/build/http";
import { panelRequest, playbookSourcesHeader, researchPanelHeader } from "@/lib/build/owner-panels-api";
import { readOwnerPanel } from "@/lib/build/owner-panels";
import { architectureRequest } from "@/lib/build/architecture-api";
import { ownerArchitecture } from "@/lib/build/architecture";
import { BuildForbidden, withOwnerLookup } from "@/lib/build/project-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const reply = (value: unknown, status: number) => Response.json(value, { status, headers });

export async function GET(request: Request) {
  try {
    return await withOwnerLookup(request, "GET", async actor => {
      let input;
      try {
        const params = [...requestParams(request)];
        if (new Set(params.map(([key]) => key)).size !== params.length) throw new Error("Duplicate query parameter");
        const values = Object.fromEntries(params);
        input = values.view === "architecture" ? architectureRequest.parse(values) : panelRequest.parse(values);
      } catch {
        return reply({ error: "Invalid DearBuild panel request" }, 400);
      }
      if (input.view === "architecture") return reply(await ownerArchitecture(actor, input.app), 200);
      const library = input.view === "home" && request.headers.get(libraryReadHeader) === "v1";
      const sources = input.view === "playbook" && request.headers.get(playbookSourcesHeader) === "v1";
      const findings = input.view === "work" && request.headers.get(researchPanelHeader) === "v1";
      const deployments = input.view === "work" && request.headers.get(deploymentHeader) === "1";
      return reply(await readOwnerPanel(actor, input, library, sources, findings, deployments), 200);
    });
  } catch (error) {
    return error instanceof BuildForbidden
      ? reply({ error: "Forbidden" }, 403)
      : reply({ error: "DearBuild panel unavailable" }, 503);
  }
}
