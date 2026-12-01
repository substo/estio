"use server";

import { revalidatePath } from "next/cache";
import { updateKnowledgeWatch } from "@/lib/studio/knowledge-watches";
import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioCommandError } from "@/lib/studio/command-error";
import { parseScreenCommand, sourceApprovalCommand, updateCommand, type SourceApprovalCommand, type UpdateCommand } from "@/lib/studio/knowledge-screen-commands";
import { executeUpdateCommand, screenActionResult } from "@/lib/studio/knowledge-screen-mutations";

export async function submitUpdateCommand(expectedLocationId: string, input: UpdateCommand) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  return screenActionResult(async () => {
    if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
    return executeUpdateCommand(locationId, parseScreenCommand(updateCommand, input));
  });
}

export async function alwaysApplyFromSource(expectedLocationId: string, input: SourceApprovalCommand) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  return screenActionResult(async () => {
    if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
    const command = parseScreenCommand(sourceApprovalCommand, input);
    const result = await updateKnowledgeWatch(locationId, { ...command, trustAutoApply: true });
    revalidatePath("/studio/knowledge", "layout");
    return result;
  });
}
