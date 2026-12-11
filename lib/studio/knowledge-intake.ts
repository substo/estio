import "server-only";
import { z } from "zod";
import { StudioDbError } from "./db";
import { StudioCommandError } from "./command-error";
import { requestImportedKnowledge } from "./import-knowledge";

const intake = z.object({ action: z.literal("intake"), requestId: z.string().uuid(), sourceId: z.string().uuid(), subjectId: z.string().uuid() }).strict();
export const readKnowledgeIntakeCommand = (value: unknown) => intake.parse(value);

/** "Add to subject": one Knowledge agent run for a saved source, through the single intake chokepoint. */
export async function executeKnowledgeIntake(locationId: string, command: z.infer<typeof intake>) {
  try {
    return await requestImportedKnowledge(locationId, command.sourceId, undefined, command.subjectId);
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "P0002") throw new StudioCommandError("Choose an available subject and a saved source with evidence.", 409);
    throw error;
  }
}
