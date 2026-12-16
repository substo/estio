"use server";
import { revalidatePath } from "next/cache";
import { authorizeKnowledgePasteBudget, enqueueStudioWorkerCheck, studioJobAction } from "@/lib/studio/jobs";
import { StudioRestError } from "@/lib/studio/rest";

type State = { error?: string; saved?: string };

export async function jobAction(locationId: string, jobId: string, action: "retry" | "cancel", _previous: State): Promise<State> {
  try { await studioJobAction(locationId, jobId, action); }
  catch (error) {
    if (error instanceof StudioRestError && ["40001", "KA008", "KA005"].includes(error.code ?? "")) return { error: "This job already changed. Reload to see its current state." };
    return { error: "Could not update this job. Check your access and try again." };
  }
  revalidatePath(`/studio/jobs`);
  return { saved: action === "retry" ? "Queued again." : "Cancelled." };
}

export async function authorizePasteBudgetAction(locationId: string, jobId: string, requestId: string): Promise<State> {
  try { await authorizeKnowledgePasteBudget(locationId, jobId, requestId); }
  catch (error) {
    if (error instanceof StudioRestError && error.code === "KA012") return { error: "This job is no longer waiting for an allowance." };
    if (error instanceof StudioRestError && error.code === "42501") return { error: "Only the requester can authorize more learning." };
    return { error: "Could not authorize more learning. Try again." };
  }
  revalidatePath("/studio/jobs");
  return { saved: "The next section is queued." };
}

export async function workerCheckAction(locationId: string, _previous: State): Promise<State> {
  try { await enqueueStudioWorkerCheck(locationId); }
  catch { return { error: "Could not queue a worker check. Try again." }; }
  revalidatePath(`/studio/jobs`);
  return { saved: "Worker check queued. It should finish within a few seconds if the worker is online." };
}
