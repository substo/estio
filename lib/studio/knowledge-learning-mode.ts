import "server-only";
import { auth } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { getStudioAccess } from "./access";
import { StudioCommandError } from "./command-error";
import { studioDb } from "./studio-db";

const learningMode = z.enum(["auto", "ask"]);
export type KnowledgeLearningMode = z.infer<typeof learningMode>;

const learningSettings = z.object({
  subjectMode: learningMode,
  sources: z.array(z.object({ sourceId: z.string().uuid(), mode: learningMode })),
});

export async function readKnowledgeLearningModes(locationId: string, subjectId: string) {
  const access = await getStudioAccess(locationId);
  if (!access) throw new StudioCommandError("Subject unavailable.", 404);
  const result = await studioDb.one<{ settings: unknown }>(Prisma.sql`
    SELECT studio.studio_knowledge_learning_modes_read(
      ${access.locationId}, ${access.app}, ${access.userId}, ${subjectId}::uuid
    ) AS settings`);
  return learningSettings.parse(result?.settings);
}

export async function setSubjectLearningMode(locationId: string, subjectId: string, input: unknown, sourceId?: string) {
  const mode = (sourceId ? learningMode.or(z.literal("inherit")) : learningMode).safeParse(input);
  if (sourceId && !z.string().uuid().safeParse(sourceId).success) throw new StudioCommandError("Source unavailable.", 404);
  if (!mode.success || !z.string().uuid().safeParse(subjectId).success) throw new StudioCommandError("Choose a learning mode.");
  const access = await getStudioAccess(locationId);
  if (!access || access.role !== "ADMIN" || (await auth()).actor) {
    throw new StudioCommandError("You cannot change this subject’s learning mode.", 403);
  }
  await studioDb.one(Prisma.sql`
    SELECT studio.studio_set_knowledge_learning_mode(
      ${access.locationId}, ${access.app}, ${access.userId}, ${subjectId}::uuid, ${sourceId ?? null}::uuid, ${mode.data === "inherit" ? null : mode.data}
    )`);
  return mode.data;
}
