import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import type { BuildReviewGuidanceReview, Prisma, PrismaClient } from "@prisma/client";
import { evidenceLogin, reviewAttempt, type EvidenceKeys } from "./review-guidance-evidence";
import { z } from "zod";
import { readOwnerRequest } from "./owner-request";
import { BuildForbidden } from "./project-access";
import { publication, type Publication } from "./release-publication";
import { currentComparison, guidanceAdmission, guidanceCopy, verifiedOriginal } from "./review-guidance";
import { readGuidanceAdmission } from "./review-guidance-admission";
import { isLibraryReviewEventId, isLibraryReviewProse } from "./review-note";
import type { AssociationScope } from "./review-note-association-storage";
import { pinLibraryOwner, type SavedNote } from "./review-note-history";
import { lockBuildLedger } from "./store";

type Tx = Prisma.TransactionClient;
type Owner = Awaited<ReturnType<typeof pinLibraryOwner>>;
type Admission = z.infer<typeof guidanceAdmission>;

export type OwnerReviewDependencies = Readonly<{
  originals: EvidenceKeys;
  proofs: EvidenceKeys;
  proofClient: PrismaClient;
  client: PrismaClient;
  // Identify the running artifact independently of deployment admission.
  readRelease(): Promise<Publication | null>;
  // Trusted, transaction-local adapters. No direct UPDATE or private table
  // grants are necessary for the locks or the single receipt lookup.
  lockProject(tx: Tx): Promise<boolean>;
  lockOwner(tx: Tx, authorId: string): Promise<boolean>;
  readReceipt(tx: Tx, consentId: string): Promise<BuildReviewGuidanceReview | null>;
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
  await evidenceLogin(tx, "estio_guidance_review");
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

type Original = NonNullable<Awaited<ReturnType<typeof verifiedOriginal>>>;
async function history(tx: Tx, scope: AssociationScope, prior: Original, deps: OwnerReviewDependencies) {
  const { projectId, authorId } = scope;
  const { copy, capture, filing, consent, feedback, draft, rows } = prior;
  const { consentId } = consent;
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

async function decide(tx: Tx, owner: Owner, note: SavedNote, input: Input, admission: Admission,
  deps: OwnerReviewDependencies, recheck: () => Promise<void>) {
  const selection = input.action === "preview" ? input : input.reviewed;
  const { eventId, classificationRevision, draftEventId } = selection;
  const scope = Object.freeze({ projectId: owner.projectId, eventId, authorId: owner.actor.internalUserId, editionKey: note.edition });
  const read = () => verifiedOriginal(tx, deps.originals, scope, owner.actor.clerkUserId, draftEventId, classificationRevision);
  const prior = await read();
  if (!prior) return conflict;
  const before = await history(tx, scope, prior, deps);
  const id = input.action === "preview" ? randomUUID() : input.reviewed.reviewEventId;
  const reviewed = shown(before, selection, id);
  const cmd = command(before, reviewed);
  if (input.action !== "preview" && !same(input.reviewed, reviewed)) return conflict;
  const proof = (action: "issue" | "claim" | "recover") => reviewAttempt(deps.proofClient, deps.proofs, {
    event: id, original: prior.seal, display: reviewed, command: cmd, authority: owner.authority, admission,
  }, action);

  const current = async () => {
    const comparison = await currentComparison(tx, scope, note, before.filing);
    return comparison && prior.matchesIdentity(comparison.identity) && same(comparison.feature, before.copy.feature);
  };

  if (before.review) {
    if (input.action === "preview" || before.review.eventId !== id || before.review.action !== reviewed.outcome ||
        before.review.reason !== reviewed.reason || !await proof("recover")) return conflict;
    // Receipt recovery is read only, including after correction or key rotation.
    return { status: "saved", reviewEventId: id, recordedAt: before.review.at.toISOString() } as const;
  }
  if (input.action === "recover" || !await current()) return conflict;
  if (input.action === "preview") {
    const body = JSON.stringify({ action: "confirm", consent: "publish-review-reason", reviewed });
    if (Buffer.byteLength(body) > 65536) return invalid;
    requireEvidence(await proof("issue"));
    return { status: "preview", reviewed } as const;
  }
  if (!await proof("claim")) return conflict;

  await recheck();
  const result = await tx.$queryRaw<{ at: Date }[]>`
    SELECT public.build_review_guidance(${JSON.stringify(cmd)}::jsonb) AS at`;
  await recheck();
  const retained = await read();
  requireEvidence(retained && retained.seal === prior.seal);
  const after = await history(tx, scope, retained, deps);
  requireEvidence(await current() && await proof("recover"));
  const e = after.review;
  requireEvidence(e && e.eventId === id && e.action === reviewed.outcome && e.reason === reviewed.reason &&
    result.length === 1 && same(result[0].at, e.at) &&
    same(after.rows, [...before.rows, e]));
  return { status: "saved", reviewEventId: id, recordedAt: e.at.toISOString() } as const;
}

/** Internal only. The association envelope supplies authentication, never dispatch. */
export async function libraryGuidanceOwnerReview(request: Request, deps: OwnerReviewDependencies) {
  try {
    const { client } = deps;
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
