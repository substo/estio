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
