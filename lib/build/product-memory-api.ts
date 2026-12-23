import { z } from "zod";
import { featureId, id, processId } from "./contract";
import type { OwnerBriefingPreviewRequest } from "./briefing-preview-api";
import type { FeatureCommentsRequest, FeatureIdeasRequest } from "./feature-comments-api";
import type { PendingDecisionsRequest } from "./pending-decisions-api";
import type { OwnerDiscussionsRequest } from "./subject-discussions-api";
import type { OwnerOverviewRequest } from "./product-overview-api";
import { publicationEdition } from "./publication-summary-api";
import type { ReviewHistoryRequest } from "./review-history-api";
import type { ReviewNoteFeaturesRequest } from "./review-note-features-api";
import type { RoutingPreviewRequest } from "./routing-owner-preview-api";
import type { RoutingStatusRequest } from "./routing-owner-status-api";
import type { ownerMemoryCommand } from "./product-memory-store";

const revision = z.number().int().positive().max(2147483647);
const position = z.number().int().positive().safe();
const scope = z.object({ nodeRevision: revision, app: z.enum(["both", "estio", "substo"]) }).strict();
export const ownerMemoryTarget = z.discriminatedUnion("kind", [
  scope.extend({ kind: z.literal("feature"), subjectId: featureId }),
  scope.extend({ kind: z.literal("process"), subjectId: processId }),
]);
export type OwnerMemoryTarget = z.infer<typeof ownerMemoryTarget>;
export const publicationOwnerRequest = z.object({
  action: z.literal("publication-summary"), edition: publicationEdition,
}).strict();
export type OwnerMemoryRequest =
  | z.infer<typeof publicationOwnerRequest>
  | OwnerBriefingPreviewRequest
  | FeatureCommentsRequest
  | FeatureIdeasRequest
  | OwnerOverviewRequest
  | OwnerDiscussionsRequest
  | PendingDecisionsRequest
  | ReviewHistoryRequest
  | ReviewNoteFeaturesRequest
  | RoutingPreviewRequest
  | RoutingStatusRequest
  | { action: "read"; target: OwnerMemoryTarget; afterPosition?: number }
  | { action: "write"; target: OwnerMemoryTarget; command: z.input<typeof ownerMemoryCommand> };

// Preserve whitespace. Reject blank or unrepresentable PostgreSQL text.
export const ownerMemoryProse = z.string().max(4000).refine(s => !!s.trim() && !/[\0\uD800-\uDFFF]/u.test(s));
const receipt = z.object({ recordId: id, eventId: id, revision, at: z.string().datetime({ precision: 3 }) }).strict();
export const ownerMemoryReceipt = receipt.extend({ duplicate: z.boolean() });
export type OwnerMemoryReceipt = z.infer<typeof ownerMemoryReceipt>;

const item = receipt.extend({
  position, action: z.enum(["record", "draft", "edit", "accept", "dismiss", "supersede"]),
  kind: z.enum(["feedback", "decision", "goal"]), status: z.enum(["recorded", "draft", "accepted", "dismissed"]),
  text: ownerMemoryProse, reason: ownerMemoryProse,
  feedback: z.object({ recordId: id, revision: z.literal(1) }).strict().nullable(),
  head: z.boolean(), activeRevision: revision.nullable(), current: z.boolean(),
});
export const ownerMemoryPage = z.object({
  target: ownerMemoryTarget, items: z.array(item).max(20), related: z.array(item).max(60), nextPosition: position.nullable(),
}).strict();
export type OwnerMemoryPage = z.infer<typeof ownerMemoryPage>;
