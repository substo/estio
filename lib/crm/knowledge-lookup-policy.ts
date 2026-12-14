import { z } from "zod";
import { evidenceUuid, type SavedEvidence } from "@/lib/studio/knowledge-evidence-policy";

const id = z.string().regex(evidenceUuid);
const scope = z.object({
  locationId: z.string().min(1).max(255),
  accountId: z.string().min(1).max(255),
  sessionId: z.string().min(1).max(255),
  app: z.enum(["estio", "substo"]),
}).strict();

export const knowledgeLookupRequest = z.object({
  scope,
  command: z.discriminatedUnion("action", [
    z.object({ action: z.literal("subjects") }).strict(),
    z.object({ action: z.literal("confirm") }).strict(),
    z.object({ action: z.literal("search"), subjectId: id, focus: z.string().trim().min(1).max(120) }).strict(),
    z.object({
      action: z.literal("citation"),
      subjectId: id,
      statementId: id,
      revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      evidenceId: id,
    }).strict(),
  ]),
}).strict();

export type KnowledgeLookupScope = z.infer<typeof scope>;
export type KnowledgeLookupCommand = z.infer<typeof knowledgeLookupRequest>["command"];
export type KnowledgeLookupSubject = { id: string; name: string };
export type KnowledgeLookupHit = Pick<SavedEvidence, "statementId" | "revision" | "evidenceId"> & { text: string };
