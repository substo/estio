import { z } from "zod";
import { KNOWLEDGE_LENSES } from "./knowledge-base-policy";

export const LOCAL_PROJECT_LOOP_VERSION = 1;
/** v2: the comparison sees the whole topic subtree and subject overview, revises a subtopic takeaway in full and names where an addition goes. */
export const LOCAL_PROJECT_PROMPT_VERSION = "studio.knowledge-local-project.v2";
/** Longest full text of a revised takeaway, and of one existing takeaway supplied for comparison. */
export const LOCAL_PROJECT_REVISED_MAX = 3000;
export const LOCAL_PROJECT_RESULT_BYTES = 64 * 1024;
const action = z.enum(["add", "update", "confirm", "skip", "contradict"]);
const extractionAction = z.enum(["add", "skip"]);
const kind = z.enum(["behaviour", "decision", "owner_quote", "open_item"]);
export const localProjectFindings = z.object({
  items: z.array(z.object({
    action: extractionAction,
    kind,
    topic: z.array(z.string().trim().min(1).max(80).refine(label => !/[\/\\#]/.test(label) && !/^(api|implementation|history)$/i.test(label))).min(1).max(4),
    statement: z.string().trim().min(1).max(650),
    lens: z.enum(KNOWLEDGE_LENSES),
    targetId: z.string().uuid().nullable(),
    message: z.number().int().min(0),
    quote: z.string().min(1).max(500),
    code: z.string().max(330).nullable(),
    reason: z.string().trim().min(1).max(250),
  }).strict()).max(24),
}).strict();
export type LocalProjectFinding = z.infer<typeof localProjectFindings>["items"][number];

const str = { type: "string" };
const nullable = { type: ["string", "null"] };
export const localProjectSchema = {
  type: "object", additionalProperties: false, required: ["items"],
  properties: { items: { type: "array", maxItems: 24, items: {
    type: "object", additionalProperties: false,
    required: ["action", "kind", "topic", "statement", "lens", "targetId", "message", "quote", "code", "reason"],
    properties: {
      action: { ...str, enum: extractionAction.options }, kind: { ...str, enum: kind.options },
      topic: { type: "array", items: str }, statement: str, lens: { ...str, enum: KNOWLEDGE_LENSES },
      targetId: nullable, message: { type: "integer" }, quote: str, code: nullable, reason: str,
    },
  } } },
};

export const LOCAL_PROJECT_INSTRUCTIONS = `Write a short product reference for a teammate who has never used the subject. Start with what the user sees, how they use it, and what happens next. Describe only this subject. Mention an adjacent workflow only if it explains an input or output of this subject.
Read messages and final answers as evidence for what was done and why. Apply the same evidentiary standards regardless of speaker. Group repeated discussions of the same product fact. Prefer 3–8 dense, readable takeaways over broad summaries or detailed implementation notes. Ignore test cases, one-off repair tasks, feature phase numbers, worktrees, release mechanics, and old open items that were resolved later in the same conversation.
Use kind "behaviour" whenever readers might interpret the claim as something the product does today, even if the owner originally proposed it. Inspect the selected checkout yourself and cite one tracked relative path:line from active application code demonstrating that behavior, such as src/review.ts:12. Give a single line number with no range or other text. Historical migrations, archived docs, and tests are never sufficient evidence of current behavior. If the code differs, skip the stale claim, explain the difference briefly, and only describe the actual behavior when the conversation makes it relevant. Do not turn a failed verification into a decision item.
Use kind "decision" only for crisp lasting preferences, reasons, constraints, or rejected approaches that the conversation establishes. Phrase these as design intent or rationale where behavior has not been verified. Combine related details into one statement with one purpose. Use kind "open_item" only for a product decision or limitation that is explicitly still open.
Focus on decisions and outcomes. Skip raw assignments, handoffs, tool-use orders and requested work without a recorded decision or outcome.
Keep statements under 650 characters and reasons under 250 characters. Use user-facing topics and reuse supplied names and paths. Example: ["Knowledge Base","Sources"]. Never use API or route segments.
Newest wins. The messages come from one conversation or a family of conversations (a parent thread and its sub-agent threads). When a later message changes, replaces or reverses an earlier claim, keep only the latest state and drop the earlier one. A candidate statement must stand alone as the current state. Omit intermediate states, limits, names and wording even when you could mention them as superseded history. Before keeping a decision or behaviour that states a limit, name, label or rule, check the current code when a search is cheap, and skip it when the code differs.
Write every statement in neutral wording about the product and what was done. Do not say who wrote or typed something, and do not use phrases such as "owner statement", "owner typed" or "the owner's own words" unless the product itself uses them.
Extract candidates for comparison. Use add and a null targetId when the evidence supports a change. Use skip and a null targetId for stale or unsupported claims. For repeated evidence, return one add candidate for the final verified state. A saved takeaway about the same feature is a reason to compare the changed behavior, even if part of the wording still applies. The comparison pass decides whether to revise a saved takeaway or add another one.
Every item needs a short exact, contiguous quote from a numbered message as conversation evidence. Copy the text without editorial punctuation, ellipses, or markdown changes. Copy the exact numeric message field provided with the quote. Use decisions from either speaker when the exchange establishes the outcome. Direct owner quotes still require an exact source quote. Never reconstruct redactions. Use null code for decisions, owner quotes, and open items. Commit context can help interpret intent; it is never a takeaway.
Return JSON only. Include skipped duplicate candidates so the run can account for them.`;

export const localProjectItem = localProjectFindings.shape.items.element.extend({
  action,
  targetVersion: z.string().regex(/^[1-9][0-9]*$/).nullable(),
  /** Set by the comparison only: where an addition goes, the full revised text of an update, and a one-line summary. */
  topicId: z.string().uuid().nullable().optional(),
  revised: z.string().trim().min(1).max(LOCAL_PROJECT_REVISED_MAX).nullable().optional(),
  summary: z.string().trim().min(1).max(160).nullable().optional(),
  reason: z.string().trim().min(1).max(400),
  conversation: z.string().regex(/^[a-f0-9]{32}$/),
  timestamp: z.string().datetime(),
  speaker: z.enum(["user", "assistant"]),
}).strict();

export const localProjectResult = z.object({
  knowledgeLocalProject: z.literal(true),
  promptVersion: z.literal(LOCAL_PROJECT_PROMPT_VERSION).optional(),
  items: z.array(localProjectItem).max(24),
  commit: z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/),
  provider: z.enum(["codex", "claude"]),
  model: z.string().min(1).max(120),
}).strict();

const comparisonItem = z.object({
  candidate: z.number().int().min(0), action, targetId: z.string().uuid().nullable(),
  /** An existing topic from the supplied list, for an addition. Null keeps the focused topic. */
  topicId: z.string().uuid().nullable(),
  /** The complete takeaway as it should read after an update. Null for every other action. */
  revised: z.string().trim().min(1).max(LOCAL_PROJECT_REVISED_MAX).nullable(),
  /** One plain line saying what this is about. Null only for a skip. */
  summary: z.string().trim().min(1).max(160).nullable(),
  /** Plain words: what changed in the project and why it belongs in this section. */
  reason: z.string().trim().min(1).max(400),
}).strict();
export const localProjectComparison = z.object({ decisions: z.array(comparisonItem).max(24) }).strict();
export const localProjectComparisonSchema = {
  type: "object", additionalProperties: false, required: ["decisions"],
  properties: { decisions: { type: "array", items: {
    type: "object", additionalProperties: false, required: ["candidate", "action", "targetId", "topicId", "revised", "summary", "reason"],
    properties: { candidate: { type: "integer" }, action: { ...str, enum: action.options }, targetId: nullable, topicId: nullable, revised: nullable, summary: nullable, reason: str },
  } } },
};
