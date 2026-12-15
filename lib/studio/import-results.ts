import "server-only";
import { Prisma } from "@prisma/client";
import { studioDb } from "./studio-db";
import type { ImportResult } from "./import-knowledge-policy";
import { legacyReviewUnshadowed, v2Reviewable, v2ReviewVisible } from "./knowledge-v2-review-filter";
import type { ReviewEntry } from "./knowledge-update-review-policy";
import { v2ReviewAction, type V2Kind } from "./knowledge-v2-review-policy";

export type ImportResultReader = { locationId: string; app: string; userId: string };
export type ImportResultScope = { subjectId: string; bindingId?: string; jobIds?: string[]; actor?: string };

const importResultRuns = (reader: ImportResultReader, recordId: string) => Prisma.sql`
  studio.studio_import_result_runs(${reader.locationId},${reader.app},${reader.userId},${recordId}::uuid)`;

const importResultScope = (reader: ImportResultReader, recordId: string, scope?: ImportResultScope) => Prisma.sql`
  SELECT r.subject_id,r.binding_id,array_agg(r.job_id ORDER BY r.part) AS jobs,
    bool_or(r.status IN ('queued','running')) AS active,bool_or(r.status='succeeded') AS completed,
    bool_or(r.status IN ('failed','cancelled','dead') AND coalesce(r.source_outcome ? 'progress',false)) AS failed,
    coalesce(jsonb_agg((r.source_outcome->'progress')||jsonb_build_object('part',r.part) ORDER BY r.part)
      FILTER (WHERE r.source_outcome ? 'progress'),'[]') AS progress
  FROM ${importResultRuns(reader, recordId)} r
  ${scope ? Prisma.sql`WHERE r.subject_id=${scope.subjectId}::uuid AND r.binding_id IS NOT DISTINCT FROM ${scope.bindingId ?? null}::uuid
    ${scope.jobIds ? Prisma.sql`AND r.job_id=ANY(${scope.jobIds}::uuid[])` : Prisma.empty}
    ${scope.actor ? Prisma.sql`AND r.actor=${scope.actor}` : Prisma.empty}` : Prisma.empty}
  GROUP BY r.subject_id,r.binding_id
  ${scope?.jobIds ? Prisma.sql`HAVING count(*)=${scope.jobIds.length}` : Prisma.empty}`;

export const importResultsQuery = (reader: ImportResultReader, recordId: string, scope?: ImportResultScope) => Prisma.sql`
  SELECT grouped.subject_id AS "subjectId",coalesce(destination.destination_label,t.payload->>'name') AS subject,grouped.binding_id AS "bindingId",
    destination.destination_id AS "destinationId",
    grouped.jobs AS "jobIds",
    (grouped.active AND (destination.id IS NULL OR studio.studio_video_destination_current(destination))) AS active,
    grouped.completed,grouped.failed,grouped.progress,
    studio.studio_import_result_summary(${reader.locationId},${recordId}::uuid,grouped.subject_id,grouped.jobs) AS taught
  FROM (${importResultScope(reader, recordId, scope)}) grouped
  JOIN studio.studio_knowledge_topics t ON (t.location_id,t.id,t.subject_id)=(${reader.locationId},grouped.subject_id,grouped.subject_id)
  LEFT JOIN studio.studio_knowledge_imports destination ON destination.id=grouped.binding_id
    AND (destination.location_id,destination.record_id)=(${reader.locationId},${recordId}::uuid)
  ORDER BY (grouped.binding_id IS NOT NULL),lower(t.payload->>'name'),grouped.subject_id,grouped.binding_id`;

export function listLibraryImportResults(reader: ImportResultReader, recordId: string) {
  return studioDb.rows<ImportResult>(importResultsQuery(reader, recordId));
}

export async function listImportReviewEntries(reader: ImportResultReader, recordId: string, scope: ImportResultScope, applied: boolean, decidedId?: string): Promise<ReviewEntry[]> {
  if (scope.jobIds?.length === 0) return [];
  const rows = await studioDb.rows<{ id: string; kind: V2Kind; target: string | null; conflict: boolean; v2: boolean }>(Prisma.sql`
    WITH scoped AS (${importResultScope(reader, recordId, scope)})
    SELECT entry.id,entry.kind,entry.target_id AS target,entry.conflict,entry.v2
    FROM scoped s
    CROSS JOIN LATERAL studio.studio_import_result_changes(${reader.locationId},${recordId}::uuid,s.subject_id,s.jobs) entry
    WHERE (entry.state=${applied ? "applied" : "pending"} OR (entry.v2 AND entry.id=${decidedId ?? null}::uuid))
      AND CASE WHEN entry.v2 THEN EXISTS (
        SELECT FROM studio.studio_knowledge_changes c
        WHERE ${v2Reviewable(reader.locationId, scope.subjectId)}
          AND c.idempotency_key=entry.id::text AND ${v2ReviewVisible(reader)}
      ) ELSE ${legacyReviewUnshadowed(Prisma.sql`${reader.locationId}`, Prisma.sql`s.subject_id`, Prisma.sql`entry.id`)} END
    ORDER BY entry.created_at,entry.id`);
  return rows.map(row => ({ id: row.id, subjectId: scope.subjectId, targetInsightId: row.target,
    v2: row.v2, action: row.conflict ? "contradict" : v2ReviewAction(row.kind, null) }));
}

export function importRecordVisible(reader: ImportResultReader, recordId: string) {
  return Prisma.sql`SELECT EXISTS (
    SELECT FROM studio.studio_records r JOIN studio.studio_location_members m
      ON (m.location_id,m.location_app,m.clerk_user_id)=(r.location_id,${reader.app},${reader.userId})
    WHERE (r.location_id,r.id)=(${reader.locationId},${recordId}::uuid)
      AND r.kind='reference' AND r.deleted_at IS NULL AND NOT r.archived
      AND (coalesce(r.payload->>'visibility','') NOT IN ('private','restricted') OR m.role IN ('owner','admin'))
      AND NOT EXISTS (SELECT FROM studio.platform_profile_deletions d WHERE (d.app,d.clerk_user_id)=(${reader.app},${reader.userId}))
  ) AS visible`;
}
