import "server-only";
import type { BuildReviewNoteAssociation, Prisma } from "@prisma/client";
import { edgeSpec, featureId, id, nodeSpec } from "./contract";
import { scannedPageApp } from "./product-identity-page";
import { BuildForbidden } from "./project-access";
import type { ReviewHistoryEntry } from "./review-note-history";
import type { RoutingPreviewInput } from "./routing-preview";
import { readRoutingWorkEvidence } from "./routing-work-evidence";
import { sourceFileId } from "./scanner";

const file = "app/(main)/studio/(tenant)/library/page.tsx";
const pageId = sourceFileId(file);
type Tx = Pick<Prisma.TransactionClient, "$queryRaw">;
type Head = Omit<BuildReviewNoteAssociation, "reason" | "outcome" | "recordedAt" | "changeId">;
type Evidence = Omit<RoutingPreviewInput, "receipt">;

// Verify the selected link only. The journal binds the original comparison.
// Never run a new text match or substitute another candidate for the selection.
async function currentLink(tx: Tx, head: Head) {
  const rows = await tx.$queryRaw<{ page: unknown }[]>`
    SELECT p.spec AS page
    FROM "BuildNode" p
    JOIN "BuildControl" c ON c."projectId" = p."projectId" AND c.id = 'build'
    JOIN "BuildEdge" e ON e."projectId" = p."projectId" AND e."fromId" = p.id AND e.kind = 'contains'
    JOIN "BuildNode" f ON f."projectId" = e."projectId" AND f.id = e."toId"
    WHERE p."projectId" = ${head.projectId} AND p.id = ${pageId} AND p.revision = ${head.pageRevision}
      AND c.worker->>'head' = ${head.inventoryHead} AND c.worker->>'scannedAt' IS NOT NULL
      AND e.id = ${head.edgeId} AND f.id = ${head.featureId} AND f.revision = ${head.featureRevision}
      AND e.evidence = jsonb_build_object('coverage', 'confirmed',
        'source', ${head.edgeSource}::text, 'revision', ${head.edgeRevision}::text)
      AND f.spec->>'kind' = 'feature' AND f.spec #>> '{productIdentity,primaryArea}' = 'Studio'
      AND f.spec->>'app' IN ('estio', 'both')
      AND NOT EXISTS (
        SELECT 1 FROM "BuildNode" n WHERE n."projectId" = p."projectId" AND n.id <> p.id
          AND n.spec->>'kind' = 'page' AND n.spec->>'route' = '/studio/library' AND n.spec->>'app' IN ('estio','both'))
      AND NOT EXISTS (
        SELECT 1 FROM "BuildEdge" x WHERE x."projectId" = e."projectId" AND x.kind = 'contains'
          AND ((x."fromId" = f.id AND x."toId" = p.id) OR
            (x."fromId" = p.id AND x."toId" = f.id AND x.id <> e.id)))
    LIMIT 2 FOR SHARE OF p, e, f, c`;
  if (rows.length !== 1) return false;
  const parsed = nodeSpec.safeParse(rows[0].page);
  if (!parsed.success) return false;
  const spec = parsed.data;
  const app = scannedPageApp(spec);
  if (spec.watch || spec.product !== "studio" || spec.route !== "/studio/library" || spec.sourceRefs[0] !== file ||
      (app !== "estio" && app !== "both") || spec.app === "substo" || !spec.observed.startsWith("Tracked source; ") ||
      spec.sourceRevision !== head.pageSourceRevision) return false;

  // SQL checks exact strings before edgeSpec trims them for link semantics.
  const evidence = { coverage: "confirmed", source: head.edgeSource, revision: head.edgeRevision };
  const link = edgeSpec.safeParse({ fromId: pageId, toId: head.featureId, kind: "contains", evidence });
  if (!link.success) return false;
  const { source, revision } = link.data.evidence;
  if (source !== "Owner described feature") return spec.freshness === "verified" && revision === spec.sourceRevision;
  const described = `${pageId}:${head.pageRevision}:${spec.sourceRevision}`;
  const distinct = described + ":distinct-v1:";
  return revision === described || (head.edgeId === "contains-" + head.featureId &&
    revision.startsWith(distinct) && /^[a-f0-9]{64}$/.test(revision.slice(distinct.length)));
}

// Shared with inspection. Only call inside the original author's scoped read.
export async function currentRoutingSelection(tx: Tx, event: Pick<Evidence["snapshot"], "projectId" | "eventId" | "editionKey">,
  authorId: string) {
  if (event.editionKey !== "estio") return null;
  // Do not wait behind a Build writer and continue with a pre-write snapshot.
  const [lock] = await tx.$queryRaw<{ held: boolean }[]>`SELECT pg_try_advisory_xact_lock_shared(741903211) AS held`;
  if (!lock?.held) return null;

  // Filter by owner, edition and target only AFTER finding the event head.
  // The second row detects a tied revision or a missing direct predecessor.
  const [head, previous] = await tx.$queryRaw<Head[]>`
    SELECT "projectId", "eventId", revision, "expectedRevision", "authorId", "editionKey", disposition,
      "evidenceDigest", "inventoryHead", "pageId", "pageRevision", "pageSourceRevision",
      "featureId", "featureRevision", "edgeId", "edgeSource", "edgeRevision"
    FROM "BuildReviewNoteAssociation"
    WHERE "projectId" = ${event.projectId} AND "eventId" = ${event.eventId}
    ORDER BY revision DESC LIMIT 2`;
  if (!head || head.authorId !== authorId || head.editionKey !== event.editionKey ||
      head.revision !== head.expectedRevision + 1 || (previous?.revision ?? 0) !== head.expectedRevision ||
      (previous && (previous.authorId !== head.authorId || previous.editionKey !== head.editionKey))) return null;
  if (!head.featureId || !featureId.safeParse(head.featureId).success || !head.featureRevision ||
      !id.safeParse(head.edgeId).success || head.pageId !== pageId || head.pageRevision < 1 ||
      !/^library-v1:[0-9a-f]{64}$/.test(head.evidenceDigest) || !/^[0-9a-f]{40}$/.test(head.inventoryHead) ||
      !/^[0-9a-f]{40}:[0-9a-f]{64}$/.test(head.pageSourceRevision)) return null;
  if (head.disposition !== "request" && head.disposition !== "idea" && head.disposition !== "undecided") return null;
  if (!await currentLink(tx, head)) return null;
  return {
    selection: { ...event, status: "confirmed", revision: head.revision,
      subject: { id: head.featureId, app: event.editionKey, revision: head.featureRevision } },
    disposition: head.disposition === "undecided" ? "unknown" : head.disposition,
  } as const;
}

/** Internal observation only. The caller still needs independent receipt and delivery checks. */
export async function readRoutingAssociationEvidence(entry: ReviewHistoryEntry, eventId: string): Promise<Evidence | null> {
  if (!entry?.actor) throw new BuildForbidden();
  const pinned = { ...entry };
  let disposition: Evidence["association"]["disposition"] = "unknown";
  const work = await readRoutingWorkEvidence(pinned, eventId, async (tx, event) => {
    if (event.eventId !== eventId) return null;
    const current = await currentRoutingSelection(tx, event, pinned.actor.internalUserId);
    if (!current) return null;
    disposition = current.disposition;
    return current.selection;
  });
  if (work?.status !== "observed") return null;
  const { snapshot } = work;
  const event = { projectId: snapshot.projectId, eventId: snapshot.eventId, editionKey: snapshot.editionKey };
  return {
    association: { ...event, revision: snapshot.classificationRevision, subject: snapshot.subject,
      status: "confirmed", disposition, outcome: "unclear" },
    delivery: { ...event, state: "unknown" },
    snapshot,
  };
}
