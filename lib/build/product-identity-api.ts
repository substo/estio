import { z } from "zod";
import { featureId, id, identityAdditions, primaryArea, processId, productName } from "./contract";

// Browser and server use the same normalized approval. JSON escapes can
// represent NUL and lone surrogates even in an otherwise valid UTF-8 body.
const validText = (s: string) => !/[\0\uD800-\uDFFF]/u.test(s);
const subject = {
  app: z.enum(["estio", "substo", "both"]), primaryArea, name: productName.refine(validText),
};
const purpose = z.string().trim().min(1).max(1000).refine(validText);
const change = identityAdditions.extend(subject).strict();
const revision = z.number().int().positive().max(2147483646);
const currentRevision = z.number().int().positive().max(2147483647);
const proposal = z.object({
  ...subject, purpose,
  id: z.string().regex(/^feature-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
  pageId: z.string().regex(/^file-[0-9a-f]{24}$/), pageRevision: currentRevision,
}).strict();

// Keep reads out of the existing browser write/receipt union. A review is
// specific to one proposed creation and cannot be submitted as a command.
export const pageFeatureReviewRequest = proposal.extend({ action: z.literal("review-page-features") });
export type PageFeatureReviewRequest = z.infer<typeof pageFeatureReviewRequest>;
export const pageFeatureLimit = 12;
const reviewedText = (limit: number) => z.string().min(1).max(limit).refine(s => validText(s) && s === s.trim());
const candidate = z.object({
  ...subject, name: reviewedText(160), purpose: reviewedText(4000),
  id: featureId, revision: currentRevision, edgeId: id,
}).strict();
export const pageFeatureReview = z.object({
  proposal: proposal.extend({ name: reviewedText(160), purpose: reviewedText(1000) }),
  features: z.array(candidate).min(1).max(pageFeatureLimit),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
}).strict().refine(({ proposal, features }) =>
  new Set(features.map(f => f.edgeId)).size === features.length &&
  features.every((f, i) => f.id !== proposal.id && (!i || features[i - 1].id < f.id) &&
    (proposal.app === "both" || f.app === "both" || proposal.app === f.app)))
  .refine(review => new TextEncoder().encode(JSON.stringify(review)).byteLength <= 32 * 1024);
export type PageFeatureReview = z.infer<typeof pageFeatureReview>;

export const ownerIdentityRequest = z.discriminatedUnion("action", [
  proposal.extend({
    action: z.literal("create-feature-from-page"),
    distinctPurpose: z.object({ confirmation: z.literal("different-purpose"), review: pageFeatureReview }).strict().optional(),
  }),
  change.extend({ action: z.literal("confirm-feature"), id: featureId, revision }),
  change.extend({ action: z.literal("assign-process"), id: processId, revision: z.literal(0), purpose }),
  change.extend({ action: z.literal("edit-process"), id: processId, revision }),
]).refine(c => c.action === "create-feature-from-page" || (c.aliases.every(validText) &&
  c.priorKeys.every(key => key.startsWith(c.action === "confirm-feature" ? "area:" : "process:"))));
export type OwnerIdentityRequest = z.input<typeof ownerIdentityRequest>;
export const ownerIdentityOperation = z.union([ownerIdentityRequest, pageFeatureReviewRequest]);

export const ownerIdentityReceipt = z.object({
  id: z.union([featureId, processId]), revision: currentRevision,
}).strict();
export type OwnerIdentityReceipt = z.infer<typeof ownerIdentityReceipt>;
