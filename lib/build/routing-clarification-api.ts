import { featureId } from "./contract";
import { z } from "zod";
import { describeRoutingPreview, routingPreviewRequest, type RoutingAdvice } from "./routing-owner-preview-api";

// Render the owner's line as plain text.
export const purposeLine = z.string().min(1).max(160).refine(text =>
  text.trim() === text && !/[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u.test(text));
export const clarificationAnswer = z.object({ choice: z.string().uuid() }).strict();
export const clarificationLimit = 8;
export const routingOffer = z.object({
  advice: z.literal("suggest"), purpose: purposeLine, confirmation: z.string().uuid(),
}).strict();
export const confirmReference = z.object({
  action: z.literal("confirm-reference"), confirmation: z.string().uuid(),
}).strict();
const options = z.array(clarificationAnswer.extend({ purpose: purposeLine })).min(1).max(clarificationLimit)
  .refine(rows => new Set(rows.map(r => r.choice)).size === rows.length &&
    new Set(rows.map(r => r.purpose.normalize())).size === rows.length);

export const planningOffer = z.object({
  advice: z.literal("plan"), offer: z.string().uuid(),
  classificationRevision: z.number().int().positive().safe(),
  product: z.object({ id: featureId, revision: z.number().int().positive().max(2147483647) }).strict(),
}).strict();
export type PlanningOffer = z.infer<typeof planningOffer>;
export const filingPlan = planningOffer.pick({classificationRevision:true,product:true}).extend({
  kind:z.literal("filing-plan"),threadId:z.string().uuid(),turnId:z.string().uuid(),
});

export const routingClarification = z.union([
  planningOffer,
  z.object({advice:z.literal("deferred"),id:z.string().uuid(),until:z.number().int().positive().safe().max(8640000000000000),
    revision:z.number().int().positive().safe()}).strict(),
  z.object({ advice:z.literal("wait"), purpose:purposeLine, recheck:z.string().uuid().optional(), reservation:z.string().uuid().optional() }).strict(),
  z.object({ advice: z.literal("outcome"), choices: options }).strict(),
  z.object({ advice: z.enum(["suggest", "blocked"]), purpose: purposeLine }).strict(),
  z.object({ advice: z.enum([
    "unfiled", "removed", "review-filing", "idea", "disposition", "delivery", "incomplete",
    "stale", "conflicting", "destination", "offline", "history-unknown", "purpose-unknown", "stale-choice",
  ]) }).strict(),
]);
export type RoutingClarification = z.infer<typeof routingClarification>;

export function describeClarification({ advice }: {advice:RoutingClarification["advice"]|RoutingAdvice}) {
  switch (advice) {
    case "deferred": return "A reference is waiting for the selected discussion. Delivery is not confirmed.";
    case "plan": return "No open discussion matches this request. You can ask for a new plan.";
    case "history-unknown": return "DearBuild cannot verify whether this comment was sent before.";
    case "purpose-unknown": return "Each open discussion needs a distinct purpose confirmed by you.";
    case "stale-choice": return "This choice expired or the comparison changed. Check the discussion purposes again.";
    case "outcome": return "Which result do you want?";
    default: return describeRoutingPreview({ advice });
  }
}

// The association endpoint requires both this marker and an exact routing body.
// A missing marker cannot turn an ordinary filing request into a confirmation.
export const routingHeader = "x-dearbuild-routing";
export const routingCommand = z.discriminatedUnion("operation", [
  z.object({operation:z.literal("find-plan"), input:routingPreviewRequest}).strict(),
  z.object({operation:z.literal("compare"), input:routingPreviewRequest}).strict(),
  z.object({operation:z.literal("choose"), input:routingPreviewRequest, answer:clarificationAnswer}).strict(),
  z.object({operation:z.literal("defer"), input:routingPreviewRequest, answer:z.object({reservation:z.string().uuid()}).strict()}).strict(),
  z.object({operation:z.literal("cancel-wait"), input:routingPreviewRequest, id:z.string().uuid()}).strict(),
  z.object({operation:z.literal("confirm"), input:routingPreviewRequest, answer:confirmReference}).strict(),
  z.object({operation:z.literal("recover"), eventId:routingPreviewRequest.shape.eventId}).strict(),
]);
export type RoutingCommand = z.infer<typeof routingCommand>;
export const routingResponse = z.union([
  filingPlan,
  routingClarification, routingOffer, z.enum(["changed","busy","queued","held","uncertain","confirmed","rejected","cancelled"]),
]).nullable();
