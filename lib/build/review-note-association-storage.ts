import "server-only";
import { createHash } from "node:crypto";
import type { BuildReviewNoteAssociation, Prisma } from "@prisma/client";
import { z } from "zod";
import { featureId, id } from "./contract";
import { pageFeatureLimit } from "./product-identity-api";
import { isLibraryReviewEventId, isLibraryReviewProse } from "./review-note";
import { associationCommand, associationHistoryLimit } from "./review-note-association-api";
import { reviewNoteFeaturesFor, type ReviewNoteFeatures } from "./review-note-features-api";
import { sourceFileId } from "./scanner";

// Internal storage only. The caller must authorize the original owner before
// every read, including retries, and hold the final checks through commit.
// Never take a scope or a matcher snapshot from the client.
type Tx = Pick<Prisma.TransactionClient, "buildReviewNoteAssociation">;
const revision = z.number().int().positive().max(2147483647);
const uuid = z.string().refine(isLibraryReviewEventId);
const prose = z.string().refine(isLibraryReviewProse);
const scope = z.object({ projectId: id, eventId: uuid, authorId: id, editionKey: z.literal("estio") }).strict();
const change = associationCommand.extend({
  evidenceDigest: z.string().regex(/^library-v1:[0-9a-f]{64}$/),
});
export { associationCommand };
const graph = z.object({
  inventoryHead: z.string().regex(/^[0-9a-f]{40}$/),
  pageId: z.literal(sourceFileId("app/(main)/studio/(tenant)/library/page.tsx")),
  pageRevision: revision, pageSourceRevision: z.string().regex(/^[0-9a-f]{40}:[0-9a-f]{64}$/),
  links: z.array(z.object({
    id, fromId: id, toId: featureId, kind: z.literal("contains"),
    evidence: z.object({ coverage: z.literal("confirmed"), source: prose, revision: prose }).strict(),
  }).strict()).max(pageFeatureLimit),
}).strict();

export type AssociationScope = z.infer<typeof scope>;
export type AssociationChange = z.infer<typeof change>;
export type AssociationReview = z.infer<typeof graph> & { choices: ReviewNoteFeatures };
export class AssociationConflict extends Error {
  constructor() { super("Review the saved note and feature choices again"); }
}

// Bind even unselected choices and their exact directed evidence. Parsing
// produces a stable property order and retains the original evidence strings.
// This digest is a comparison key, never proof of freshness or authorization.
function evidence(s: AssociationScope, review: AssociationReview) {
  const { choices, ...input } = review;
  const parsed = graph.safeParse(input);
  const match = reviewNoteFeaturesFor(s.eventId).safeParse(choices);
  if (!parsed.success || !match.success || !match.data || match.data.partial) throw new AssociationConflict();
  const { links, ...page } = parsed.data;
  const { candidates } = match.data;
  if (links.length !== candidates.length || new Set(links.map(link => link.id)).size !== links.length ||
      links.some((link, i) => link.fromId !== page.pageId || link.toId !== candidates[i].id)) throw new AssociationConflict();
  const bytes = JSON.stringify(["library-v1", s, page, match.data, links]);
  const digest = "library-v1:" + createHash("sha256").update(bytes).digest("hex");
  return { digest, page, candidates, links };
}

export function associationEvidenceDigest(owner: AssociationScope, review: AssociationReview) {
  return evidence(scope.parse(owner), review).digest;
}

// Both owner views compare the entire snapshot, including the identity of
// each Library link. Re-linking the same feature can leave its name unchanged.
export function compareFilingEvidence(
  head: Pick<BuildReviewNoteAssociation, "featureId" | "featureRevision" | "evidenceDigest">,
  review: AssociationReview | null, digest: string | undefined,
) {
  if (!review || !digest) return "unknown";
  return digest === head.evidenceDigest && review.choices.candidates.some(
    c => c.id === head.featureId && c.revision === head.featureRevision,
  ) ? "matched" : "stale";
}

// The command includes the reviewed digest. Replaying a historical receipt
// needs no new graph lookup, even if a link was removed or a feature renamed.
function columns(owner: AssociationScope, input: AssociationChange) {
  const s = scope.parse(owner);
  const { target, reason, outcome, ...command } = change.parse(input);
  return { ...s, ...command, revision: command.expectedRevision + 1,
    featureId: target?.id ?? null, featureRevision: target?.revision ?? null,
    reason: reason ?? null, outcome: outcome ?? null };
}

export async function reviewNoteAssociationRetry(tx: Tx, owner: AssociationScope, input: AssociationChange) {
  const expected = columns(owner, input);
  const { projectId, changeId } = expected;
  const saved = await tx.buildReviewNoteAssociation.findUnique({ where: { projectId_changeId: { projectId, changeId } } });
  if (!saved) return null;
  for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
    if (expected[key] !== saved[key]) throw new AssociationConflict();
  }
  return saved;
}

// Supply the freshly verified complete matcher result in the SAME guarded
// transaction. PostgreSQL arbitrates stale and concurrent writes. Roll back
// on a uniqueness error and reauthorize before looking up the winner.
export async function appendReviewNoteAssociation(tx: Tx, owner: AssociationScope, input: AssociationChange,
  fresh: AssociationReview): Promise<BuildReviewNoteAssociation> {
  const command = columns(owner, input);
  const { digest, page, candidates, links } = evidence(scope.parse(owner), fresh);
  if (digest !== command.evidenceDigest) throw new AssociationConflict();
  const index = candidates.findIndex(c => c.id === command.featureId && c.revision === command.featureRevision);
  if (command.featureId !== null && index < 0) throw new AssociationConflict();
  const link = links[index];
  return tx.buildReviewNoteAssociation.create({ data: {
    ...command, ...page, edgeId: link?.id ?? null, edgeSource: link?.evidence.source ?? null,
    edgeRevision: link?.evidence.revision ?? null,
  } });
}

// No rows means unfiled at revision zero. A null feature on the latest row
// means explicitly unfiled. Never fall back to an older non-null selection.
export function latestReviewNoteAssociation(tx: Tx, owner: AssociationScope) {
  return tx.buildReviewNoteAssociation.findFirst({ where: scope.parse(owner), orderBy: { revision: "desc" } });
}

export function reviewNoteAssociationHistory(tx: Tx, owner: AssociationScope, beforeRevision?: number) {
  const where = scope.parse(owner);
  return tx.buildReviewNoteAssociation.findMany({
    where: beforeRevision === undefined ? where : { ...where, revision: { lt: revision.parse(beforeRevision) } },
    orderBy: { revision: "desc" }, take: associationHistoryLimit,
  });
}
