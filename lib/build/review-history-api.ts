import { z } from "zod";
import { isPlacementKey } from "./library-pin-resolution";
import { isLibraryReviewEventId, isLibraryReviewProse, normalizeLibraryReviewSelection } from "./review-note";

const eventId = z.string().refine(isLibraryReviewEventId);
const recordedAt = z.string().datetime({ precision: 3 });
export const recentReviewNotesRequest = z.object({ action: z.literal("recent-review-notes") }).strict();
export const readReviewNoteRequest = z.object({ action: z.literal("read-review-note"), eventId }).strict();
export type ReviewHistoryRequest = z.infer<typeof recentReviewNotesRequest> | z.infer<typeof readReviewNoteRequest>;

export const recentReviewNoteLimit = 20;
const reference = z.object({
  eventId, recordedAt, kind: z.enum(["element", "page", "region"]),
  placementKey: z.string().refine(isPlacementKey).nullable(),
}).strict().refine(item => (item.kind === "element") === (item.placementKey !== null));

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

// The capture normalizer accepts raw pointer positions. History must already
// contain the saved thousandths. Never silently move a pin while reading it.
const selection = z.unknown().transform((input, ctx) => {
  const saved = normalizeLibraryReviewSelection(input);
  if (saved && saved.kind !== "element") return saved;
  if (saved) {
    const { x, y } = (input as typeof saved).placement.position;
    if (Object.is(saved.placement.position.x, x) && Object.is(saved.placement.position.y, y)) return saved;
  }
  ctx.addIssue({ code: "custom", message: "Invalid saved selection" });
  return z.NEVER;
});

const prose = z.string().refine(isLibraryReviewProse);
export const reviewNoteDetail = z.object({
  eventId, recordedAt, comment: prose, goal: prose.optional(), selection,
  origin: z.literal("https://estio.co"), edition: z.literal("estio"), environment: z.literal("production"),
  release: z.object({ revision: z.string().regex(/^[0-9a-f]{40}$/), buildId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }).strict(),
}).strict().nullable();
export type ReviewNoteDetail = z.infer<typeof reviewNoteDetail>;
