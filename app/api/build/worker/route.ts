import { getWorkerProject } from "@/lib/build/project-access";
import { body, failure, response } from "@/lib/build/http";
import { worker, workerCommand, reconcile } from "@/lib/build/store";
import { talkWorker, talkWorkerCommand } from "@/lib/build/talk";
import { scanSpec } from "@/lib/build/scanner";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const project = getWorkerProject(request);
  if (!project) return response({ error: "Forbidden" }, 403);
  try {
    const input = await body(request);
    if (input.action === "reconcile") {
      const { z } = await import("zod");
      const parsed = z.object({ action: z.literal("reconcile"), scan: scanSpec }).strict().parse(input);
      return response(await reconcile(project, parsed.scan));
    }
    // Conversation relay stays off the global Build lock so chat is not held up by a long reconcile.
    if (typeof input.action === "string" && input.action.startsWith("talk-")) return response(await talkWorker(project, talkWorkerCommand.parse(input)));
    return response(await worker(project, workerCommand.parse(input)));
  } catch (error) { return failure(error); }
}
