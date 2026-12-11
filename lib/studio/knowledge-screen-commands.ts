import { z } from "zod";
import { StudioCommandError } from "./command-error";
import { KNOWLEDGE_LENSES } from "./knowledge-base-policy";
import { isKnowledgeId } from "./knowledge-policy";

const id = z.string().refine(isKnowledgeId).transform(value => value.toLowerCase());
const topicName = z.string().trim().min(1).max(120).regex(/^[^\x00-\x1f\x7f]+$/);
const base = z.object({ requestId: id });

export const subjectCommand = z.discriminatedUnion("action", [
  base.extend({ action: z.literal("create"), name: topicName, template: z.enum(["platform", "product", "market", "blank"]) }),
  base.extend({ action: z.literal("renameSubject"), subjectId: id, name: topicName }),
  base.extend({ action: z.literal("renameTopic"), topicId: id, name: topicName }),
  base.extend({ action: z.literal("move"), topicId: id, parentId: id }),
  base.extend({ action: z.literal("merge"), topicId: id, intoId: id }),
  base.extend({ action: z.literal("ourBusiness"), subjectId: id.nullable() }),
  base.extend({ action: z.literal("refresh"), topicId: id }),
  base.extend({ action: z.literal("editBrief"), topicId: id, layers: z.object({
    headline: z.string().trim().min(1).max(120).regex(/^[^\r\n]+$/),
    summary: z.string().trim().min(1).max(600).regex(/^[^\r\n]+$/),
    brief: z.string().trim().min(1).max(12500),
  }).nullable() }),
]);
export type SubjectCommand = z.input<typeof subjectCommand>;

const edits = z.object({
  statement: z.string().trim().min(1).max(4000).optional(),
  lens: z.enum(KNOWLEDGE_LENSES).optional(),
  topicPath: z.array(topicName).max(8).optional(),
  winner: z.enum(["target", "proposed"]).optional(),
}).strict();

export const updateCommand = z.discriminatedUnion("action", [
  base.extend({ action: z.literal("apply"), updateId: id, edits: edits.optional() }),
  base.extend({ action: z.literal("dismiss"), updateId: id }),
  base.extend({ action: z.literal("undo"), updateId: id }),
  z.object({ action: z.literal("bulkApply"), items: z.array(base.extend({ updateId: id })).min(1).max(25) }),
  z.object({ action: z.literal("bulkDismiss"), items: z.array(base.extend({ updateId: id })).min(1).max(25) }),
  z.object({ action: z.literal("bulkUndo"), items: z.array(base.extend({ updateId: id })).min(1).max(25) }),
]);
export type UpdateCommand = z.input<typeof updateCommand>;
export const sourceApprovalCommand = base.extend({ subjectId: id, watchId: id });
export type SourceApprovalCommand = z.input<typeof sourceApprovalCommand>;

export function parseScreenCommand<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new StudioCommandError("Check the Knowledge fields and try again.");
  return result.data;
}

export type ScreenActionResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number };
