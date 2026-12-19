import "server-only";
import { nodeSpec } from "./contract";
import { featureCommentLimit, featureCommentsRequest, type FeatureComments, type FeatureCommentsRequest } from "./feature-comments-api";
import { withLibraryReviewIndex, type ReviewHistoryEntry } from "./review-note-history";
import { sourceFileId } from "./scanner";

const pageId = sourceFileId("app/(main)/studio/(tenant)/library/page.tsx");
type Reference = FeatureComments["items"][number];
type Row = Omit<Reference, "relation" | "recordedAt"> & { recordedAt: Date; consistent: boolean };

export function readFeatureComments(selection: FeatureCommentsRequest["target"], entry: ReviewHistoryEntry) {
  const target = featureCommentsRequest.shape.target.parse(selection);
  return withLibraryReviewIndex<FeatureComments | "conflict">(entry, async (tx, scope) => {
    // Read committed gives us a fresh statement snapshot AFTER taking the shared
    // Build lock. Never wait behind a filing writer or read through its commit.
    const [lock] = await tx.$queryRaw<{ held: boolean }[]>`SELECT pg_try_advisory_xact_lock_shared(741903211) AS held`;
    if (!lock?.held) return "conflict";
    const nodes = await tx.$queryRaw<{ spec: unknown }[]>`
      SELECT spec FROM public."BuildNode"
      WHERE "projectId" = ${scope.projectId} AND id = ${target.id} AND revision = ${target.revision}
        AND spec->>'app' IN (${scope.editionKey}, 'both')
      LIMIT 2 FOR SHARE`;
    if (nodes.length !== 1) return "conflict";
    const parsed = nodeSpec.safeParse(nodes[0].spec);
    if (!parsed.success || parsed.data.kind !== "feature" || parsed.data.productIdentity?.primaryArea !== "Studio")
      return "conflict";
    const history = parsed.data.productIdentity.confirmations;
    if (history.at(-1)!.revision > target.revision) return "conflict";

    // Scope original observations first. The lateral lookup must see every
    // revision, including removals and corrections to a different feature.
    // Bound the result only after selecting the head and checking its scope.
    const rows = await tx.$queryRaw<Row[]>`
      SELECT n."eventId", n."recordedAt", h.revision AS "classificationRevision", h."featureRevision", h.disposition,
        (h."pageId" = ${pageId} AND h."featureRevision" BETWEEN ${history[0].revision} AND ${target.revision}
          AND h."expectedRevision" = h.revision - 1
          AND NOT EXISTS (
            SELECT FROM public."BuildReviewNoteAssociation" tied
            WHERE tied."projectId" = n."projectId" AND tied."eventId" = n."eventId" AND tied.revision = h.revision OFFSET 1
          )
          AND (h.revision = 1 OR EXISTS (
            SELECT FROM public."BuildReviewNoteAssociation" p
            WHERE p."projectId" = n."projectId" AND p."eventId" = n."eventId" AND p.revision = h."expectedRevision"
              AND p."authorId" = n."reviewerId" AND p."editionKey" = n."editionKey"
          ))) AS consistent
      FROM public."BuildReviewNote" n
      CROSS JOIN LATERAL (
        SELECT revision, "expectedRevision", "featureId", "featureRevision", disposition, "authorId", "editionKey", "pageId"
        FROM public."BuildReviewNoteAssociation"
        WHERE "projectId" = n."projectId" AND "eventId" = n."eventId"
        ORDER BY revision DESC LIMIT 1
      ) h
      WHERE n."projectId" = ${scope.projectId} AND n."reviewerId" = ${scope.reviewerId}
        AND n."editionKey" = ${scope.editionKey} AND n.origin = ${scope.origin}
        AND n.environment = ${scope.environment} AND n."routeTemplate" = ${scope.routeTemplate}
        AND h."authorId" = n."reviewerId" AND h."editionKey" = n."editionKey" AND h."featureId" = ${target.id}
      ORDER BY n."recordedAt" DESC, n."eventId" COLLATE "C" DESC LIMIT ${featureCommentLimit + 1}`;

    const items: Reference[] = [];
    for (const row of rows.slice(0, featureCommentLimit)) {
      if (!row.consistent) continue;
      const { eventId, recordedAt, classificationRevision, featureRevision, disposition } = row;
      items.push({ eventId, recordedAt: recordedAt.toISOString(), classificationRevision, featureRevision, disposition,
        relation: featureRevision < target.revision ? "historical" : "review" });
    }
    return { target, items, partial: rows.length > items.length, status: items.length ? "filed" : "unknown" };
  });
}
