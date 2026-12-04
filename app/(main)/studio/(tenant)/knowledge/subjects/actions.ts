"use server";

import { revalidatePath } from "next/cache";
import { isKnowledgeId } from "@/lib/studio/knowledge-policy";
import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioCommandError } from "@/lib/studio/command-error";
import { parseScreenCommand, subjectCommand, type SubjectCommand } from "@/lib/studio/knowledge-screen-commands";
import { executeSubjectCommand, screenActionResult } from "@/lib/studio/knowledge-screen-mutations";

export async function submitSubjectCommand(expectedLocationId: string, input: SubjectCommand) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  return screenActionResult(async () => {
    if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
    return executeSubjectCommand(locationId, parseScreenCommand(subjectCommand, input));
  });
}

export async function publicPageDraftAction(locationId: string, subjectId: string, input: { version: number; content: string } | null) {
  try {
    const { saveKnowledgePublicDraft } = await import("@/lib/studio/knowledge-public-draft");
    const draft = await saveKnowledgePublicDraft(locationId, subjectId, input);
    return { draft };
  } catch (error) {
    return { error: error instanceof StudioCommandError ? error.message : "The public page draft could not be saved." };
  }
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
