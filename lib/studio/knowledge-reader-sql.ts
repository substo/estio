import { Prisma } from "@prisma/client";
import type { StudioAccess } from "./access";

/** One current database role for the signed-in actor, including profile deletion and realm checks. */
export function knowledgeReader({ locationId, app, userId }: StudioAccess) {
  return Prisma.sql`
    SELECT m.role IN ('owner','admin') AS "canReadPrivate"
    FROM studio.studio_location_members m
    WHERE (m.location_id,m.location_app,m.clerk_user_id)=(${locationId},${app},${userId})
      AND NOT EXISTS (SELECT FROM studio.platform_profile_deletions d
        WHERE (d.app,d.clerk_user_id)=(m.location_app,m.clerk_user_id))`;
}

// The callers use h for the Statement head and reader for the current membership.
export const sharedStatement = Prisma.sql`
  coalesce(h.payload->>'visibility','') NOT IN ('private','restricted')
  AND coalesce(studio.studio_knowledge_topic_scope(h.location_id,h.subject_id,h.topic_id),0)=0
  AND EXISTS (
    SELECT FROM studio.studio_knowledge_statement_revisions rev
    WHERE (rev.location_id,rev.statement_id,rev.revision_no)=(h.location_id,h.id,h.version)
      AND rev.original_status IN ('approved','superseded')
  )`;

/** Search and its destination share the current Statement and topic gates. */
export const currentKnowledgeStatement = Prisma.sql`
  (reader."canReadPrivate" OR (${sharedStatement}))
  AND studio.studio_knowledge_code_revision_current(h.location_id,h.id,h.version)`;

export const currentKnowledgeTopic = Prisma.sql`
  t.merged_into IS NULL
  AND (reader."canReadPrivate" OR studio.studio_knowledge_topic_scope(t.location_id,t.subject_id,t.id)=0)`;

/** Match only the revision still used by current search, in a topic the reader can open. */
export function currentKnowledgeFact(access: StudioAccess, id: string, revision: number) {
  return Prisma.sql`
    SELECT h.location_id,h.id,h.subject_id,h.topic_id,h.statement,h.version
    FROM studio.studio_knowledge_current_facts h
    JOIN studio.studio_knowledge_topics t ON (t.location_id,t.subject_id,t.id)=(h.location_id,h.subject_id,h.topic_id)
    JOIN studio.studio_knowledge_topics root ON (root.location_id,root.id,root.subject_id)=(t.location_id,t.subject_id,t.subject_id)
    CROSS JOIN (${knowledgeReader(access)}) reader
    WHERE (h.location_id,h.id,h.version)=(${access.locationId},${id}::uuid,${revision}::bigint)
      AND ${currentKnowledgeTopic} AND ${currentKnowledgeStatement}`;
}

export const revisionReadingText = Prisma.sql`
  CROSS JOIN LATERAL (
    SELECT nullif(rev.levels->>'headline','') AS headline,
      ARRAY(
        SELECT CASE jsonb_typeof(value) WHEN 'string' THEN value#>>'{}' ELSE value->>'text' END
        FROM jsonb_array_elements(CASE jsonb_typeof(rev.levels->'bullets') WHEN 'array' THEN rev.levels->'bullets' ELSE '[]' END)
          WITH ORDINALITY AS lines(value,ord)
        WHERE jsonb_typeof(value)='string' OR jsonb_typeof(value->'text')='string'
        ORDER BY ord
      ) AS bullets
  ) reading`;

export function resolveSavedEvidence({ locationId, app, userId }: StudioAccess, statement: Prisma.Sql, revision: Prisma.Sql, evidence: Prisma.Sql) {
  return Prisma.sql`studio.studio_knowledge_resolve_evidence(${locationId},${app},${userId},
    ${statement},${revision},${evidence})`;
}

export function savedEvidenceStatus(access: StudioAccess, statement: Prisma.Sql, revision: Prisma.Sql, evidence: Prisma.Sql) {
  return Prisma.sql`${resolveSavedEvidence(access, statement, revision, evidence)}->>'status'`;
}

/** Join the exact saved binding even after the original excerpt has been removed. */
export const savedEvidenceSources = Prisma.sql`
  LEFT JOIN studio.studio_records r ON (r.location_id,r.id)=(e.location_id,e.source_id)
  LEFT JOIN studio.studio_knowledge_excerpts x ON (x.location_id,x.id)=(e.location_id,e.excerpt_id)
  LEFT JOIN studio.studio_knowledge_citation_snapshots snap
    ON (snap.location_id,snap.statement_id,snap.revision_no,snap.evidence_id)
     =(e.location_id,e.statement_id,e.revision_no,e.evidence_id)
  LEFT JOIN studio.studio_knowledge_subject_sources ss
    ON (ss.location_id,ss.id)=(e.location_id,coalesce(x.source_id,snap.source_binding_id))`;

/** Check the scope of the metadata projected by the reader as well as the viewer's saved quote policy. */
export function savedEvidenceInScope(subject: Prisma.Sql) {
  return Prisma.sql`
    (x.subject_id IS NULL OR x.subject_id=${subject})
    AND (ss.subject_id IS NULL OR ss.subject_id=${subject})
    AND (reader."canReadPrivate" OR coalesce(r.payload->>'visibility','') NOT IN ('private','restricted'))`;
}

export function readableSavedEvidence(access: StudioAccess, subject: Prisma.Sql) {
  return Prisma.sql`${savedEvidenceInScope(subject)}
    AND ${savedEvidenceStatus(access, Prisma.sql`e.statement_id`, Prisma.sql`e.revision_no`, Prisma.sql`e.evidence_id`)}='ok'`;
}

/** Resolve the same exact, accessible quote as the saved evidence viewer. */
export function resolvedCurrentEvidence(access: StudioAccess) {
  return Prisma.sql`
    FROM studio.studio_knowledge_statement_evidence e
    CROSS JOIN (${knowledgeReader(access)}) reader
    ${savedEvidenceSources}
    CROSS JOIN LATERAL (
      SELECT ${resolveSavedEvidence(access, Prisma.sql`h.id`, Prisma.sql`h.version`, Prisma.sql`e.evidence_id`)} AS citation
      WHERE ${savedEvidenceInScope(Prisma.sql`h.subject_id`)}
      OFFSET 0
    ) saved
    WHERE (e.location_id,e.statement_id,e.revision_no)=(h.location_id,h.id,h.version)
      AND saved.citation->>'status'='ok'`;
}

/** Active Library sources need a live record. A video also needs a confirmed destination visible to this reader. */
export const liveLibrarySource = Prisma.sql`
  (s.kind<>'library_item' OR (r.id IS NOT NULL AND NOT r.archived AND r.deleted_at IS NULL
    AND (NOT studio.studio_knowledge_is_library_video(r) OR EXISTS (
      SELECT FROM studio.studio_knowledge_imports i
      WHERE (i.location_id,i.subject_id,i.record_id)=(s.location_id,s.subject_id,r.id)
        AND studio.studio_video_destination_current(i)
        AND (reader."canReadPrivate" OR studio.studio_knowledge_topic_scope(i.location_id,i.subject_id,i.destination_id)=0)
    ))))`;
