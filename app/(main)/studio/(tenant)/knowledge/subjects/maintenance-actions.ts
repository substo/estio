"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { StudioCommandError } from "@/lib/studio/command-error";
import { changeSubjectMaintenance } from "@/lib/studio/knowledge-maintenance";
import { screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { studioRouteParams } from "@/lib/studio/route-context";

const command = z.object({
  locationId: z.string().min(1).max(200),
  subjectId: z.string().uuid(),
  requestId: z.string().uuid(),
  action: z.enum(["start", "approve", "dismiss"]),
  runId: z.string().uuid().nullable(),
}).strict();

export async function maintainSubject(input: z.infer<typeof command>) {
  return screenActionResult(async () => {
    const parsed = command.safeParse(input);
    if (!parsed.success) throw new StudioCommandError("Invalid maintenance request.");
    const { subjectId, requestId, action, runId } = parsed.data;
    const { locationId } = await studioRouteParams(Promise.resolve({}));
    if (locationId !== input.locationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
    const result = await changeSubjectMaintenance(locationId, subjectId, requestId, action, runId);
    revalidatePath(`/studio/knowledge/subjects/${subjectId}`);
    return result;
  });
}
