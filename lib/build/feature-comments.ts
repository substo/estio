import "server-only";
import { webcrypto } from "node:crypto";
import { Prisma } from "@prisma/client";
import { nodeSpec } from "./contract";
import {
  featureCommentLimit, featureCommentReference, featureCommentsRequest,
  type FeatureCommentPage, type FeatureComments, type FeatureCommentsRequest,
} from "./feature-comments-api";
import { withLibraryReviewIndex, type ReviewHistoryEntry } from "./review-note-history";
import { sourceFileId } from "./scanner";

const pageId = sourceFileId("app/(main)/studio/(tenant)/library/page.tsx");
type Reference = FeatureComments["items"][number];
type Row = Omit<Reference, "relation" | "recordedAt"> & { recordedAt: Date; consistent: boolean };

// A boundary can be a withheld row. Keep even its ordering fields private.
// As with the Talk poll cursor, an instance change requires a fresh start.
const key = webcrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);

async function seal(row: Row, additionalData: Buffer<ArrayBuffer>) {
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const time = featureCommentReference.shape.recordedAt.parse(row.recordedAt.toISOString());
  const id = featureCommentReference.shape.eventId.parse(row.eventId);
  // 12-byte IV, 24-byte UTC time, 36-byte UUID and 16-byte tag.
  const bytes = await webcrypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, await key, Buffer.from(time + id));
  return Buffer.concat([iv, Buffer.from(bytes)]).toString("base64url");
}

async function unseal(cursor: string, additionalData: Buffer<ArrayBuffer>) {
  const bytes = Buffer.from(cursor, "base64url");
  try {
    const clear = await webcrypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData }, await key, bytes.subarray(12));
    const position = Buffer.from(clear).toString();
    return { recordedAt: new Date(position.slice(0, 24)), eventId: position.slice(24) };
  } catch {
    return null;
  }
}

export function readFeatureComments(selection: FeatureCommentsRequest["target"], entry: ReviewHistoryEntry,
  after?: string | null, ideasOnly = false) {
  if (ideasOnly && after === undefined) throw new Error("Missing idea page boundary");
  const target = featureCommentsRequest.shape.target.parse(selection);
  const cursor = featureCommentsRequest.shape.after.parse(after);
  return withLibraryReviewIndex<FeatureComments | FeatureCommentPage | "conflict">(entry, async (tx, scope) => {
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

    const binding = Buffer.from(JSON.stringify([ideasOnly ? "feature-ideas-v1" : "feature-comments-v1", scope.projectId, scope.reviewerId,
      entry.actor.clerkUserId, entry.sessionId, scope.origin, scope.environment, scope.routeTemplate, scope.editionKey,
      target.id, target.revision, target.app]));
    const boundary = cursor && await unseal(cursor, binding);
    if (cursor && !boundary) return "conflict";

    // Scope original observations first. The lateral lookup must see every
    // revision, including removals and corrections to a different feature.
    // A damaged copy may have conflicting heads at the same revision. Prefer
    // a matching tie only to consistently mark it incomplete. Never show it.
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
        ORDER BY revision DESC, ("featureId" = ${target.id} AND "authorId" = n."reviewerId"
          AND "editionKey" = n."editionKey" ${ideasOnly ? Prisma.sql`AND disposition = 'idea'` : Prisma.empty}) DESC NULLS LAST LIMIT 1
      ) h
      WHERE n."projectId" = ${scope.projectId} AND n."reviewerId" = ${scope.reviewerId}
        AND n."editionKey" = ${scope.editionKey} AND n.origin = ${scope.origin}
        AND n.environment = ${scope.environment} AND n."routeTemplate" = ${scope.routeTemplate}
        ${boundary ? Prisma.sql`AND (n."recordedAt", n."eventId" COLLATE "C") <
          (${boundary.recordedAt}, ${boundary.eventId})` : Prisma.empty}
        AND h."authorId" = n."reviewerId" AND h."editionKey" = n."editionKey" AND h."featureId" = ${target.id}
        ${ideasOnly ? Prisma.sql`AND h.disposition = 'idea'` : Prisma.empty}
      ORDER BY n."recordedAt" DESC, n."eventId" COLLATE "C" DESC LIMIT ${featureCommentLimit + 1}`;

    const window = rows.slice(0, featureCommentLimit);
    const items: Reference[] = [];
    for (const row of window) {
      if (!row.consistent) continue;
      const { eventId, recordedAt, classificationRevision, featureRevision, disposition } = row;
      const item = featureCommentReference.safeParse({
        eventId, recordedAt: recordedAt.toISOString(), classificationRevision, featureRevision, disposition,
        relation: featureRevision < target.revision ? "historical" : "review" });
      if (item.success) items.push(item.data);
    }
    const status = items.length ? "filed" : "unknown";
    if (cursor === undefined) return { target, items, partial: rows.length > items.length, status };
    // Advance over the entire checked window, even if every head was invalid.
    // The extra row is only a lookahead and belongs to the next read.
    const next = rows.length > window.length ? await seal(window.at(-1)!, binding) : null;
    return { ...(ideasOnly && { ideasOnly: true as const }), target, items, status, after: cursor, next, incomplete: items.length < window.length };
  });
}
