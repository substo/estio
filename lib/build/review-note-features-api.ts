import { z } from "zod";
import { featureId } from "./contract";
import { pageFeatureLimit } from "./product-identity-api";
import { readReviewNoteRequest } from "./review-history-api";

export const reviewNoteFeaturesRequest = readReviewNoteRequest.extend({ action: z.literal("suggest-review-note-features") });
export type ReviewNoteFeaturesRequest = z.infer<typeof reviewNoteFeaturesRequest>;

const label = (max: number) => z.string().min(1).max(max).refine(s => s === s.trim() && !/[\0\uD800-\uDFFF]/u.test(s));
const candidate = z.object({
  id: featureId, revision: z.number().int().positive().max(2147483647), app: z.enum(["estio", "both"]),
  name: label(160), purpose: label(4000), link: z.enum(["owner-described", "verified"]),
  match: z.enum(["name", "alias", "weak-name", "weak-alias", "none"]),
  placement: z.enum(["consistent", "conflict", "unknown"]),
}).strict();

export const reviewNoteFeaturesByteLimit = 32 * 1024;
export const reviewNoteFeatureChoices = z.object({
  eventId: reviewNoteFeaturesRequest.shape.eventId,
  status: z.enum(["suggestion", "choose", "review"]),
  reason: z.enum(["linked-name", "linked-alias", "multiple-features", "page-or-region", "placement-uncertain",
    "weak-text", "competing-actions", "changed-revision", "library-unavailable", "incomplete-links", "limit", "no-feature"]),
  partial: z.boolean(), candidates: z.array(candidate).max(pageFeatureLimit),
}).strict().refine(value => {
  const { candidates, status, reason, partial } = value;
  if (new TextEncoder().encode(JSON.stringify(value)).byteLength > reviewNoteFeaturesByteLimit ||
      candidates.some((item, i) => i > 0 && candidates[i - 1].id >= item.id)) return false;
  const [first] = candidates;
  // Validate the reported evidence without interpreting labels or ranking choices.
  switch (reason) {
    case "linked-name":
    case "linked-alias":
      return status === "suggestion" && !partial && candidates.length === 1 &&
        first.placement === "consistent" && reason === `linked-${first.match}`;
    case "multiple-features": return status === "choose" && !partial && candidates.length > 1;
    case "incomplete-links": return status === "review" && partial && candidates.length < pageFeatureLimit;
    case "library-unavailable":
    case "limit": return status === "review" && partial && !candidates.length;
    case "no-feature": return status === "review" && !partial && !candidates.length;
    case "changed-revision":
    case "page-or-region": return status === "review" && !partial && candidates.length > 0;
    default: return status === "review" && !partial && candidates.length === 1;
  }
});
export type ReviewNoteFeatures = z.infer<typeof reviewNoteFeatureChoices>;

export function reviewNoteFeaturesFor(eventId: string) {
  return reviewNoteFeatureChoices.refine(value => value.eventId === eventId).nullable();
}
