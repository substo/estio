import { z } from "zod";
import { featureId } from "./contract";
import { pageFeatureLimit } from "./product-identity-api";
import { readReviewNoteRequest } from "./review-history-api";
import { isLibraryReviewProse } from "./review-note";
import { reviewNoteFeatureChoices } from "./review-note-features-api";

const eventId = readReviewNoteRequest.shape.eventId;
const revision = z.number().int().positive().max(2147483647);
const recordedAt = z.string().datetime({ precision: 3 });
const target = z.object({ id: featureId, revision }).strict();
const prose = z.string().refine(isLibraryReviewProse);
const disposition = z.enum(["idea", "request", "undecided"]);
const expectedRevision = z.number().int().nonnegative().max(2147483646);
const changeId = eventId;

// Storage adds the server's evidence digest. It never accepts a client snapshot.
export const associationCommand = z.object({
  changeId, expectedRevision, target: target.nullable(), disposition, reason: prose.optional(), outcome: prose.optional(),
}).strict();
// Base64url of the server-issued nonce, tag, digest and freshness hash. Keep it opaque.
const reference = { changeId, expectedRevision, reviewRef: z.string().length(180).regex(/^[A-Za-z0-9_-]+$/) };
const file = z.object({ ...reference, action: z.literal("file"), target }).strict();
const unfile = z.object({ ...reference, action: z.literal("unfile"), target: z.null() }).strict();
const option = z.discriminatedUnion("action", [file, unfile]);
const confirmation = { eventId, disposition, reason: prose.optional(), outcome: prose.optional() };
const write = z.discriminatedUnion("action", [file.extend(confirmation), unfile.extend(confirmation)]);
const history = z.object({ action: z.literal("history"), eventId, beforeRevision: revision.optional() }).strict();
export const associationRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("review"), eventId, compare: z.literal(true).optional() }).strict(), history, ...write.options,
]);
export type LibraryAssociationRequest = z.infer<typeof associationRequest>;
export type LibraryAssociationCommand = z.infer<typeof write>;

const item = z.object({
  revision, recordedAt, target: target.nullable(), disposition, reason: prose.nullable(), outcome: prose.nullable(),
}).strict();
const review = z.object({
  status: z.literal("review"), eventId, current: item.nullable(), choices: reviewNoteFeatureChoices,
  comparison: z.enum(["matched", "stale", "unknown"]).optional(),
  options: z.array(option).max(pageFeatureLimit + 1),
}).strict().refine(({ eventId, current, choices, options, comparison }) => {
  if (choices.eventId !== eventId) return false;
  if (comparison) {
    const saved = current?.target;
    if (!saved || (comparison === "unknown") !== !options.length) return false;
    if (comparison === "matched" && !choices.candidates.some(c =>
      c.id === saved.id && c.revision === saved.revision)) return false;
  }
  // Even a complete display can lack verifiable write evidence.
  if (!options.length) return true;
  const { candidates } = choices;
  if (choices.partial || options.length !== candidates.length + 1 ||
      new Set(options.map(o => o.changeId)).size !== options.length ||
      new Set(options.map(o => o.reviewRef)).size !== options.length) return false;
  return options.every((o, i) => o.expectedRevision === (current?.revision ?? 0) &&
    (i === candidates.length ? o.action === "unfile" :
      o.action === "file" && o.target.id === candidates[i].id && o.target.revision === candidates[i].revision));
});
export type LibraryAssociationReview = z.infer<typeof review>;

export const associationHistoryLimit = 20;
const page = z.object({
  status: z.literal("history"), eventId, items: z.array(item).max(associationHistoryLimit), beforeRevision: revision.nullable(),
}).strict().refine(({ items, beforeRevision }) => {
  const first = items[0]?.revision ?? 0;
  const last = items.at(-1)?.revision ?? 0;
  return items.length === Math.min(first, associationHistoryLimit) &&
    items.every((row, i) => row.revision === first - i) && beforeRevision === (last > 1 ? last : null);
});
const receipt = z.object({ status: z.literal("saved"), eventId, changeId, revision, recordedAt }).strict();

// Server output allowlist. Browser callers must also bind each result to the pending operation below.
export const associationSuccess = z.union([review, page, receipt]).nullable();
export const associationDisabled = z.object({ error: z.literal("Review note filing disabled") }).strict();

export function associationReviewFor(id: string, minimumRevision = 0) {
  return review.refine(value => value.eventId === id && (value.current?.revision ?? 0) >= minimumRevision).nullable();
}

export function associationCommandFor(snapshot: LibraryAssociationReview) {
  return write.refine(input => input.eventId === snapshot.eventId && snapshot.options.some(o =>
    o.changeId === input.changeId && o.reviewRef === input.reviewRef && o.expectedRevision === input.expectedRevision &&
    o.action === input.action && o.target?.id === input.target?.id && o.target?.revision === input.target?.revision));
}

export function associationHistoryFor(snapshot: LibraryAssociationReview, beforeRevision?: number) {
  const head = snapshot.current?.revision ?? 0;
  return page.refine(value => {
    if (value.eventId !== snapshot.eventId) return false;
    const [first] = value.items;
    if (beforeRevision !== undefined) {
      return beforeRevision > 1 && beforeRevision <= head && first?.revision === beforeRevision - 1;
    }
    // A concurrent correction requires a fresh review, never a mixed first page.
    const current = snapshot.current;
    return current === null ? !first : first?.revision === head && first.recordedAt === current.recordedAt &&
      first.target?.id === current.target?.id && first.target?.revision === current.target?.revision &&
      first.disposition === current.disposition && first.reason === current.reason && first.outcome === current.outcome;
  }).nullable();
}

export function associationReceiptFor(command: LibraryAssociationCommand) {
  return receipt.refine(value => value.eventId === command.eventId && value.changeId === command.changeId &&
    value.revision === command.expectedRevision + 1).nullable();
}
