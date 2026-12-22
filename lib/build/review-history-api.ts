import { z } from "zod";
import { isPlacementKey } from "./library-pin-resolution";
import { isLibraryReviewEventId, isLibraryReviewProse, savedLibraryReviewSelection } from "./review-note";

const eventId = z.string().refine(isLibraryReviewEventId);
const recordedAt = z.string().datetime({ precision: 3 });
export const recentReviewNotesRequest = z.object({ action: z.literal("recent-review-notes") }).strict();
export const readReviewNoteRequest = z.object({ action: z.literal("read-review-note"), eventId }).strict();
// Only move from a reference the author can still read. The boundary never
// grants access and carries no owner, session or release selector.
export const reviewNotePageRequest = z.object({
  action: z.literal("page-review-notes"),
  direction: z.enum(["older", "newer"]),
  boundary: z.object({ eventId, recordedAt }).strict(),
}).strict();
export type ReviewNotePageRequest = z.infer<typeof reviewNotePageRequest>;
export const unfiledNotesRequest = z.object({
  action: z.literal("unfiled-review-notes"),
  from: reviewNotePageRequest.omit({ action: true }).nullable(),
}).strict();
export type UnfiledNotesRequest = z.infer<typeof unfiledNotesRequest>;
export type ReviewHistoryRequest = z.infer<typeof recentReviewNotesRequest> | z.infer<typeof readReviewNoteRequest> |
  ReviewNotePageRequest | UnfiledNotesRequest;

export const recentReviewNoteLimit = 20;
const referenceFields = z.object({
  eventId, recordedAt, kind: z.enum(["element", "page", "region"]),
  placementKey: z.string().refine(isPlacementKey).nullable(),
}).strict();
const reference = referenceFields.refine(item => (item.kind === "element") === (item.placementKey !== null));

export const recentReviewNotes = z.object({
  items: z.array(reference).max(recentReviewNoteLimit), partial: z.boolean(),
}).strict().refine(({ items, partial }) => {
  if (partial && items.length !== recentReviewNoteLimit) return false;
  if (new Set(items.map(item => item.eventId)).size !== items.length) return false;
  return items.every((item, index) => {
    if (!index) return true;
    const previous = items[index - 1];
    return previous.recordedAt > item.recordedAt ||
      (previous.recordedAt === item.recordedAt && previous.eventId > item.eventId);
  });
});
export type RecentReviewNotes = z.infer<typeof recentReviewNotes>;

export function unfiledNotesFor(request: UnfiledNotesRequest) {
  const { from } = unfiledNotesRequest.parse(request);
  const item = referenceFields.extend({ filingRevision: z.number().int().min(0).max(2147483647) });
  return unfiledNotesRequest.extend({
    items: z.array(item).max(recentReviewNoteLimit), partial: z.boolean(),
  }).refine(result => {
    const items = result.items.map(({ filingRevision, ...row }) => row);
    const page = { items, partial: result.partial };
    if (!from) return !result.from && recentReviewNotes.safeParse(page).success;
    return !!result.from && reviewNotePageFor({ action: "page-review-notes", ...from })
      .safeParse({ ...result.from, page }).success;
  }).nullable();
}

export function reviewNotePageFor(request: ReviewNotePageRequest) {
  const { direction, boundary } = reviewNotePageRequest.parse(request);
  return reviewNotePageRequest.omit({ action: true }).extend({ page: recentReviewNotes })
    .refine(result => result.direction === direction &&
      result.boundary.eventId === boundary.eventId && result.boundary.recordedAt === boundary.recordedAt &&
      result.page.items.length > 0 && result.page.items.every(item => {
        if (item.eventId === boundary.eventId) return false;
        const earlier = item.recordedAt === boundary.recordedAt
          ? item.eventId < boundary.eventId : item.recordedAt < boundary.recordedAt;
        return earlier === (direction === "older");
      })).nullable();
}

// The capture normalizer accepts raw pointer positions. History must already
// contain the saved thousandths. Never silently move a pin while reading it.
const selection = z.unknown().transform((input, ctx) => {
  const saved = savedLibraryReviewSelection(input);
  if (saved) return saved;
  ctx.addIssue({ code: "custom", message: "Invalid saved selection" });
  return z.NEVER;
});

const prose = z.string().refine(isLibraryReviewProse);
export const reviewNoteDetail = z.object({
  eventId, recordedAt, comment: prose, goal: prose.optional(), selection,
  selectionSource: z.literal("reviewer-reported").optional(),
  origin: z.literal("https://estio.co"), edition: z.literal("estio"), environment: z.literal("production"),
  release: z.object({ revision: z.string().regex(/^[0-9a-f]{40}$/), buildId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }).strict(),
}).strict().nullable();
export type ReviewNoteDetail = z.infer<typeof reviewNoteDetail>;
