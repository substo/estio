import { z } from "zod";

export const knowledgeMaintenanceVersion = 1;

const id = z.string().uuid();
const reference = z.object({
  id, revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), evidenceId: id,
}).strict();
const topic = { topicId: id, reason: z.string().trim().min(10).max(500) };
const name = z.string().trim().min(1).max(120);

export const knowledgeMaintenanceComparison = z.object({
  proposal: z.object({
    change: z.discriminatedUnion("operation", [
      z.object({ ...topic, operation: z.literal("rename"), name }).strict(),
      z.object({ ...topic, operation: z.literal("split"), name, statementIds: z.array(id).min(1).max(24) }).strict(),
      z.object({ ...topic, operation: z.literal("merge"), destinationId: id }).strict(),
      z.object({ ...topic, operation: z.literal("move"), destinationId: id }).strict(),
    ]),
    evidence: z.array(reference).min(1).max(8),
  }).strict().nullable(),
}).strict();

export const knowledgeMaintenanceContext = z.object({
  outline: z.array(z.object({
    id, parentId: id.nullable(), name, version: z.number().int(), namePinned: z.boolean(), positionPinned: z.boolean(),
  })).min(2).max(40),
  facts: z.array(reference.extend({ topicId: id, text: z.string(), quote: z.string() })).min(1).max(48),
  editorial: z.array(z.object({ id, version: z.number().int(), text: z.string() })).max(4),
  section: z.object({ incompleteBranches: z.array(id).max(40) }).optional(),
});

export type KnowledgeMaintenanceProposal = NonNullable<z.infer<typeof knowledgeMaintenanceComparison>["proposal"]>;
export type KnowledgeMaintenanceStatus = {
  coverage: { compared: number; eligible: number } | null;
  runId: string | null;
  state: "queued" | "running" | "unchanged" | "pending" | "applied" | "dismissed" | "stale" | "failed" | "cancelled" | null;
  proposal: KnowledgeMaintenanceProposal | null;
  pinApproval: boolean;
  canDecide: boolean;
  topicName: string | null;
  destinationName: string | null;
  due: { id: string; topicId: string; revision: number; text: string; evidenceId: string | null; watch: string | null; checked: boolean | null; checking: boolean }[];
};
