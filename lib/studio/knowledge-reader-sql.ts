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

export function savedEvidenceStatus({ locationId, app, userId }: StudioAccess, statement: Prisma.Sql, revision: Prisma.Sql, evidence: Prisma.Sql) {
  return Prisma.sql`studio.studio_knowledge_resolve_evidence(${locationId},${app},${userId},
    ${statement},${revision},${evidence})->>'status'`;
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
