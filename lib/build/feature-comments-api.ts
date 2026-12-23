import { z } from "zod";
import { featureId } from "./contract";
import { readReviewNoteRequest } from "./review-history-api";
import { talkSubject } from "./talk-subject";

const target = talkSubject.extend({ id: featureId, app: z.literal("estio") });
// Omitted keeps the original response. Null starts a paged read. Never take
// an offset, event ID, date or authority from the client as a page boundary.
const cursor = z.string().length(118).regex(/^[A-Za-z0-9_-]{117}[AQgw]$/).nullable();
export const featureCommentsRequest = z.object({
  action: z.literal("feature-comments"), target, after: cursor.optional(),
}).strict();
export type FeatureCommentsRequest = z.infer<typeof featureCommentsRequest>;

export const featureIdeasRequest = featureCommentsRequest.extend({ action: z.literal("feature-ideas"), after: cursor });
export type FeatureIdeasRequest = z.infer<typeof featureIdeasRequest>;

export const featureCommentLimit = 20;
export const featureCommentReference = z.object({
  eventId: readReviewNoteRequest.shape.eventId, recordedAt: z.string().datetime({ precision: 3 }),
  classificationRevision: target.shape.revision, featureRevision: target.shape.revision,
  disposition: z.enum(["idea", "request", "undecided"]),
  // Even an identical Product revision cannot establish that the comparison still matches.
  relation: z.enum(["historical", "review"]),
}).strict();

const list = z.object({
  target, status: z.enum(["filed", "unknown"]), items: z.array(featureCommentReference).max(featureCommentLimit),
}).strict();

function ordered({ target, status, items }: z.infer<typeof list>) {
  if ((status === "filed") !== !!items.length || new Set(items.map(i => i.eventId)).size !== items.length) return false;
  return items.every((item, i) => {
    const previous = items[i - 1];
    return (item.relation === "historical" ? item.featureRevision < target.revision : item.featureRevision === target.revision) &&
      (!previous || previous.recordedAt > item.recordedAt ||
        (previous.recordedAt === item.recordedAt && previous.eventId > item.eventId));
  });
}

const index = list.extend({ partial: z.boolean() }).refine(ordered);
export type FeatureComments = z.infer<typeof index>;

function matches(selection: FeatureCommentsRequest["target"]) {
  const { id, revision, app } = target.parse(selection);
  return (value: z.infer<typeof list>) =>
    value.target.id === id && value.target.revision === revision && value.target.app === app;
}

export function featureCommentsFor(selection: FeatureCommentsRequest["target"]) {
  return index.refine(matches(selection));
}

const page = list.extend({ after: cursor, next: cursor, incomplete: z.boolean(), ideasOnly: z.literal(true).optional() })
  .refine(ordered)
  .refine(({ ideasOnly, items }) => !ideasOnly || items.every(item => item.disposition === "idea"))
  .refine(({ items, incomplete, after, next }) =>
    (!incomplete || items.length < featureCommentLimit) &&
    (next === null || (next !== after && (incomplete || items.length === featureCommentLimit))));
export type FeatureCommentPage = z.infer<typeof page>;

// Replay the same incoming cursor on selection. A changed or displaced row
// requires a fresh choice, even if it is still filed under this feature.
export function featureCommentPageFor(selection: FeatureCommentsRequest["target"], after: string | null,
  selected?: FeatureComments["items"][number], ideasOnly = false) {
  const expected = cursor.parse(after);
  const row = selected && featureCommentReference.parse(selected);
  return page.refine(matches(selection)).refine(value => !!value.ideasOnly === ideasOnly && value.after === expected && (!row ||
    value.items.some(item => item.eventId === row.eventId && item.recordedAt === row.recordedAt &&
      item.classificationRevision === row.classificationRevision && item.featureRevision === row.featureRevision &&
      item.disposition === row.disposition && item.relation === row.relation)));
}
