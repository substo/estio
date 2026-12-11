"use server";

import { revalidatePath } from "next/cache";
import { updateKnowledgeWatch } from "@/lib/studio/knowledge-watches";
import { studioRouteParams } from "@/lib/studio/route-context";
import { StudioCommandError } from "@/lib/studio/command-error";
import { parseScreenCommand, sourceApprovalCommand, updateCommand, type SourceApprovalCommand, type UpdateCommand } from "@/lib/studio/knowledge-screen-commands";
import { executeUpdateCommand, screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { openCascadeBatch, sealCascadeBatch } from "@/lib/studio/knowledge-update-review";
import { isKnowledgeId } from "@/lib/studio/knowledge-policy";

async function scoped(expectedLocationId: string) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
  return locationId;
}

export async function submitUpdateCommand(expectedLocationId: string, input: UpdateCommand) {
  return screenActionResult(async () => executeUpdateCommand(await scoped(expectedLocationId), parseScreenCommand(updateCommand, input)));
}

/** Opens a batch before a bulk Keep, so the overview checks of all kept takeaways run once per topic. */
export async function openBulkBatch(expectedLocationId: string) {
  return screenActionResult(async () => ({ batchId: await openCascadeBatch(await scoped(expectedLocationId)) }));
}

/** Seals the batch after a bulk Keep and releases the held overview checks. Always called, also after a partial failure. */
export async function sealBulkBatch(expectedLocationId: string, batchId: string) {
  return screenActionResult(async () => {
    if (!isKnowledgeId(batchId)) throw new StudioCommandError("Check the batch and try again.");
    const result = await sealCascadeBatch(await scoped(expectedLocationId), batchId.toLowerCase());
    revalidatePath("/studio/knowledge", "layout");
    return result;
  });
}

export async function alwaysApplyFromSource(expectedLocationId: string, input: SourceApprovalCommand) {
  return screenActionResult(async () => {
    const locationId = await scoped(expectedLocationId);
    const command = parseScreenCommand(sourceApprovalCommand, input);
    const result = await updateKnowledgeWatch(locationId, { ...command, trustAutoApply: true });
    revalidatePath("/studio/knowledge", "layout");
    return result;
  });
}
