"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { canManageStudioAi } from "@/lib/studio/ai-settings-policy";
import { StudioDbError } from "@/lib/studio/db";
import { submitLearnProject } from "@/lib/studio/knowledge-learn-project";
import { learnTarget } from "@/lib/studio/knowledge-learn-policy";
import { requireOwnStudioCommandLocation } from "@/lib/studio/paid-workspace";
import { studioDb } from "@/lib/studio/studio-db";
import { redactConversation } from "@/lib/studio/companion/knowledge-conversation-redaction";

const uuid = z.string().uuid();
const intent = z.discriminatedUnion("action", [
  z.object({ action: z.literal("prepare"), target: learnTarget, requestId: uuid }),
  z.object({ action: z.enum(["start", "resume", "cancel"]) }),
  z.object({ action: z.enum(["accept", "edit", "skip"]), id: uuid, answer: z.string().max(1200).optional() }),
]);

export async function changeLearnProject(locationId: string, subjectId: string, value: unknown): Promise<{ error?: string }> {
  try {
    const command = intent.parse(value);
    const subject = uuid.parse(subjectId);
    const access = await requireOwnStudioCommandLocation(locationId);
    if (!canManageStudioAi(access)) return { error: "A Location owner or admin is required." };
    const accepted = "id" in command
      ? await studioDb.call<boolean>("studio_learn_project_answer", {
        p_location: access.locationId, p_subject: subject, p_app: access.app, p_user: access.userId,
        p_id: command.id, p_action: command.action, p_answer: command.answer ? redactConversation(command.answer).text : null,
      })
      : await submitLearnProject(studioDb, access, subject, command);
    if (!accepted) return { error: "The project changed or its Mac subscription is unavailable. Refresh and try again." };
    revalidatePath(`/studio/knowledge/subjects/${subject}`);
    return {};
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "KW004") {
      return { error: "Open the updated companion on your Mac and allow this checkout." };
    }
    return { error: "The project change could not be saved." };
  }
}
