import "server-only";
import { createHash, createHmac, KeyObject, randomUUID, timingSafeEqual } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Prisma, type PrismaClient, type BuildReviewNoteAssociation } from "@prisma/client";
import { z } from "zod";
import { featureId } from "./contract";
import { readOwnerRequest } from "./owner-request";
import { appendOwnerDecisionPair, isOwnerMemoryConflict, ownerFeedbackSourceId, verifyOwnerJournal } from "./product-memory-store";
import { BuildForbidden } from "./project-access";
import { publication } from "./release-publication";
import { evidenceLogin, matches, seal, verificationKey, type EvidenceKeys } from "./review-guidance-evidence";
import { isLibraryReviewEventId, isLibraryReviewProse } from "./review-note";
import { associationEvidenceDigest, type AssociationScope } from "./review-note-association-storage";
import { libraryAssociationSnapshot } from "./review-note-features";
import { pinLibraryAssociationOwner, type SavedNote } from "./review-note-history";

type Tx = Prisma.TransactionClient;
const admission = z.object({
  open: z.literal(true), generation: z.string().regex(/^[a-f0-9]{32}$/), serving: publication,
}).strict();
// Trusted request-local dependencies only. Hold the deployment admission row
// FOR SHARE on the supplied transaction through commit. No production adapter.
export type GuidanceDependencies = Readonly<{
  key: KeyObject;
  originals: EvidenceKeys;
  client: PrismaClient;
  readAdmission: (tx?: Tx) => Promise<z.infer<typeof admission> | null>;
}>;

const uuid = z.string().refine(isLibraryReviewEventId);
const revision = z.number().int().positive().max(2147483647);
const prose = z.string().refine(isLibraryReviewProse);
const message = z.object({ text: prose, reason: prose }).strict();
const filing = z.object({ eventId: uuid, classificationRevision: revision }).strict();
const review = filing.extend({ action: z.literal("review"), feedback: message, decision: message });
const event = message.extend({ recordId: uuid, eventId: uuid });
const copy = filing.extend({
  consentId: uuid, policyVersion: z.literal(1), audience: z.literal("project"), edition: z.literal("estio"),
  feature: z.object({ id: featureId, revision, name: prose, purpose: prose, app: z.enum(["estio", "both"]) }).strict(),
  feedback: event.extend({ submissionId: uuid }), decision: event,
});
const confirm = z.object({
  action: z.literal("confirm"), consent: z.literal("share-with-project"), reviewed: copy,
  reviewRef: z.string().length(128).regex(/^[a-f0-9]+$/),
}).strict();
const operation = z.discriminatedUnion("action", [review, confirm]);
type Copy = z.infer<typeof copy>;
type Input = z.infer<typeof operation>;
const conflict = { status: "conflict" } as const;

function mac(key: KeyObject, purpose: "fresh" | "issued", ...fields: unknown[]) {
  return createHmac("sha256", key).update(JSON.stringify(["library-guidance-v1", purpose, ...fields])).digest("hex");
}

async function currentComparison(tx: Tx, scope: AssociationScope, note: SavedNote, row: BuildReviewNoteAssociation) {
  // Check the actual head, including removals and revisions outside the expected scope.
  const [head, previous] = await tx.buildReviewNoteAssociation.findMany({
    where: { projectId: scope.projectId, eventId: note.eventId }, orderBy: { revision: "desc" }, take: 2,
    select: { revision: true, authorId: true, editionKey: true },
  });
  if (head?.revision !== row.revision || (previous?.revision ?? 0) !== row.expectedRevision ||
      (previous && (previous.authorId !== scope.authorId || previous.editionKey !== note.edition))) return null;
  const { review, identity } = await libraryAssociationSnapshot(tx, scope.projectId, note);
  if (!review || !identity || associationEvidenceDigest(scope, review) !== row.evidenceDigest ||
      review.inventoryHead !== row.inventoryHead || review.pageId !== row.pageId ||
      review.pageRevision !== row.pageRevision || review.pageSourceRevision !== row.pageSourceRevision) return null;
  const index = review.choices.candidates.findIndex(c => c.id === row.featureId && c.revision === row.featureRevision);
  const link = review.links[index];
  if (!link || link.id !== row.edgeId || link.evidence.source !== row.edgeSource ||
      link.evidence.revision !== row.edgeRevision) return null;
  const { id, revision, name, purpose, app } = review.choices.candidates[index];
  return { feature: { id, revision, name, purpose, app }, identity };
}

function consentRow(scope: AssociationScope, reviewed: Copy) {
  const { consentId, classificationRevision, feature, feedback: f, decision: d, policyVersion, audience } = reviewed;
  const fields = [policyVersion, audience, scope.projectId, consentId, scope.authorId, scope.editionKey,
    scope.eventId, classificationRevision, feature.id, feature.revision,
    ownerFeedbackSourceId(f.submissionId), f.eventId, f.recordId, 1, f.text, f.reason,
    d.eventId, d.recordId, 1, "decision", d.text, d.reason];
  return { ...scope, consentId, classificationRevision, featureId: feature.id, featureRevision: feature.revision,
    feedbackEventId: f.eventId, draftEventId: d.eventId, policyVersion, audience,
    consentDigest: "guidance-v1:" + createHash("sha256").update(JSON.stringify(fields)).digest("hex") };
}

// Replay with the authenticated historical subject. A later rename, removal
// or correction cannot change this receipt. Never substitute today's graph.
async function verifyPair(tx: Tx, scope: AssociationScope, reviewed: Copy) {
  const { feature, feedback, decision } = reviewed;
  const where = { projectId: scope.projectId, subjectId: feature.id, app: scope.editionKey };
  const rows = await tx.buildMemoryEvent.findMany({ where, orderBy: { position: "asc" } });
  verifyOwnerJournal({ ...where, subjects: [{ projectId: scope.projectId, kind: "feature", nodeId: feature.id,
    name: feature.name, app: feature.app, coverage: "confirmed", primaryArea: "Studio" }] }, rows);
  const original = rows.find(row => row.eventId === feedback.eventId);
  const draft = rows.find(row => row.eventId === decision.eventId);
  if (!original || !draft || original.actorId !== scope.authorId || draft.actorId !== scope.authorId ||
      original.kind !== "feedback" || original.sourceId !== ownerFeedbackSourceId(feedback.submissionId) ||
      original.recordId !== feedback.recordId || original.text !== feedback.text || original.reason !== feedback.reason ||
      draft.kind !== "decision" || draft.recordId !== decision.recordId || draft.action !== "draft" ||
      draft.text !== decision.text || draft.reason !== decision.reason || draft.evidenceRecordId !== original.recordId ||
      draft.evidenceRevision !== 1 || original.revision !== 1 || draft.revision !== 1 ||
      draft.position !== original.position + BigInt(1)) throw new BuildForbidden();
  return { rows, original, draft };
}

async function originalFiling(tx: Tx, scope: AssociationScope, revision: number) {
  const { projectId, eventId, authorId, editionKey } = scope;
  const capture = await tx.buildReviewNote.findUnique({ where: {
    projectId_eventId: { projectId, eventId }, reviewerId: authorId, editionKey,
  } });
  const filings = await tx.buildReviewNoteAssociation.findMany({
    where: { projectId, eventId, revision: { lte: revision } }, orderBy: { revision: "asc" },
  });
  const filing = filings.at(-1);
  if (!capture || !filing || filings.length !== revision || filings.some((r, i) =>
    r.expectedRevision !== i || r.revision !== i + 1 || r.authorId !== authorId || r.editionKey !== editionKey))
    throw new BuildForbidden();
  return { capture, filings, filing };
}

type PrivateOriginal = { submission: string; name: string; purpose: string; app: string;
  comparison: string; key_id: string; seal: string };

// Only the independent seal can authenticate the immutable rows. Never sign on
// lookup, backfill from the current graph or use a client-supplied snapshot.
export async function verifiedOriginal(tx: Tx, keys: EvidenceKeys, scope: AssociationScope, clerk: string,
  draftEventId: string, classificationRevision: number) {
  const { projectId, eventId, authorId, editionKey } = scope;
  const record = await tx.buildReviewGuidanceConsent.findUnique({
    where: { projectId_draftEventId: { projectId, draftEventId }, eventId, authorId, editionKey, classificationRevision },
    include: { feedback: true, draft: true },
  });
  if (!record) return null;
  const { feedback, draft, ...consent } = record;
  const [stored] = await tx.$queryRaw<PrivateOriginal[]>`
    SELECT submission, name, purpose, app, comparison, key_id, seal FROM guidance_evidence.original
    WHERE project = ${projectId} AND consent = ${consent.consentId}::uuid`;
  if (!stored) throw new BuildForbidden();
  const key = verificationKey(keys, stored.key_id);
  const history = await originalFiling(tx, scope, classificationRevision);
  const message = ({ eventId, recordId, text, reason }: typeof draft) => ({ eventId, recordId, text, reason });
  const reviewed = copy.parse({ eventId, classificationRevision, consentId: consent.consentId,
    policyVersion: consent.policyVersion, edition: editionKey, audience: consent.audience,
    feature: { id: consent.featureId, revision: consent.featureRevision, name: stored.name, purpose: stored.purpose, app: stored.app },
    feedback: { ...message(feedback), submissionId: stored.submission }, decision: message(draft) });
  if (!key || !matches(seal(key, "original", scope, clerk, reviewed, history.capture, history.filings,
    stored.comparison, consent, feedback, draft), stored.seal) ||
    !isDeepStrictEqual(consent, { ...consentRow(scope, reviewed), recordedAt: consent.recordedAt }) ||
    history.filing.disposition !== "request" || history.filing.featureId !== reviewed.feature.id ||
    history.filing.featureRevision !== reviewed.feature.revision) throw new BuildForbidden();
  const pair = await verifyPair(tx, scope, reviewed);
  if (!isDeepStrictEqual(feedback, pair.original) || !isDeepStrictEqual(draft, pair.draft)) throw new BuildForbidden();
  return { copy: reviewed, capture: history.capture, filing: history.filing, consent, feedback, draft, rows: pair.rows,
    seal: stored.seal, matchesIdentity: (identity: unknown[]) => matches(seal(key, "comparison", identity), stored.comparison) };
}

export { admission as guidanceAdmission, copy as guidanceCopy, currentComparison };

function receipt(consentId: string, recordedAt: Date) {
  return { status: "saved", consentId, recordedAt: recordedAt.toISOString() } as const;
}

/** Disconnected. The original unread association POST supplies the owner gate.
 * No handler accepts these actions. A review never constitutes confirmation. */
export async function libraryGuidance(request: Request, dependencies: GuidanceDependencies) {
  try {
    const { key, readAdmission, originals, client } = dependencies;
    await evidenceLogin(client, "estio_guidance_share");
    const run = await pinLibraryAssociationOwner(request, client);
    verificationKey(originals, originals.active.id);
    if (!(key instanceof KeyObject) || key.type !== "secret" || key.symmetricKeySize !== 32) throw new BuildForbidden();
    const initial = admission.parse(await readAdmission());
    const recheck = async (tx?: Tx) => {
      await evidenceLogin(tx ?? client, "estio_guidance_share");
      if (!isDeepStrictEqual(initial, admission.parse(await readAdmission(tx)))) throw new BuildForbidden();
    };
    let input: Input;
    try { input = await readOwnerRequest(request, operation); }
    catch {
      await run(null, false, async () => null);
      return { status: "invalid" } as const;
    }
    const { eventId, classificationRevision } = input.action === "review" ? input : input.reviewed;
    const attempt = (retryOnly: boolean) => run(eventId, true, async (tx, note, authorId, projectId, authority, actor) => {
      const scope = { projectId, eventId, authorId, editionKey: note.edition };
      const selected = await tx.buildReviewNoteAssociation.findUnique({
        where: { projectId_eventId_revision: { projectId, eventId, revision: classificationRevision },
          authorId, editionKey: note.edition },
      });
      if (!selected) return conflict;
      const { capture, filings, filing: row } = await originalFiling(tx, scope, classificationRevision);
      if (!row || row.disposition !== "request" || !row.featureId || !row.featureRevision ||
          row.expectedRevision !== classificationRevision - 1) return conflict;

      // Issuance authenticates immutable inputs even after the session changes.
      // Only a new append must ALSO reproduce the original freshness proof.
      const issued = (reviewed: Copy, fresh: string) => mac(key, "issued", scope, actor.clerkUserId, capture, filings, reviewed, fresh);
      if (input.action === "confirm") {
        const { reviewed, reviewRef } = input;
        const expected = issued(reviewed, reviewRef.slice(0, 64));
        if (!timingSafeEqual(Buffer.from(expected), Buffer.from(reviewRef.slice(64)))) return conflict;
        const { consentId } = reviewed;
        const prior = await tx.buildReviewGuidanceConsent.findUnique({
          where: { projectId_consentId: { projectId, consentId }, eventId, authorId, editionKey: note.edition },
        });
        if (prior) {
          const { recordedAt, ...saved } = prior;
          if (!isDeepStrictEqual(saved, consentRow(scope, reviewed))) return conflict;
          const original = await verifiedOriginal(tx, originals, scope, actor.clerkUserId,
            reviewed.decision.eventId, classificationRevision);
          if (!original || !isDeepStrictEqual(original.copy, reviewed)) throw new BuildForbidden();
          return receipt(consentId, recordedAt);
        }
        if (retryOnly) return conflict;
      }

      const current = await currentComparison(tx, scope, note, row);
      if (!current) return conflict;
      const consentId = input.action === "review" ? randomUUID() : input.reviewed.consentId;
      const fresh = mac(key, "fresh", consentId, authority, initial, current.identity, row.changeId);
      if (input.action === "review") {
        const reviewed = copy.parse({ eventId, classificationRevision, consentId, policyVersion: 1,
          audience: "project", edition: note.edition, feature: current.feature,
          feedback: { ...input.feedback, submissionId: randomUUID(), eventId: randomUUID(), recordId: randomUUID() },
          decision: { ...input.decision, eventId: randomUUID(), recordId: randomUUID() } });
        const reviewRef = fresh + issued(reviewed, fresh);
        // Escaped control characters can leave no room for the confirmation envelope.
        const bytes = JSON.stringify({ action: "confirm", consent: "share-with-project", reviewed, reviewRef });
        if (Buffer.byteLength(bytes) > 64 * 1024) return { status: "invalid" } as const;
        return { status: "review", reviewed, reviewRef } as const;
      }

      const { reviewed } = input;
      if (fresh !== input.reviewRef.slice(0, 64) || !isDeepStrictEqual(current.feature, reviewed.feature)) return conflict;
      // From the first append onward any failure must escape the transaction.
      await appendOwnerDecisionPair(tx, actor, current.feature, reviewed.feedback, reviewed.decision);
      const saved = await tx.buildReviewGuidanceConsent.create({ data: consentRow(scope, reviewed) });
      const { original, draft } = await verifyPair(tx, scope, reviewed);
      const signing = originals.active;
      const comparison = seal(signing, "comparison", current.identity);
      const digest = seal(signing, "original", scope, actor.clerkUserId, reviewed, capture, filings,
        comparison, saved, original, draft);
      const { name, purpose, app } = reviewed.feature;
      const inserted = await tx.$executeRaw`
        INSERT INTO guidance_evidence.original (project, consent, submission, name, purpose, app, comparison, key_id, seal)
        VALUES (${projectId}, ${saved.consentId}::uuid, ${reviewed.feedback.submissionId}::uuid,
          ${name}, ${purpose}, ${app}, ${comparison}, ${signing.id}, ${digest})`;
      const retained = await verifiedOriginal(tx, originals, scope, actor.clerkUserId,
        reviewed.decision.eventId, classificationRevision);
      if (inserted !== 1 || !retained || !matches(digest, retained.seal)) throw new BuildForbidden();
      return receipt(saved.consentId, saved.recordedAt);
    }, recheck);
    try { return await attempt(false); }
    catch (error) {
      if (input.action !== "confirm" || !(isOwnerMemoryConflict(error) ||
          (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"))) throw error;
      // The failed transaction is gone. Authorize again, never retry an insert.
      return await attempt(true);
    }
  } catch {
    throw new BuildForbidden();
  }
}
