import {z} from "zod";

// Positions are local T3 message positions. They are never derived from run counts.
const line=z.string().min(1).max(320).regex(/^[^\x00-\x1f\x7f]+$/);
const citation={position:z.number().int().nonnegative(),text:line};
const finding=z.object(citation).strict();
export const threadBrief=z.object({
  intent:finding,
  decisions:z.array(finding.extend({reason:line.nullable()})).max(12),
  stages:z.array(finding).max(10),
  open:z.array(finding).max(6)
}).strict();
export type ThreadBrief=z.infer<typeof threadBrief>;
// Timestamps come from T3 metadata. They are never model output.
export const messageDates=z.array(z.object({
  position:z.number().int().nonnegative(),at:z.string().datetime({offset:true})
}).strict()).max(23).optional();
export const threadKnowledge=threadBrief.extend({
  messageDates,
  updated:z.string().datetime({offset:true}), analyzed:z.string().datetime(),
  runs:z.number().int().positive(),messages:z.number().int().positive(), ownerMessages:z.number().int().positive(),
  partial:z.boolean(),model:z.literal("gpt-6.2-sol")
}).refine(k=>k.ownerMessages<=k.messages);
export type ThreadKnowledge=z.infer<typeof threadKnowledge>;
