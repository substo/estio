import "server-only";
import { createHash, createHmac, KeyObject, randomUUID, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import type { BuildMemoryEvent, BuildReviewGuidanceConsent, BuildReviewGuidanceReview, BuildReviewNote,
  BuildReviewNoteAssociation, Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { readOwnerRequest } from "./owner-request";
import { BuildForbidden } from "./project-access";
import { publication, type Publication } from "./release-publication";
import { consentRow, currentComparison, guidanceAdmission, guidanceCopy, verifyPair } from "./review-guidance";
import { readGuidanceAdmission } from "./review-guidance-admission";
import { isLibraryReviewEventId, isLibraryReviewProse } from "./review-note";
import type { AssociationScope } from "./review-note-association-storage";
import { pinLibraryOwner, type SavedNote } from "./review-note-history";
import { lockBuildLedger } from "./store";

type Tx = Prisma.TransactionClient;
type Owner = Awaited<ReturnType<typeof pinLibraryOwner>>;
type Admission = z.infer<typeof guidanceAdmission>;

// Independently retained at submission. Never reconstruct this from the database
// being checked, or accept it from the request. No production source exists.
export type OriginalGuidance = {
  clerkUserId: string;
  copy: z.infer<typeof guidanceCopy>;
  capture: BuildReviewNote;
  filings: BuildReviewNoteAssociation[];
  identity: unknown[];
  consent: BuildReviewGuidanceConsent;
  feedback: BuildMemoryEvent;
  draft: BuildMemoryEvent;
};

type Proof = Readonly<{ issued: string; fresh: string; claimed: boolean }>;
export type OwnerReviewDependencies = Readonly<{
  key: KeyObject;
  client: PrismaClient;
  // Identify the running artifact independently of deployment admission.
  readRelease(): Promise<Publication | null>;
  // Trusted, transaction-local adapters. No direct UPDATE or private table
  // grants are necessary for the locks or the single receipt lookup.
  lockProject(tx: Tx): Promise<boolean>;
  lockOwner(tx: Tx, authorId: string): Promise<boolean>;
  readReceipt(tx: Tx, consentId: string): Promise<BuildReviewGuidanceReview | null>;
  readOriginal(scope: AssociationScope, draftEventId: string): Promise<OriginalGuidance | null>;
  // Insert only. Atomically claim once, outside database rollback. Keep claimed
  // proofs for authorized receipt recovery. No proof crosses the owner boundary.
  issue(eventId: string, proof: Proof): Promise<boolean>;
  lookup(eventId: string): Promise<Proof | null>;
  claim(eventId: string, issued: string): Promise<boolean>;
}>;

const uuid = z.string().refine(isLibraryReviewEventId);
const first = z.literal(1);
const selection = guidanceCopy.pick({ eventId: true, classificationRevision: true }).extend({ draftEventId: uuid });
const intent = selection.extend({ outcome: z.enum(["accept", "dismiss"]), reason: z.string().refine(isLibraryReviewProse) });
const message = guidanceCopy.shape.decision.extend({ revision: first });
const display = intent.extend({
  reviewEventId: uuid, audience: z.literal("project"), edition: z.literal("estio"),
  disposition: z.literal("request"), feature: guidanceCopy.shape.feature, activeRevision: z.null(),
  feedback: message, decision: message.extend({ kind: z.literal("decision"), status: z.literal("pending"),
    citation: z.object({ recordId: uuid, revision: first }).strict() }),
});
const operation = z.discriminatedUnion("action", [
  intent.extend({ action: z.literal("preview") }),
  z.object({ action: z.literal("confirm"), reviewed: display, consent: z.literal("publish-review-reason") }).strict(),
  z.object({ action: z.literal("recover"), reviewed: display }).strict(),
]);
type Input = z.infer<typeof operation>;
type Display = z.infer<typeof display>;
const conflict = { status: "conflict" } as const;
const invalid = { status: "invalid" } as const;

function requireEvidence(ok: unknown): asserts ok {
  if (!ok) throw new BuildForbidden();
}

// Check the actual login, including on preview and delivery. The database
// function independently checks its complete ACL after the project wait.
async function reviewer(tx: Tx) {
  const rows = await tx.$queryRaw<unknown[]>`
    SELECT 1 WHERE session_user = 'estio_guidance_review' AND current_user = session_user
      AND has_function_privilege(current_user, 'public.build_review_guidance(jsonb)', 'EXECUTE')
      AND NOT EXISTS (
        SELECT FROM pg_catalog.pg_class t JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'public' AND t.relname IN ('User','BuildProjectMember','BuildEdition','BuildOrigin',
          'BuildReviewNote','BuildReviewNoteAssociation','BuildReviewGuidanceConsent','BuildMemoryEvent',
          'BuildNode','BuildEdge','BuildControl')
          AND (row_security_active(t.oid) OR NOT pg_table_is_visible(t.oid)))`;
  requireEvidence(rows.length === 1);
}

async function history(tx: Tx, scope: AssociationScope, prior: OriginalGuidance, deps: OwnerReviewDependencies) {
  const { projectId, eventId, authorId, editionKey } = scope;
  const copy = guidanceCopy.parse(prior.copy);
  const { classificationRevision, consentId } = copy;
  const capture = await tx.buildReviewNote.findUnique({ where: { projectId_eventId: { projectId, eventId },
    reviewerId: authorId, editionKey } });
  requireEvidence(capture && same(capture, prior.capture));
  const filings = await tx.buildReviewNoteAssociation.findMany({
    where: { projectId, eventId, revision: { lte: classificationRevision } }, orderBy: { revision: "asc" },
  });
  const filing = filings.at(-1);
  requireEvidence(filing && same(filings, prior.filings) && filings.length === classificationRevision &&
    filings.every((r, i) => r.expectedRevision === i && r.revision === i + 1 &&
      r.authorId === authorId && r.editionKey === editionKey) && filing.disposition === "request" &&
    filing.featureId === copy.feature.id && filing.featureRevision === copy.feature.revision);
  const consent = await tx.buildReviewGuidanceConsent.findUnique({
    where: { projectId_consentId: { projectId, consentId }, eventId, authorId, editionKey },
  });
  requireEvidence(consent && same(consent, prior.consent) &&
    same(consent, { ...consentRow(scope, copy), recordedAt: consent.recordedAt }));
  const { rows, original: feedback, draft } = await verifyPair(tx, scope, copy);
  requireEvidence(same(feedback, prior.feedback) && same(draft, prior.draft));
  const receipt = await deps.readReceipt(tx, consentId);
  // An older acceptance without private evidence is neither pending nor recoverable.
  const ids = [feedback.recordId, draft.recordId];
  const uses = await tx.buildMemoryEvent.findMany({ where: { projectId,
    OR: [{ recordId: { in: ids } }, { evidenceRecordId: { in: ids } }],
    eventId: { notIn: [feedback.eventId, draft.eventId] },
  } });
  const review = rows.find(row => row.eventId === receipt?.eventId);
  if (!receipt) requireEvidence(!uses.length);
  else {
    requireEvidence(review && same(uses, [review]) && review.actorId === authorId &&
      review.recordId === draft.recordId && review.expectedRevision === 1 && review.revision === 2 &&
      (review.action === "accept" || review.action === "dismiss"));
    const fields = [consent.consentDigest, capture.captureBinding, filing.changeId, filing.evidenceDigest,
      feedback.sourceRevision, draft.sourceId, review.sourceId];
    // Preserve exact decimal bigint positions, including above Number.MAX_SAFE_INTEGER.
    const bytes = JSON.stringify(fields).slice(0, -1) + `,${feedback.position},${draft.position},${review.position}]`;
    const reviewDigest = "review-v1:" + createHash("sha256").update(bytes).digest("hex");
    requireEvidence(same(receipt, { projectId, consentId, eventId: review.eventId, reviewDigest }));
  }
  return { copy, capture, filing, consent, feedback, draft, review, rows };
}

type History = Awaited<ReturnType<typeof history>>;
function shown(h: History, input: z.infer<typeof intent>, reviewEventId: string) {
  const { feature, feedback: { eventId, recordId, text, reason }, decision } = h.copy;
  return display.parse({
    eventId: input.eventId, classificationRevision: input.classificationRevision, draftEventId: decision.eventId,
    outcome: input.outcome, reason: input.reason, reviewEventId, feature, edition: "estio", audience: "project",
    disposition: "request", activeRevision: null, feedback: { eventId, recordId, text, reason, revision: 1 },
    decision: { ...decision, revision: 1, kind: "decision", status: "pending", citation: { recordId, revision: 1 } },
  });
}

function command(h: History, reviewed: Display) {
  const { consent: c, filing, feedback, draft, capture } = h;
  return {
    projectId: c.projectId, consentId: c.consentId, consentDigest: c.consentDigest, authorId: c.authorId,
    editionKey: c.editionKey, eventId: c.eventId, classificationRevision: c.classificationRevision,
    changeId: filing.changeId, evidenceDigest: filing.evidenceDigest, captureBinding: capture.captureBinding,
    featureId: c.featureId, featureRevision: c.featureRevision, feedbackEventId: feedback.eventId,
    feedbackRecordId: feedback.recordId, feedbackRevision: feedback.revision, feedbackSnapshot: feedback.sourceRevision,
    draftEventId: draft.eventId, recordId: draft.recordId, draftSnapshot: draft.sourceId,
    expectedRevision: draft.revision, activeRevision: null,
    reviewEventId: reviewed.reviewEventId, action: reviewed.outcome, reason: reviewed.reason,
  };
}

function matches(a: string, b: string) {
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

async function decide(tx: Tx, owner: Owner, note: SavedNote, input: Input, admission: Admission,
  deps: OwnerReviewDependencies, recheck: () => Promise<void>) {
  const selection = input.action === "preview" ? input : input.reviewed;
  const { eventId, classificationRevision, draftEventId } = selection;
  const scope = Object.freeze({ projectId: owner.projectId, eventId, authorId: owner.actor.internalUserId, editionKey: note.edition });
  const prior = structuredClone(await deps.readOriginal(scope, draftEventId));
  if (!prior || prior.clerkUserId !== owner.actor.clerkUserId || prior.copy.eventId !== eventId ||
      prior.copy.classificationRevision !== classificationRevision || prior.copy.decision.eventId !== draftEventId) return conflict;
  const before = await history(tx, scope, prior, deps);
  const id = input.action === "preview" ? randomUUID() : input.reviewed.reviewEventId;
  const reviewed = shown(before, selection, id);
  const cmd = command(before, reviewed);
  const mac = (...parts: unknown[]) => createHmac("sha256", deps.key)
    .update(JSON.stringify(["library-owner-review-v1", ...parts])).digest("hex");
  const issued = mac("issued", owner.actor.clerkUserId, reviewed, cmd, before.capture, prior.filings,
    before.consent, before.feedback.position.toString(), before.draft.position.toString(), prior.identity);
  const fresh = mac("fresh", issued, owner.authority, admission);
  const proof = input.action === "preview" ? null : await deps.lookup(id);
  if (input.action !== "preview" && (!proof || !same(input.reviewed, reviewed) || !matches(issued, proof.issued))) return conflict;

  const current = async () => {
    const comparison = await currentComparison(tx, scope, note, before.filing);
    return comparison && same(comparison.identity, prior.identity) && same(comparison.feature, before.copy.feature);
  };

  if (before.review) {
    if (!proof?.claimed || before.review.eventId !== id || before.review.action !== reviewed.outcome ||
        before.review.reason !== reviewed.reason) return conflict;
  } else {
    if (input.action === "recover" || proof?.claimed || (proof && !matches(fresh, proof.fresh))) return conflict;
    if (!await current()) return conflict;
    if (input.action === "preview") {
      const body = JSON.stringify({ action: "confirm", consent: "publish-review-reason", reviewed });
      if (Buffer.byteLength(body) > 65536) return invalid;
      requireEvidence(await deps.issue(id, { issued, fresh, claimed: false }));
      return { status: "preview", reviewed } as const;
    }
    if (!await deps.claim(id, issued)) return conflict;
  }

  // A retry can reach the function only with an exact committed event AND
  // receipt under the project fence. Never convert recovery into a new write.
  await recheck();
  const result = await tx.$queryRaw<{ at: Date }[]>`
    SELECT public.build_review_guidance(${JSON.stringify(cmd)}::jsonb) AS at`;
  await recheck();
  const after = await history(tx, scope, prior, deps);
  if (!before.review) requireEvidence(await current());
  const e = after.review;
  requireEvidence(e && e.eventId === id && e.action === reviewed.outcome && e.reason === reviewed.reason &&
    result.length === 1 && same(result[0].at, e.at) &&
    same(after.rows, before.review ? before.rows : [...before.rows, e]));
  return { status: "saved", reviewEventId: id, recordedAt: e.at.toISOString() } as const;
}

/** Internal only. The association envelope supplies authentication, never dispatch. */
export async function libraryGuidanceOwnerReview(request: Request, deps: OwnerReviewDependencies) {
  try {
    const { client, key } = deps;
    requireEvidence(key instanceof KeyObject && key.type === "secret" && key.symmetricKeySize === 32);
    const owner = await pinLibraryOwner(request, client);
    const initial = await readGuidanceAdmission({ client });
    requireEvidence(initial);
    const checkAdmission = async (tx?: Tx) => {
      await reviewer(tx ?? client);
      requireEvidence(same(initial, await readGuidanceAdmission(tx ? { tx } : { client })));
      requireEvidence(same(initial.serving, publication.parse(await deps.readRelease())));
    };
    const check = async (tx?: Tx) => {
      await checkAdmission(tx);
      await owner.authorize(tx ?? client, false);
    };
    await check();
    let input: Input;
    try { input = await readOwnerRequest(request, operation); }
    catch { await check(); return invalid; }
    const result = await client.$transaction(async tx => {
      await reviewer(tx);
      await lockBuildLedger(tx);
      requireEvidence(await deps.lockProject(tx));
      await checkAdmission(tx);
      const note = await owner.readNote(tx, input.action === "preview" ? input.eventId : input.reviewed.eventId);
      const value = note && await decide(tx, owner, note, input, initial, deps, () => check(tx));
      requireEvidence(await deps.lockOwner(tx, owner.actor.internalUserId));
      await check(tx);
      return value;
    }, { isolationLevel: "ReadCommitted", timeout: 30000 });
    await check();
    return result;
  } catch {
    throw new BuildForbidden();
  }
}
