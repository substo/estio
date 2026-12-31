import {z} from "zod";

// Positions are local T3 message positions. They are never derived from run counts.
const line=z.string().min(1).max(320).regex(/^[^\x00-\x1f\x7f]+$/);
const citation={position:z.number().int().nonnegative(),text:line};
const finding=z.object(citation).strict();
// Evidence only. A model cannot create or approve a Product record.
// Keep pages relative to the project. Routes can only be opened after
// independent resolution in the build's source graph.
const label=z.string().trim().min(1).max(100).regex(/^[^\x00-\x1f\x7f<>]+$/);
const route=z.string().max(180).regex(/^\/(?:[A-Za-z0-9_\[\]-]+(?:\/[A-Za-z0-9_\[\]-]+)*)?$/);
export const outcomeSchema=z.object({
  featureId:z.string().regex(/^pilot-20261220-[a-z0-9-]{1,90}$/).nullable(),
  area:label,feature:label,topic:label,screens:z.array(label).max(4).optional(),pages:z.array(route).max(4),
  edition:z.enum(["estio","substo","both","unknown"]),
  status:z.enum(["idea","planned","implemented","deployed","uncertain"]),
  summary:z.string().trim().min(1).max(1000).regex(/^[^\x00-\x1f\x7f]+$/),
  position:citation.position,
  // A concrete choice (e.g. a provider), and explicitly retired choices.
  // Never infer supersession from the order the analysis jobs finished.
  value:label.nullable(),replaces:z.array(label).max(4)
}).strict();
export type ExtractedOutcome=z.infer<typeof outcomeSchema>;
export const threadBrief=z.object({
  intent:finding,
  decisions:z.array(finding.extend({reason:line.nullable()})).max(12),
  stages:z.array(finding).max(10),
  open:z.array(finding).max(6),
  outcomes:z.array(outcomeSchema).max(8).optional()
}).strict();
export type ThreadBrief=z.infer<typeof threadBrief>;
// Timestamps come from T3 metadata. They are never model output.
export const messageDates=z.array(z.object({
  position:z.number().int().nonnegative(),at:z.string().datetime({offset:true})
}).strict()).max(31).optional();
export const threadKnowledge=threadBrief.extend({
  messageDates,
  updated:z.string().datetime({offset:true}), analyzed:z.string().datetime(),
  runs:z.number().int().positive(),messages:z.number().int().positive(), ownerMessages:z.number().int().nonnegative(),agentBrief:z.literal(true).optional(),
  partial:z.boolean(),model:z.literal("gpt-6.2-sol")
}).refine(k=>k.ownerMessages<=k.messages && (!!k.ownerMessages || (k.agentBrief && !k.decisions.length)));
export type ThreadKnowledge=z.infer<typeof threadKnowledge>;
