import { z } from "zod";

export const knowledgeAgentAnswerVersion = 1;
export const knowledgeAnswerScope = z.enum(["topic", "subject", "all"]);
export type KnowledgeAnswerScope = z.infer<typeof knowledgeAnswerScope>;

const claim = z.object({
  statementId: z.string().uuid(),
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  evidenceId: z.string().uuid(),
  text: z.string().min(1).max(1200),
}).strict();

export const knowledgeAnswerResult = z.object({
  outcome: z.enum(["known", "uncertain", "unknown"]),
  claims: z.array(claim).max(6),
}).strict().refine(value =>
  (value.outcome !== "known" || value.claims.length > 0) &&
  (value.outcome !== "unknown" || value.claims.length === 0),
);

export type KnowledgeAnswerResult = z.infer<typeof knowledgeAnswerResult>;
export type KnowledgeAnswerTurn = {
  id: string;
  question: string;
  scope: KnowledgeAnswerScope;
  scopeLabel?: string | null;
  topicId: string | null;
  status: "queued" | "running" | "done" | "failed";
  outcome: KnowledgeAnswerResult["outcome"] | null;
  claims: KnowledgeAnswerResult["claims"];
};
