import { Prisma } from "@prisma/client";

type Reader = { app: string; userId: string };

export const v2Reviewable = (locationId: string, subjectId: string) => Prisma.sql`
  c.location_id=${locationId} AND c.subject_id=${subjectId}::uuid AND c.kind IN ('add','revise','merge','link','confirm')
  AND c.status IN ('pending','applied','dismissed')
  AND c.result->>'reason' IS DISTINCT FROM 'source_removed'
  AND c.idempotency_key ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  AND (c.status<>'pending' OR (
    studio.studio_knowledge_paste_version_active(c.location_id,c.paste_version_id)
    AND jsonb_typeof(c.receipt->'input')='object'
    AND (c.receipt->>'sourceRecordId' IS NULL OR EXISTS (
      SELECT FROM studio.studio_records r WHERE r.location_id=c.location_id
        AND r.id=CASE WHEN pg_input_is_valid(c.receipt->>'sourceRecordId','uuid') THEN (c.receipt->>'sourceRecordId')::uuid END
        AND r.deleted_at IS NULL AND NOT r.archived
    ))
  ))`;

/** A v2 receipt owns its ID even after it leaves the pending queue. */
export function legacyReviewUnshadowed(location: Prisma.Sql, subject: Prisma.Sql, update: Prisma.Sql) {
  return Prisma.sql`NOT EXISTS (
    SELECT FROM studio.studio_knowledge_changes saved
    WHERE (saved.location_id,saved.subject_id,saved.idempotency_key)=(${location},${subject},${update}::text)
  )`;
}

/** Apply the same 20-evidence window and current access check as the selected receipt. */
function hasRevisionQuote(reader: Reader, statement: Prisma.Sql, revision: Prisma.Sql) {
  return Prisma.sql`EXISTS (
    SELECT FROM (
      SELECT e.evidence_id FROM studio.studio_knowledge_statement_evidence e
      WHERE (e.location_id,e.statement_id,e.revision_no)=(c.location_id,${statement},${revision})
      ORDER BY e.captured_at NULLS FIRST,e.evidence_id LIMIT 20
    ) evidence
    WHERE studio.studio_knowledge_resolve_evidence(c.location_id,${reader.app},${reader.userId},
      ${statement},${revision},evidence.evidence_id)->>'status'='ok'
  )`;
}

/** Keep receipt and evidence JSON in PostgreSQL while checking the audience of queue entries. */
export function v2ReviewVisible(reader: Reader) {
  const priorQuote = hasRevisionQuote(reader, Prisma.sql`h.id`, Prisma.sql`h.version`);
  const savedQuote = hasRevisionQuote(reader, Prisma.sql`effect.statement_id`, Prisma.sql`effect.new_revision`);
  return Prisma.sql`EXISTS (
    SELECT FROM studio.studio_location_members m
    WHERE (m.location_id,m.location_app,m.clerk_user_id)=(c.location_id,${reader.app},${reader.userId})
      AND NOT EXISTS (SELECT FROM studio.platform_profile_deletions d WHERE (d.app,d.clerk_user_id)=(m.location_app,m.clerk_user_id))
      AND CASE
        WHEN c.status IN ('pending','dismissed') AND c.receipt ? 'videoConcept' THEN
          jsonb_array_length(c.receipt->'evidence')=jsonb_array_length(
            studio.studio_read_knowledge_pending_quotes(c.location_id,${reader.app},${reader.userId},c.subject_id,
              CASE WHEN pg_input_is_valid(c.idempotency_key,'uuid') THEN c.idempotency_key::uuid END))
        WHEN m.role IN ('owner','admin') THEN true
        WHEN c.status='applied' THEN NOT EXISTS (
          SELECT FROM (
            SELECT e.statement_id,e.new_revision
            FROM studio.studio_knowledge_change_effects e
            JOIN studio.studio_knowledge_statement_revisions rev
              ON (rev.location_id,rev.statement_id,rev.revision_no)=(e.location_id,e.statement_id,e.new_revision)
            WHERE (e.location_id,e.change_id)=(c.location_id,c.id) AND e.role<>'merged_away'
            ORDER BY e.statement_id LIMIT 1
          ) effect WHERE NOT ${savedQuote}
        )
        WHEN jsonb_typeof(c.receipt->'evidence')='array' THEN
          jsonb_array_length(c.receipt->'evidence') BETWEEN 1 AND 8
          AND jsonb_array_length(c.receipt->'evidence')=jsonb_array_length(
            studio.studio_read_knowledge_pending_quotes(c.location_id,${reader.app},${reader.userId},c.subject_id,
              CASE WHEN pg_input_is_valid(c.idempotency_key,'uuid') THEN c.idempotency_key::uuid END))
          AND (NOT c.conflict OR NOT EXISTS (
            SELECT FROM studio.studio_knowledge_statement_heads h
            WHERE (h.location_id,h.subject_id)=(c.location_id,c.subject_id)
              AND h.id=CASE WHEN pg_input_is_valid(c.receipt#>>'{input,targetIds,0}','uuid')
                THEN (c.receipt#>>'{input,targetIds,0}')::uuid END
              AND NOT ${priorQuote}
          ))
        ELSE false
      END
  )`;
}
