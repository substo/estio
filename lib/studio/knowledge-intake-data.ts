import "server-only";
import { Prisma } from "@prisma/client";
import type { StudioAccess } from "./access";
import { studioDb } from "./studio-db";

export interface KnowledgeIntakeSource {
  recordId: string;
  title: string;
  subjectId: string;
  subject: string;
  proposed: number;
  applied: boolean;
  status: "queued" | "running" | "stopped" | "complete";
}

/** Read the relationship from persisted intake, Curator, update and evidence records. */
export function listKnowledgeIntakeSources(access: Pick<StudioAccess, "locationId" | "app">, scope: { recordId: string } | { subjectId: string }) {
  const { locationId, app } = access;
  const recordId = "recordId" in scope ? scope.recordId : null;
  const subjectId = "subjectId" in scope ? scope.subjectId : null;
  return studioDb.rows<KnowledgeIntakeSource>(Prisma.sql`
    WITH subjects AS (
      SELECT id, payload->>'name' AS name FROM studio.studio_knowledge_topics
      WHERE location_id=${locationId} AND id=subject_id
        ${subjectId ? Prisma.sql`AND id=${subjectId}::uuid` : Prisma.empty}
    ), outlines AS (
      SELECT id, source_id FROM studio.studio_knowledge_outlines
      WHERE location_id=${locationId} AND actor_app=${app}
        ${recordId ? Prisma.sql`AND source_id=${recordId}::uuid` : Prisma.empty}
    ), intake AS (
      SELECT DISTINCT ON (j.payload->>'recordId', s.id, j.payload->>'watchId', j.payload->>'authority')
        j.payload->>'recordId' AS record_id, s.id AS subject_id, j.status, j.result->>'outlineId' AS outline
      FROM studio.studio_jobs j
      JOIN subjects s ON s.id::text=j.payload->>'subjectId'
      WHERE j.location_id=${locationId} AND j.kind='studio.import_knowledge' AND j.payload->>'app'=${app}
        ${recordId ? Prisma.sql`AND j.payload->>'recordId'=${recordId}` : Prisma.empty}
      ORDER BY j.payload->>'recordId', s.id, j.payload->>'watchId', j.payload->>'authority', j.created_at DESC, j.id DESC
    ), curator AS (
      SELECT DISTINCT ON (o.source_id, s.id, c.payload->>'watchId', c.payload->>'authority', c.payload->>'applyNow')
        o.source_id::text AS record_id, s.id AS subject_id, c.status, o.id, c.payload
      FROM outlines o
      JOIN studio.studio_jobs c ON c.location_id=${locationId} AND c.kind='studio.knowledge_curate' AND c.payload->>'outlineId'=o.id::text
      JOIN subjects s ON s.id::text=c.payload->>'subjectId'
      WHERE c.payload->>'app'=${app}
      ORDER BY o.source_id, s.id, c.payload->>'watchId', c.payload->>'authority', c.payload->>'applyNow', c.created_at DESC, c.id DESC
    ), curator_batches AS (
      SELECT DISTINCT c.record_id, c.subject_id, r.id, r.job_id
      FROM curator c JOIN studio.studio_idea_reviews r ON r.location_id=${locationId}
        AND r.workflow='knowledge_extract' AND r.snapshot->>'mode'='knowledge_curate'
        AND r.snapshot->>'outlineId'=c.id::text AND r.snapshot#>>'{subject,id}'=c.subject_id::text AND r.actor_app=${app}
        AND r.snapshot#>>'{provenance,watchId}' IS NOT DISTINCT FROM c.payload->>'watchId'
        AND r.snapshot#>>'{provenance,authority}'=c.payload->>'authority'
        AND r.snapshot#>>'{provenance,applyNow}'=c.payload->>'applyNow'
    ), jobs AS (
      SELECT record_id, subject_id, status FROM intake
      UNION ALL SELECT record_id, subject_id, status FROM curator
      UNION ALL
      SELECT i.record_id, i.subject_id, j.status FROM intake i
      JOIN studio.studio_idea_reviews r ON r.location_id=${locationId} AND r.workflow='knowledge_extract'
        AND r.snapshot->>'mode'='outline' AND r.snapshot->>'inputId'=i.outline AND r.actor_app=${app}
      JOIN studio.studio_jobs j ON j.location_id=r.location_id AND j.id=r.job_id
      WHERE j.status IN ('queued','running') OR (r.result IS NULL AND NOT EXISTS (
        SELECT 1 FROM studio.studio_knowledge_outline_retries retry
        WHERE retry.location_id=r.location_id AND retry.failed_review_id=r.id
      ))
      UNION ALL
      SELECT b.record_id, b.subject_id, j.status FROM curator_batches b
      JOIN studio.studio_jobs j ON j.location_id=${locationId} AND j.id=b.job_id
      UNION ALL
      SELECT b.record_id, b.subject_id, j.status FROM curator_batches b
      JOIN studio.studio_jobs j ON j.location_id=${locationId} AND j.kind='studio.knowledge_curate' AND j.payload->>'curatorReviewId'=b.id::text
    ), proposals AS (
      SELECT DISTINCT u.id, s.id AS subject_id, coalesce(ref->>'sourceId', e.source_id::text) AS record_id
      FROM subjects s JOIN studio.studio_knowledge_updates u ON u.location_id=${locationId} AND u.subject_id=s.id AND u.status='proposed'
      CROSS JOIN LATERAL jsonb_array_elements(u.evidence_refs) ref
      LEFT JOIN studio.studio_knowledge_evidence e ON e.location_id=u.location_id AND e.id::text=ref->>'evidenceId'
      ${recordId ? Prisma.sql`WHERE coalesce(ref->>'sourceId', e.source_id::text)=${recordId}` : Prisma.empty}
    ), associations AS (
      SELECT record_id, subject_id, status, NULL::uuid AS proposal, false AS applied FROM jobs
      UNION ALL SELECT record_id, subject_id, NULL, id, false FROM proposals
      UNION ALL
      SELECT e.source_id::text, s.id, NULL, NULL, true
      FROM subjects s JOIN studio.studio_knowledge_statement_heads i ON i.location_id=${locationId} AND i.subject_id=s.id
        AND i.status='approved' AND i.superseded_by IS NULL
      JOIN studio.studio_knowledge_statement_evidence e ON e.location_id=i.location_id AND e.statement_id=i.id AND e.revision_no=i.version
      ${recordId ? Prisma.sql`WHERE e.source_id=${recordId}::uuid` : Prisma.empty}
    )
    SELECT r.id AS "recordId", r.title, s.id AS "subjectId", s.name AS subject,
      count(DISTINCT a.proposal)::integer AS proposed, bool_or(a.applied) AS applied,
      CASE WHEN bool_or(a.status='running') THEN 'running'
           WHEN bool_or(a.status='queued') THEN 'queued'
           WHEN bool_or(a.status IN ('failed','dead','cancelled')) THEN 'stopped'
           ELSE 'complete' END AS status
    FROM associations a
    JOIN subjects s ON s.id=a.subject_id
    JOIN studio.studio_records r ON r.location_id=${locationId} AND r.id::text=a.record_id
      AND r.kind='reference' AND NOT r.archived AND r.deleted_at IS NULL
    GROUP BY r.id, r.title, s.id, s.name
    ORDER BY lower(${recordId ? Prisma.sql`s.name` : Prisma.sql`r.title`}), s.id, r.id`);
}
