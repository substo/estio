import "server-only";
import { z } from "zod";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";
import { StudioDbError } from "./db";
import { StudioCommandError } from "./command-error";
import { enqueueKnowledgeIntake } from "./knowledge-curator";

const intake = z.object({ action: z.literal("intake"), requestId: z.string().uuid(), sourceId: z.string().uuid(), subjectId: z.string().uuid() }).strict();
export const readKnowledgeIntakeCommand = (value: unknown) => intake.parse(value);

/** "Add to subject": one Knowledge agent run for a saved source, through the single intake chokepoint. */
export async function executeKnowledgeIntake(locationId: string, command: z.infer<typeof intake>) {
  const access = await requireOwnStudioCommandLocation(locationId);
  try {
    const jobId = await enqueueKnowledgeIntake({ locationId: access.locationId, recordId: command.sourceId, subjectId: command.subjectId, authority: "community" },
      { db: studioDb, app: access.app, actorId: access.userId });
    if (!jobId) throw new StudioCommandError("Your paired Mac is not ready to read this source. Open Studio on the Mac and try again.", 409);
    return { jobId };
  } catch (error) {
    if (error instanceof StudioDbError && error.code === "P0002") throw new StudioCommandError("Choose an available subject and a saved source with evidence.", 409);
    throw error;
  }
}
