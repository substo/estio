import { z } from "zod";
import { briefingLimits, briefingQuery } from "./briefing-query";
import { id } from "./contract";
import { overviewContext, overviewTarget, validGuidance } from "./product-overview-api";

export const ownerBriefingPreviewRequest = briefingQuery.extend({
  action: z.literal("preview"), selection: overviewTarget.optional(),
});
export type OwnerBriefingPreviewRequest = z.infer<typeof ownerBriefingPreviewRequest>;

const limits = z.object({
  questionCodeUnits: z.literal(briefingLimits.questionCodeUnits), evidenceBytes: z.literal(briefingLimits.evidenceBytes),
}).strict();
export const briefingWorkItem = z.object({
  jobId: id, revision: overviewTarget.shape.revision,
  stage: z.enum(["proposal", "queued", "in-progress", "stopping", "blocked", "awaiting-review"]),
}).strict();
const work = z.object({ items: z.array(briefingWorkItem).max(8) }).strict();
const openWork = z.discriminatedUnion("status", [
  work.extend({ status: z.literal("verified"), reason: z.null() }),
  work.extend({ status: z.literal("unknown"), reason: z.null() }),
  work.extend({ status: z.literal("review"), reason: z.enum(["links", "limit", "withheld"]) }),
]).refine(({ status, items }) => new Set(items.map(i => i.jobId)).size === items.length &&
  (status === "review" || (status === "verified") === (items.length > 0)));

const context = overviewContext.extend({
  match: z.enum(["explicit", "advisory"]), incomplete: z.boolean(), limits, openWork,
});
const resolved = z.discriminatedUnion("status", [
  context.extend({ status: z.literal("found"), match: z.literal("explicit"), reason: z.null() }),
  context.extend({ status: z.literal("advisory"), match: z.literal("advisory"), reason: z.null() }),
  context.extend({ status: z.literal("unknown"), reason: z.literal("no-accepted-memory") }),
  context.extend({ status: z.literal("review"), reason: z.enum(["shared-overlap", "omissions"]) }),
]).refine(r => validGuidance(r) &&
  r.incomplete === (r.status === "review" || r.status === "unknown" || r.openWork.status !== "verified"));

const none = z.object({
  match: z.literal("none"), incomplete: z.literal(true), limits,
  openWork: z.object({ status: z.literal("unknown") }).strict(), release: overviewContext.shape.release,
}).strict();
const unresolved = z.discriminatedUnion("status", [
  none.extend({ status: z.literal("unknown"), reason: z.literal("no-match") }),
  none.extend({ status: z.literal("review"), reason: z.enum(["identity", "ambiguous", "weak"]) }),
  none.extend({ status: z.literal("unavailable"), reason: z.enum(["identity-limit", "history-limit", "link-limit", "search-limit"]) }),
]);

// The caller must also compare the response with the still-current question, edition and selection.
export const ownerBriefingPreview = z.union([unresolved, resolved]);
export type OwnerBriefingPreview = z.infer<typeof ownerBriefingPreview>;
