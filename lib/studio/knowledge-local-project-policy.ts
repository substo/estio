import { z } from "zod";
import { KNOWLEDGE_LENSES } from "./knowledge-base-policy";

export const LOCAL_PROJECT_LOOP_VERSION = 1;
export const LOCAL_PROJECT_RESULT_BYTES = 48_000;
const action = z.enum(["add", "update", "confirm", "skip", "contradict"]);
const kind = z.enum(["behaviour", "decision", "owner_quote", "open_item"]);
export const localProjectFindings = z.object({
  items: z.array(z.object({
    action,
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
      action: { ...str, enum: action.options }, kind: { ...str, enum: kind.options },
      topic: { type: "array", items: str }, statement: str, lens: { ...str, enum: KNOWLEDGE_LENSES },
      targetId: nullable, message: { type: "integer" }, quote: str, code: nullable, reason: str,
    },
  } } },
};

export const LOCAL_PROJECT_INSTRUCTIONS = `Write a short product reference for a teammate who has never used the subject. Start with what the user sees, how they use it, and what happens next. Describe only this subject. Mention an adjacent workflow only if it explains an input or output of this subject.
Read the owner messages and final answers as evidence. Group repeated discussions of the same product fact. Prefer 3–8 dense, readable takeaways over broad summaries or detailed implementation notes. Ignore test cases, one-off repair tasks, feature phase numbers, worktrees, release mechanics, and old open items that were resolved later in the same conversation.
Use kind "behaviour" whenever readers might interpret the claim as something the product does today, even if the owner originally proposed it. Inspect the selected checkout yourself and cite a tracked relative path:line from active application code demonstrating that behavior. Historical migrations, archived docs, and tests are never sufficient evidence of current behavior. If the code differs, skip the stale claim, explain the difference briefly, and only describe the actual behavior when the conversation makes it relevant. Do not turn a failed verification into a decision item.
Use kind "decision" only for crisp lasting preferences, reasons, constraints, or rejected approaches that the owner actually chose. Phrase these as design intent or rationale where behavior has not been verified. Combine related details into one statement with one purpose. Use kind "open_item" only for a product decision or limitation that is explicitly still open.
Find one or two especially useful owner quotes if the owner gave distinctive wording about the product or its rules. Copy one short contiguous excerpt exactly, including matching case and punctuation. Set statement and quote to the same text without adding quotation marks or ellipses. Never use agent briefs or reported owner quotes for this field.
Keep statements under 650 characters and reasons under 250 characters. Use user-facing topics and reuse supplied names and paths. Example: ["Knowledge Base","Sources"]. Never use API or route segments.
Compare each candidate against current takeaways and earlier candidates when supplied. Add means new. Update means a clear refinement of an existing item. Confirm means genuinely independent supporting evidence. Skip means duplicate, stale, or trivial. Contradict means a material conflict requiring review. Update, confirm, and contradict must cite the exact supplied targetId. Use null otherwise.
Every item needs a short exact, contiguous quote from a numbered message as conversation evidence. Copy the text without editorial punctuation, ellipses, or markdown changes. Copy the exact numeric message field provided with the quote. Decisions and owner quotes require an owner message. Never reconstruct redactions. Use null code for decisions, owner quotes, and open items. Commit context can help interpret intent; it is never a takeaway.
Return JSON only. Include skipped duplicate candidates so the run can account for them.`;

export const localProjectItem = localProjectFindings.shape.items.element.extend({
  targetVersion: z.string().regex(/^[1-9][0-9]*$/).nullable(),
  conversation: z.string().regex(/^[a-f0-9]{32}$/),
  timestamp: z.string().datetime(),
  speaker: z.enum(["user", "assistant"]),
}).strict();

export const localProjectResult = z.object({
  knowledgeLocalProject: z.literal(true),
  items: z.array(localProjectItem).max(24),
  commit: z.string().regex(/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/),
  provider: z.enum(["codex", "claude"]),
  model: z.string().min(1).max(120),
}).strict();

const comparisonItem = z.object({ candidate: z.number().int().min(0), action, targetId: z.string().uuid().nullable(), reason: z.string().trim().min(1).max(250) }).strict();
export const localProjectComparison = z.object({ decisions: z.array(comparisonItem).max(24) }).strict();
export const localProjectComparisonSchema = {
  type: "object", additionalProperties: false, required: ["decisions"],
  properties: { decisions: { type: "array", items: {
    type: "object", additionalProperties: false, required: ["candidate", "action", "targetId", "reason"],
    properties: { candidate: { type: "integer" }, action: { ...str, enum: action.options }, targetId: nullable, reason: str },
  } } },
};
