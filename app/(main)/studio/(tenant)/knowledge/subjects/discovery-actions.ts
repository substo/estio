"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { StudioCommandError } from "@/lib/studio/command-error";
import { decideKnowledgeSuggestion, requestKnowledgeDiscovery, setWeeklyKnowledgeDiscovery } from "@/lib/studio/knowledge-discovery";
import { parseScreenCommand } from "@/lib/studio/knowledge-screen-commands";
import { screenActionResult } from "@/lib/studio/knowledge-screen-mutations";
import { studioRouteParams } from "@/lib/studio/route-context";

const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("run"), requestId: z.string() }).strict(),
  z.object({ action: z.literal("weekly"), requestId: z.string(), enabled: z.boolean() }).strict(),
  z.object({ action: z.literal("decide"), requestId: z.string(), suggestionId: z.string(),
    decision: z.enum(["auto", "ask", "dismiss", "reference"]) }).strict(),
]);

export async function submitDiscoveryCommand(expectedLocationId: string, subjectId: string, input: z.input<typeof command>) {
  const { locationId } = await studioRouteParams(Promise.resolve({}));
  return screenActionResult(async (): Promise<{ message?: string; notice?: string }> => {
    if (locationId !== expectedLocationId) throw new StudioCommandError("The selected workspace changed. Reload before submitting.", 409);
    const item = parseScreenCommand(command, input);
    let response: { message?: string; notice?: string } = {};
    if (item.action === "run") {
      const result = await requestKnowledgeDiscovery(locationId, subjectId, item.requestId);
      if (result.outcome === "route_unavailable") throw new StudioCommandError("Discovery needs your updated paired Mac online with an available Codex or Claude subscription.", 409);
      response = { message: "Finding sources on your Mac." };
    } else if (item.action === "weekly") {
      await setWeeklyKnowledgeDiscovery(locationId, subjectId, item.requestId, item.enabled);
    } else if (item.action === "decide") {
      await decideKnowledgeSuggestion(locationId, subjectId, item.requestId, item.suggestionId, item.decision);
      response = { message: item.decision === "dismiss" ? "Suggestion dismissed." : item.decision === "reference" ? "Reference saved." : "Watch added." };
    }
    revalidatePath(`/studio/knowledge/subjects/${subjectId}`, "layout");
    return response;
  });
}
