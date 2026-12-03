"use server";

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
