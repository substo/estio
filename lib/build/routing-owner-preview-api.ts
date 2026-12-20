import { z } from "zod";
import { readReviewNoteRequest } from "./review-history-api";
import { routingDelivery } from "./routing-owner-status-api";

// Zero means the owner saw no filing yet. Never silently follow a correction.
const revision = z.number().int().nonnegative().max(2147483647);
export const routingPreviewRequest = readReviewNoteRequest.extend({
  action: z.literal("preview-review-note-routing"), classificationRevision: revision,
});
export type RoutingPreviewRequest = z.infer<typeof routingPreviewRequest>;

// The POST has no independent history or inspection issuer. Even a malformed
// success response must not present a suggestion with unknown delivery.
const advice = z.enum([
  "unfiled", "removed", "review-filing", "idea", "disposition", "delivery",
  "incomplete", "stale", "conflicting",
]);
export type RoutingAdvice = z.infer<typeof advice> | "destination" | "offline" | "planning" | "blocked"
  | "outcome" | "conversation" | "suggest" | "wait" | "plan";

const preview = z.object({
  eventId: readReviewNoteRequest.shape.eventId, classificationRevision: revision, delivery: routingDelivery, advice,
}).strict().refine(({ classificationRevision, delivery, advice }) => {
  if (delivery.state !== "unknown") {
    return advice === "delivery" && (delivery.relation === "current"
      ? delivery.classificationRevision === classificationRevision
      : delivery.classificationRevision < classificationRevision);
  }
  if (delivery.reason === "inconsistent") return advice === "delivery";
  return advice !== "delivery" && (classificationRevision === 0) === (advice === "unfiled");
});
export type OwnerRoutingPreview = z.infer<typeof preview>;

export function routingPreviewFor(eventId: string, classificationRevision: number) {
  return preview.refine(value => value.eventId === eventId && value.classificationRevision === classificationRevision).nullable();
}

// No discussion references, links, explanations or other free text on the wire.
// Show describeRoutingDelivery separately, including for an earlier filing.
const explanations: Record<RoutingAdvice, string> = {
  unfiled: "Which feature does this comment concern?",
  removed: "You removed the filing. Choose a feature before checking for a discussion.",
  "review-filing": "The feature comparison changed or could not be verified. Review the filing.",
  idea: "You filed this as an idea. It requests no work.",
  disposition: "Is this an idea or a request for a change?",
  delivery: "Check the delivery evidence first. A correction cannot cancel an earlier attempt.",
  incomplete: "DearBuild cannot verify all open work or which discussion matches the requested result.",
  stale: "The discussion or its work changed. Review the current filing and check again.",
  conflicting: "The discussion and work records disagree. Check their links before choosing a discussion.",
  destination: "DearBuild could not verify the discussion.",
  offline: "The worker is offline. Check again when it reconnects.",
  planning: "No discussion matches. Permission for a new planning discussion is missing.",
  blocked: "The matching discussion has a question or work that needs attention.",
  outcome: "What result do you want from this change?",
  conversation: "More than one discussion matches. Which discussion do you mean?",
  suggest: "One open discussion matches the feature, edition and intended result.",
  wait: "The discussion for this feature and intended result is busy. Check again later.",
  plan: "No open discussion matches the request. Consider a new planning discussion.",
};

export function describeRoutingPreview({ advice }: { advice: RoutingAdvice }) {
  return explanations[advice];
}
