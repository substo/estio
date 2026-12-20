import { z } from "zod";
import { featureId } from "./contract";
import { isLibraryReviewEventId, isLibraryReviewProse } from "./review-note";

const uuid = z.string().refine(isLibraryReviewEventId);
const revision = z.number().int().positive().max(2147483647);
const prose = z.string().refine(isLibraryReviewProse);
const message = z.object({ text: prose, reason: prose }).strict();
const filing = z.object({ eventId: uuid, classificationRevision: revision }).strict();
const review = filing.extend({ action: z.literal("review"), feedback: message, decision: message });
const event = message.extend({ recordId: uuid, eventId: uuid });
export const guidanceCopy = filing.extend({
  consentId: uuid, policyVersion: z.literal(1), audience: z.literal("project"), edition: z.literal("estio"),
  feature: z.object({ id: featureId, revision, name: prose, purpose: prose, app: z.enum(["estio", "both"]) }).strict(),
  feedback: event.extend({ submissionId: uuid }), decision: event,
});
export const shareConfirmation = z.object({
  action: z.literal("confirm"), consent: z.literal("share-with-project"), reviewed: guidanceCopy,
  reviewRef: z.string().length(128).regex(/^[a-f0-9]+$/),
}).strict();
export const shareRecovery = shareConfirmation.omit({ consent: true }).extend({ action: z.literal("recover") });
export const shareRequest = z.discriminatedUnion("action", [review, shareConfirmation, shareRecovery]);

const first = z.literal(1);
const selection = guidanceCopy.pick({ eventId: true, classificationRevision: true }).extend({ draftEventId: uuid });
const intent = selection.extend({ outcome: z.enum(["accept", "dismiss"]), reason: prose });
const cited = guidanceCopy.shape.decision.extend({ revision: first });
export const display = intent.extend({
  reviewEventId: uuid, audience: z.literal("project"), edition: z.literal("estio"),
  disposition: z.literal("request"), feature: guidanceCopy.shape.feature, activeRevision: z.null(),
  feedback: cited, decision: cited.extend({ kind: z.literal("decision"), status: z.literal("pending"),
    citation: z.object({ recordId: uuid, revision: first }).strict() }),
});
export const reviewConfirmation = z.object({
  action: z.literal("confirm"), reviewed: display, consent: z.literal("publish-review-reason"),
}).strict();
export const reviewRecovery = reviewConfirmation.omit({ consent: true }).extend({ action: z.literal("recover") });
export const reviewRequest = z.discriminatedUnion("action", [
  z.object({ action: z.literal("pending"), eventId: uuid, before: uuid.optional() }).strict(),
  intent.extend({ action: z.literal("preview") }),
  reviewConfirmation, reviewRecovery,
]);

const recordedAt = z.string().datetime({ precision: 3 });
const receipt = z.object({ status: z.literal("saved"), recordedAt }).strict();
const shared = receipt.extend({ consentId: uuid });
const decided = receipt.extend({ reviewEventId: uuid });
const reviewed = shareConfirmation.pick({ reviewed: true, reviewRef: true }).extend({ status: z.literal("review") });
const preview = z.object({ status: z.literal("preview"), reviewed: display }).strict();
const feature = guidanceCopy.shape.feature;
const current = z.object({
  revision, disposition: z.enum(["idea", "request", "undecided"]),
  target: feature.pick({ id: true, revision: true }).nullable(), shareFeature: feature.nullable(),
}).strict().refine(c => !c.shareFeature || (c.disposition === "request" && c.target?.id === c.shareFeature.id &&
  c.target.revision === c.shareFeature.revision));
const proposal = display.omit({ reviewEventId: true, outcome: true, reason: true }).extend({
  eligible: z.boolean(), recordedAt,
});
function citedExactly(p: z.infer<typeof proposal> | z.infer<typeof display>) {
  return p.draftEventId === p.decision.eventId && p.feedback.recordId === p.decision.citation.recordId &&
    p.feedback.recordId !== p.decision.recordId && p.feedback.eventId !== p.draftEventId;
}

export const proposalLimit = 5;
const page = z.object({
  status: z.literal("pending"), eventId: uuid, current: current.nullable(),
  proposals: z.array(proposal).max(proposalLimit), cursor: uuid.nullable(), before: uuid.nullable(),
}).strict().refine(p => new Set(p.proposals.map(item => item.draftEventId)).size === p.proposals.length &&
  p.proposals.every(item => citedExactly(item) && item.eventId === p.eventId &&
    item.classificationRevision <= (p.current?.revision ?? 0) && (!item.eligible ||
      (p.current?.revision === item.classificationRevision &&
       JSON.stringify(item.feature) === JSON.stringify(p.current.shareFeature)))));
export type PendingPage = z.infer<typeof page>;
export type Proposal = z.infer<typeof proposal>;
export type ShareRequest = z.infer<typeof shareRequest>;
export type ReviewRequest = z.infer<typeof reviewRequest>;

// Validate even trusted service results before serialization.
export const shareSuccess = z.union([reviewed, shared]).nullable();
export const reviewSuccess = z.union([page, preview.refine(p => citedExactly(p.reviewed)), decided]).nullable();
export const guidanceErrors = {
  400: "Invalid guidance request", 403: "Forbidden", 404: "Guidance disabled",
  409: "Guidance conflict", 503: "Guidance unavailable",
} as const;
export function guidanceFailure(status: keyof typeof guidanceErrors) {
  return z.object({ error: z.literal(guidanceErrors[status]) }).strict();
}

export function pendingFor(eventId: string, minimumRevision = 0, before?: string) {
  return page.refine(p => p.eventId === eventId && p.cursor === (before ?? null) && (p.current?.revision ?? 0) >= minimumRevision &&
    (!before || (p.before !== before && p.proposals.every(item => item.draftEventId !== before)))).nullable();
}

// Copy selectors from the selected rows. Neither helper creates consent or chooses an outcome.
export function sharePreviewFor(page: PendingPage, feedback: unknown, decision: unknown) {
  if (!page.current?.shareFeature) throw new Error("Refresh filing");
  return review.parse({ action: "review", eventId: page.eventId, classificationRevision: page.current.revision,
    feedback, decision });
}
export function shareResultFor(input: ReturnType<typeof sharePreviewFor>, page: PendingPage) {
  return reviewed.refine(({ reviewed: r }) => r.eventId === input.eventId && r.eventId === page.eventId &&
    r.classificationRevision === input.classificationRevision && r.classificationRevision === page.current?.revision &&
    JSON.stringify(r.feature) === JSON.stringify(page.current.shareFeature) &&
    r.feedback.text === input.feedback.text && r.feedback.reason === input.feedback.reason &&
    r.decision.text === input.decision.text && r.decision.reason === input.decision.reason).nullable();
}
export function reviewPreviewFor(item: Proposal, outcome: "accept" | "dismiss", reason: string) {
  if (!item.eligible) throw new Error("Refresh proposal");
  const { eventId, classificationRevision, draftEventId } = item;
  return intent.extend({ action: z.literal("preview") }).parse({
    action: "preview", eventId, classificationRevision, draftEventId, outcome, reason,
  });
}
export function reviewResultFor(input: ReturnType<typeof reviewPreviewFor>, item: Proposal) {
  return preview.refine(({ reviewed: r }) => {
    const { eligible, recordedAt, ...original } = proposal.parse(item);
    const { action, ...chosen } = input;
    return eligible && citedExactly(r) && chosen.eventId === original.eventId &&
      chosen.classificationRevision === original.classificationRevision && chosen.draftEventId === original.draftEventId &&
      JSON.stringify(r) === JSON.stringify(display.parse({ ...original, ...chosen, reviewEventId: r.reviewEventId }));
  }).nullable();
}
export function shareReceiptFor(input: Extract<ShareRequest, { reviewed: unknown }>) {
  return shared.refine(r => r.consentId === input.reviewed.consentId).nullable();
}
export function reviewReceiptFor(input: Extract<ReviewRequest, { reviewed: unknown }>) {
  return decided.refine(r => r.reviewEventId === input.reviewed.reviewEventId).nullable();
}
