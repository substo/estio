"use server";

import { auth } from "@clerk/nextjs/server";
import { StudioCommandError } from "@/lib/studio/command-error";
import { knowledgeEditorialMemory } from "@/lib/studio/knowledge-editorial-memory";
import type { EditorialCommand } from "@/lib/studio/knowledge-editorial-policy";
import { screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { studioRouteParams } from "@/lib/studio/route-context";

export async function changeEditorialMemory(expectedLocationId: string, subjectId: string, input?: EditorialCommand) {
  return screenActionResult(async () => {
    const [{ locationId }, session] = await Promise.all([studioRouteParams(Promise.resolve({})), auth()]);
    if (session.actor) throw new StudioCommandError("Open editorial preferences from your own account.", 403);
    if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
    return knowledgeEditorialMemory(locationId, subjectId, input);
  });
}
