import { z } from "zod";
import db from "@/lib/db";
import { getWorkerBinding, projectIdOf } from "@/lib/build/project-access";
import { body, bearerFailure, response } from "@/lib/build/http";
import { worker, workerCommand, reconcile } from "@/lib/build/store";
import { talkWorker, talkWorkerCommand } from "@/lib/build/talk";
import { scanSpec } from "@/lib/build/scanner";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  const binding = getWorkerBinding(request);
  if (!binding) return response({ error: "Forbidden" }, 403);
  const { project, repository, workerId } = binding;
  try {
    const input = await body(request);
    // Reconcile has no wire identity. The store also checks independent evidence
    // and locks the same registration through the inventory transaction.
    if (input?.action !== "reconcile" && input?.workerId !== workerId) return response({ error: "Forbidden" }, 403);
    const registered = await db.buildRepository.count({ where: { projectId: projectIdOf(project), ...repository } });
    if (registered !== 1) return response({ error: "Forbidden" }, 403);
    if (input.action === "reconcile") {
      const parsed = z.object({ action: z.literal("reconcile"), scan: scanSpec }).strict().parse(input);
      return response(await reconcile(project, parsed.scan, "worker"));
    }
    // Conversation polls are read-only. Delivery and sync take the Build lock before the conversation row lock.
    if (typeof input.action === "string" && input.action.startsWith("talk-")) return response(await talkWorker(project, talkWorkerCommand.parse(input)));
    const result = await worker(project, workerCommand.parse(input));
    if (input.action === "poll" && request.headers.get("x-dearbuild-research") === "readonly-v1")
      return response({ ...result, research: "readonly-v1" });
    return response(result);
  } catch (error) { return bearerFailure(error); }
}
