import { z } from "zod";
import { featureId } from "./contract";
import { readReviewNoteRequest } from "./review-history-api";
import { talkSubject } from "./talk-subject";

const target = talkSubject.extend({ id: featureId, app: z.literal("estio") });
export const featureCommentsRequest = z.object({ action: z.literal("feature-comments"), target }).strict();
export type FeatureCommentsRequest = z.infer<typeof featureCommentsRequest>;

export const featureCommentLimit = 20;
const reference = z.object({
  eventId: readReviewNoteRequest.shape.eventId, recordedAt: z.string().datetime({ precision: 3 }),
  classificationRevision: target.shape.revision, featureRevision: target.shape.revision,
  disposition: z.enum(["idea", "request", "undecided"]),
  // Even an identical Product revision cannot establish that the comparison still matches.
  relation: z.enum(["historical", "review"]),
}).strict();

const index = z.object({
  target, status: z.enum(["filed", "unknown"]), partial: z.boolean(),
  items: z.array(reference).max(featureCommentLimit),
}).strict().refine(({ target, status, items }) => {
  if ((status === "filed") !== !!items.length || new Set(items.map(i => i.eventId)).size !== items.length) return false;
  return items.every((item, i) => {
    const previous = items[i - 1];
    return (item.relation === "historical" ? item.featureRevision < target.revision : item.featureRevision === target.revision) &&
      (!previous || previous.recordedAt > item.recordedAt ||
        (previous.recordedAt === item.recordedAt && previous.eventId > item.eventId));
  });
});
export type FeatureComments = z.infer<typeof index>;

export function featureCommentsFor(selection: FeatureCommentsRequest["target"]) {
  const { id, revision, app } = target.parse(selection);
  return index.refine(value => value.target.id === id && value.target.revision === revision && value.target.app === app);
}
