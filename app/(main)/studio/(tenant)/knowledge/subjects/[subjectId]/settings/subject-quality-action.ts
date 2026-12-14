"use server";

import { auth } from "@clerk/nextjs/server";
import { StudioCommandError } from "@/lib/studio/command-error";
import { readSubjectQuality } from "@/lib/studio/knowledge-quality";
import { screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { studioRouteParams } from "@/lib/studio/route-context";

export async function loadSubjectQuality(expectedLocationId: string, subjectId: string) {
  return screenActionResult(async () => {
    const [{ locationId }, session] = await Promise.all([studioRouteParams(Promise.resolve({})), auth()]);
    if (session.actor) throw new StudioCommandError("Open the report from your own account.", 403);
    if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload the page.", 409);
    return readSubjectQuality(locationId, subjectId);
  });
}
