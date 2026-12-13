"use server";

import { revalidatePath } from "next/cache";
import { isKnowledgeId } from "@/lib/studio/knowledge-policy";
import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioCommandError } from "@/lib/studio/command-error";
import { parseScreenCommand, subjectCommand, type SubjectCommand } from "@/lib/studio/knowledge-screen-commands";
import { executeSubjectCommand, screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import type { ChangeAction } from "@/lib/studio/knowledge-v2-review";

export async function submitSubjectCommand(expectedLocationId: string, input: SubjectCommand) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  return screenActionResult(async () => {
    if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
    return executeSubjectCommand(locationId, parseScreenCommand(subjectCommand, input));
  });
}

export async function submitReadingLevelCommand(expectedLocationId: string, input: import("@/lib/studio/knowledge-reading-levels").ReadingLevelCommand) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  return screenActionResult(async () => {
    if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
    const { executeReadingLevelCommand } = await import("@/lib/studio/knowledge-reading-levels");
    return executeReadingLevelCommand(locationId, input);
  });
}

export async function retryCascadeStep(expectedLocationId: string, chainId: string) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  return screenActionResult(async () => {
    if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
    if (!isKnowledgeId(chainId)) throw new StudioCommandError("Check the Knowledge fields and try again.");
    const { retryKnowledgeCascade } = await import("@/lib/studio/knowledge-reading-levels");
    const outcome = await retryKnowledgeCascade(locationId, chainId.toLowerCase());
    revalidatePath("/studio/knowledge", "layout");
    return { outcome };
  });
}

/**
 * Keep, Skip or Undo one Knowledge change on the subject page. The answer is the command's outcome object
 * (applied, stale, pending, dismissed, undone or already_undone). A stale or pending answer is a result, not an error.
 */
export async function submitChangeCommand(expectedLocationId: string, input: { action: ChangeAction; subjectId: string; changeId: string; requestId: string; text?: string }) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  return screenActionResult(async () => {
    if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
    if (!["keep", "edit", "skip", "undo"].includes(input.action)) throw new StudioCommandError("Check the Knowledge fields and try again.");
    const { executeV2Change } = await import("@/lib/studio/knowledge-v2-review");
    const outcome = await executeV2Change(locationId, input.subjectId, input.action, input.changeId, input.requestId, input.text);
    revalidatePath("/studio/knowledge", "layout");
    return outcome;
  });
}
