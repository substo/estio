import { requestParams } from "@/lib/build/http";
import { panelRequest } from "@/lib/build/owner-panels-api";
import { readOwnerPanel } from "@/lib/build/owner-panels";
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
        input = panelRequest.parse(Object.fromEntries(params));
      } catch {
        return reply({ error: "Invalid DearBuild panel request" }, 400);
      }
      return reply(await readOwnerPanel(actor, input), 200);
    });
  } catch (error) {
    return error instanceof BuildForbidden
      ? reply({ error: "Forbidden" }, 403)
      : reply({ error: "DearBuild panel unavailable" }, 503);
  }
}
