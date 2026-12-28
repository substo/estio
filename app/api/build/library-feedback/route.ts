import { ownerFeedback } from "@/lib/build/library-feedback";
import { BuildForbidden } from "@/lib/build/project-access";
import { BuildConflict } from "@/lib/build/store";
import { ZodError } from "zod";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  try {
    return Response.json(await ownerFeedback(request), { headers });
  } catch (error) {
    const status = error instanceof BuildForbidden ? 403 : error instanceof BuildConflict ? 409 :
      error instanceof ZodError ? 400 : 503;
    return Response.json({ error: "Cannot confirm feedback" }, { status, headers });
  }
}
