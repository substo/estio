import "server-only";
import type { BuildReviewNoteAssociation, Prisma } from "@prisma/client";
import { BuildForbidden } from "./project-access";
import { AssociationConflict, associationEvidenceDigest, type AssociationScope } from "./review-note-association-storage";
import { libraryAssociationSnapshot } from "./review-note-features";
import { withLibraryReviewNote, type ReviewHistoryEntry, type SavedNote } from "./review-note-history";
import { ownerRoutingEnabled } from "./owner-filing-access";
import { waitingStatus, type RoutingStatus } from "./routing-owner-status-api";

type Tx = Pick<Prisma.TransactionClient, "$queryRaw">;
type Choice = Pick<BuildReviewNoteAssociation, "revision" | "expectedRevision" | "authorId" | "editionKey" |
  "disposition" | "featureId" | "featureRevision" | "evidenceDigest">;

async function classification(tx: Tx, scope: AssociationScope, note: SavedNote): Promise<RoutingStatus["current"]> {
  // Select the actual head before checking scope. Never skip a removal or
  // substitute an earlier valid choice for a damaged or foreign revision.
  const [head, previous] = await tx.$queryRaw<Choice[]>`
    SELECT revision, "expectedRevision", "authorId", "editionKey", disposition, "featureId", "featureRevision", "evidenceDigest"
    FROM public."BuildReviewNoteAssociation"
    WHERE "projectId" = ${scope.projectId} AND "eventId" = ${scope.eventId}
    ORDER BY revision DESC LIMIT 2`;
  if (!head) return null;
  const { revision, disposition, featureId, featureRevision } = head;
  if (head.authorId !== scope.authorId || head.editionKey !== scope.editionKey ||
      head.expectedRevision !== revision - 1 || (previous?.revision ?? 0) !== head.expectedRevision ||
      (previous && (previous.authorId !== scope.authorId || previous.editionKey !== scope.editionKey)) ||
      (disposition !== "idea" && disposition !== "request" && disposition !== "undecided") ||
      (featureId === null) !== (featureRevision === null)) throw new BuildForbidden();
  if (featureId === null || featureRevision === null) return { revision, disposition, target: null };

  // Recheck the complete saved comparison. A changed graph affects the
  // comparison only. It cannot change the journal or invalidate an old receipt.
  const { review } = await libraryAssociationSnapshot(tx, scope.projectId, note);
  let comparison: "matched" | "stale" | "unknown" = "unknown";
  if (review) {
    try {
      comparison = associationEvidenceDigest(scope, review) === head.evidenceDigest &&
        review.choices.candidates.some(c => c.id === featureId && c.revision === featureRevision) ? "matched" : "stale";
    } catch (error) {
      if (!(error instanceof AssociationConflict)) throw error;
    }
  }
  return { revision, disposition, target: { id: featureId, revision: featureRevision, comparison } };
}

type Evidence = {
  marker: boolean; sequence: number | null; classificationRevision: number | null;
  filed: boolean | null; predecessor: boolean; outcome: string | null;
};

async function delivery(tx: Tx, scope: AssociationScope, current: RoutingStatus["current"]): Promise<RoutingStatus["delivery"]> {
  // Only a rejection can have a successor. Order by sequence, never timestamp.
  // Read the latest attempt even if its classification is no longer current.
  const rows = await tx.$queryRaw<Evidence[]>`
    WITH latest AS (
      SELECT "projectId", "eventId", sequence, "attemptId", "classificationRevision", "previousReceiptId"
      FROM public."BuildRoutingAttempt"
      WHERE "projectId" = ${scope.projectId} AND "eventId" = ${scope.eventId}
      ORDER BY sequence DESC FETCH FIRST 1 ROW WITH TIES
    )
    SELECT i.marker, a.sequence, a."classificationRevision", r.outcome,
      (j.disposition = 'request' AND j."featureId" IS NOT NULL AND j."featureRevision" IS NOT NULL
        AND j."authorId" = ${scope.authorId} AND j."editionKey" = ${scope.editionKey}) AS filed,
      CASE WHEN a.sequence = 1 THEN a."previousReceiptId" IS NULL ELSE EXISTS (
        SELECT FROM public."BuildRoutingAttempt" p
        JOIN public."BuildRoutingReceipt" prior USING ("projectId", "attemptId")
        WHERE p."projectId" = a."projectId" AND p."eventId" = a."eventId" AND p.sequence = a.sequence - 1
          AND prior."receiptId" = a."previousReceiptId" AND prior.outcome = 'rejected'
      ) END AS predecessor
    FROM (SELECT EXISTS (SELECT FROM public."BuildRoutingInbox"
      WHERE "projectId" = ${scope.projectId} AND "eventId" = ${scope.eventId}) AS marker) i
    LEFT JOIN latest a ON true
    LEFT JOIN public."BuildReviewNoteAssociation" j ON j."projectId" = a."projectId" AND j."eventId" = a."eventId"
      AND j.revision = a."classificationRevision"
    LEFT JOIN public."BuildRoutingReceipt" r ON r."projectId" = a."projectId" AND r."attemptId" = a."attemptId"
    LIMIT 2`;
  const unknown = { state: "unknown", reason: "inconsistent" } as const;
  if (rows.length !== 1) return unknown;
  const { marker, sequence, classificationRevision, filed, predecessor, outcome } = rows[0];
  if (sequence === null) return { state: "unknown", reason: marker ? "held" : "no-evidence" };
  if (!marker || !current || !filed || !predecessor || !classificationRevision || classificationRevision > current.revision ||
      (outcome !== null && outcome !== "confirmed" && outcome !== "rejected")) return unknown;
  return {
    sequence, classificationRevision, relation: classificationRevision === current.revision ? "current" : "superseded",
    state: outcome === null ? "possible-send" : outcome === "confirmed" ? "confirmed" : "verified-rejection",
  };
}

export async function currentRequest(tx: Tx, scope: AssociationScope, note: SavedNote) {
  const filing = await classification(tx, scope, note);
  if (filing?.disposition !== "request" || filing.target?.comparison !== "matched") return;
  const prior = await delivery(tx, scope, filing);
  if (prior.state === "unknown" && prior.reason !== "inconsistent") return filing;
}

export function readRoutingStatus(eventId: string, entry: ReviewHistoryEntry) {
  return withRoutingStatus(eventId, entry, async (tx, scope, _recordedAt, status) => {
    if (!ownerRoutingEnabled() || !status.current || status.delivery.state!=="unknown" ||
        status.delivery.reason==="inconsistent") return status;
    const queue=(await import("./routing-entry")).routingEntry()?.queue;
    const latest=await queue?.summary(tx,eventId,scope.authorId);
    return latest ? {...status,queue:waitingStatus.parse(latest)} : status;
  });
}

// Keep any advisory read in the same author snapshot as the full comparison
// and latest attempt. Only pass the original save time, never the note prose.
export async function withRoutingStatus<T>(eventId: string, entry: ReviewHistoryEntry, read: (
  tx: Tx, scope: AssociationScope, recordedAt: string, status: RoutingStatus, authority: readonly string[],
) => Promise<T>) {
  if (!entry?.actor) throw new BuildForbidden();
  const pinned = { ...entry };
  return withLibraryReviewNote<T | "busy">(eventId, async (tx, projectId, note, authority) => {
    if (note.eventId !== eventId) throw new BuildForbidden();
    // Never queue behind a participating writer with a pre-write snapshot.
    const [lock] = await tx.$queryRaw<{ held: boolean }[]>`SELECT pg_try_advisory_xact_lock_shared(741903211) AS held`;
    if (!lock?.held) return "busy";
    const scope = { projectId, eventId: note.eventId, editionKey: note.edition, authorId: pinned.actor.internalUserId };
    const current = await classification(tx, scope, note);
    return read(tx, scope, note.recordedAt, { eventId, current, delivery: await delivery(tx, scope, current) }, authority);
  }, pinned, "routing");
}
