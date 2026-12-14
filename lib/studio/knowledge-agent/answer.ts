import { z } from "zod";
import { preparedReadingLevels, preparedReadingLevelIssues } from "../knowledge-reading-levels-policy";

export const knowledgeAgentAnswerVersion = 2;
export const knowledgeAnswerScope = z.enum(["topic", "subject", "all"]);
export type KnowledgeAnswerScope = z.infer<typeof knowledgeAnswerScope>;

const currentClaim = z.object({
  statementId: z.string().uuid(),
  revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  evidenceId: z.string().uuid(),
  text: z.string().min(1).max(1200),
}).strict();
const claim = currentClaim.extend({ asOf: z.string().date().optional() });

export const knowledgeAnswerResult = z.object({
  outcome: z.enum(["known", "uncertain", "unknown"]),
  claims: z.array(claim).max(6),
}).strict().refine(value =>
  (value.outcome !== "known" || value.claims.length > 0) &&
  (value.outcome !== "unknown" || value.claims.length === 0),
);

const date = z.string().date();
export const applicability = {
  effectiveDate: date.optional().describe("First day the cited claim applies, only when supported by the evidence."),
  effectiveUntil: date.optional().describe("First day the cited claim no longer applies."),
  claimScope: z.string().trim().min(1).max(120).optional().describe("Edition, policy or other scope stated in the cited claim."),
  refreshClass: z.enum(["volatile", "standard", "stable"]).optional().describe("Choose volatile for changeable facts such as prices and stable for records such as historical decisions."),
};
export function checkPeriod(input: { effectiveDate?: string; effectiveUntil?: string }, ctx: z.RefinementCtx) {
  if (input.effectiveDate && input.effectiveUntil && input.effectiveUntil <= input.effectiveDate) {
    ctx.addIssue({ code: "custom", path: ["effectiveUntil"], message: "The exclusive end must follow the start" });
  }
}

const decisionFields = {
  quote: z.string().min(1).max(1200),
  text: z.string().min(1).max(4000),
  target: currentClaim.nullable(),
  conflict: z.boolean(),
  ...applicability,
};

const ownerDecision = z.object({ ...decisionFields, levels: preparedReadingLevels }).strict().refine(value =>
  (!value.conflict || !!value.target) && preparedReadingLevelIssues(value.levels, value.text, 1).length === 0,
).superRefine(checkPeriod);

const answerFields = {
  outcome: z.enum(["known", "uncertain", "unknown"]),
  claims: z.array(claim).max(6),
  missing: z.string().trim().min(1).max(240).optional(),
  discussionQuotes: z.array(z.string().min(1).max(1200)).max(6).optional(),
};

export const knowledgeAnswerWithContext = z.object({
  ...answerFields,
  decision: ownerDecision.optional(),
}).strict().refine(value =>
  (value.outcome !== "known" || value.claims.length > 0 || !!value.discussionQuotes?.length) &&
  (value.outcome !== "unknown" || (!value.claims.length && !value.discussionQuotes?.length)) &&
  (!value.missing || value.outcome === "uncertain") &&
  (!value.decision || (value.outcome === "unknown" && value.discussionQuotes === undefined)),
);

// MCP arguments describe the selection and wording. The companion builds the
// citation indexes and Unicode offsets before checking the existing wire receipt.
export const knowledgeAnswerSubmission = z.object({
  ...answerFields,
  decision: z.object({
    ...decisionFields,
    levels: z.object({
      headline: z.string().min(1).max(100),
      bullets: z.array(z.string().min(1).max(1200)).min(3).max(6),
    }).strict(),
  }).strict().optional(),
}).strict();

export function prepareKnowledgeAnswer(submission: z.infer<typeof knowledgeAnswerSubmission>) {
  const { decision, ...answer } = submission;
  if (!decision) return knowledgeAnswerWithContext.safeParse(answer);
  const { headline, bullets } = decision.levels;
  return knowledgeAnswerWithContext.safeParse({ ...answer, decision: { ...decision,
    levels: {
      headline,
      bullets: bullets.map(text => ({ text, citations: [0] })),
      sentenceSpans: [{ start: 0, end: Array.from(decision.text).length, citations: [0] }],
    },
  } });
}

export type KnowledgeAnswerResult = z.infer<typeof knowledgeAnswerWithContext>;
export type KnowledgeAnswerTurn = {
  id: string;
  erased?: boolean;
  question: string;
  scope: KnowledgeAnswerScope;
  scopeLabel?: string | null;
  topicId: string | null;
  status: "queued" | "running" | "done" | "failed";
  outcome: KnowledgeAnswerResult["outcome"] | null;
  claims: KnowledgeAnswerResult["claims"];
  missing?: string | null;
  disputes?: Array<{ id: string; quotes: string[]; statementId?: string; revision?: number }>;
  discussionId?: string | null;
  discussionQuotes?: string[];
  decision?: { receiptId?: string; status: "pending" | "applied" | "stale" | "authority_required" | "unavailable" } | null;
};
