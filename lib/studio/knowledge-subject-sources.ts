import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { studioDb } from "./studio-db";
import type { ExcerptView, SubjectSource, SubjectSourceKind } from "./knowledge-subject-sources-policy";
import { evidenceUuid, type SavedEvidence } from "./knowledge-evidence-policy";

const iso = (value: unknown) => value instanceof Date ? value.toISOString() : typeof value === "string" ? value : null;

/** The subject's typed, named sources with their excerpt counts. Watch-backed sources keep their controls on the watch rows. */
export async function listSubjectSources(locationId: string, subjectId: string): Promise<SubjectSource[]> {
  const rows = await studioDb.rows<{ id: string; kind: SubjectSourceKind; name: string; enabled: boolean; watch_id: string | null;
    library_record_id: string | null; excerpts: number; last_excerpt: Date | string | null; cursor: Record<string, unknown> | null }>(Prisma.sql`
    SELECT s.id,s.kind,s.name,s.enabled,s.watch_id,s.library_record_id,s.cursor,
      (SELECT count(*)::int FROM studio.studio_knowledge_excerpts x WHERE x.location_id=s.location_id AND x.source_id=s.id) AS excerpts,
      (SELECT max(x.created_at) FROM studio.studio_knowledge_excerpts x WHERE x.location_id=s.location_id AND x.source_id=s.id) AS last_excerpt
    FROM studio.studio_knowledge_subject_sources s
    WHERE s.location_id=${locationId} AND s.subject_id=${subjectId}::uuid
    ORDER BY s.enabled DESC,lower(s.name),s.id`);
  return rows.map(row => {
    const read = row.cursor?.checkedAt;
    return { id: row.id, kind: row.kind, name: row.name, enabled: row.enabled, watchId: row.watch_id, libraryRecordId: row.library_record_id,
      excerptCount: row.excerpts, lastExcerptAt: iso(row.last_excerpt), lastReadAt: typeof read === "string" ? read : null };
  });
}

export async function getExcerpt(locationId: string, excerptId: string): Promise<ExcerptView | null> {
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  const row = await studioDb.one<{ id: string; content: string; position: Record<string, unknown>; created_at: Date | string; subject_id: string | null;
    name: string; kind: SubjectSourceKind; library_record_id: string | null; url: string | null; removed: boolean }>(Prisma.sql`
    SELECT x.id,x.content,x.position,x.created_at,x.subject_id,s.name,s.kind,s.library_record_id,
      coalesce(x.meta->>'_sourceUrl',x.meta->>'url') AS url,
      (s.kind='library_item' AND (r.id IS NULL OR r.deleted_at IS NOT NULL)) AS removed
    FROM studio.studio_knowledge_excerpts x
    JOIN studio.studio_knowledge_subject_sources s ON s.location_id=x.location_id AND s.id=x.source_id
    LEFT JOIN studio.studio_records r ON r.location_id=s.location_id AND r.id=s.library_record_id
    WHERE x.location_id=${locationId} AND x.id=${excerptId}::uuid`);
  if (!row) return null;
  return { id: row.id, content: row.content, position: row.position ?? {}, createdAt: iso(row.created_at) ?? "", sourceName: row.name, sourceKind: row.kind,
    subjectId: row.subject_id, libraryRecordId: row.removed ? null : row.library_record_id, url: row.url, sourceRemoved: row.removed };
}

/** Takeaways that cite an imported Library item. */
export async function countKnowledgeCitations(locationId: string, recordId: string): Promise<number> {
  const row = await studioDb.one<{ count: number }>(Prisma.sql`
    SELECT count(DISTINCT h.id)::int AS count
    FROM studio.studio_knowledge_statement_heads h
    JOIN studio.studio_knowledge_statement_evidence e ON (e.location_id,e.statement_id,e.revision_no)=(h.location_id,h.id,h.version)
    WHERE h.location_id=${locationId} AND e.source_id=${recordId}::uuid AND h.status='approved' AND h.superseded_by IS NULL`);
  return row?.count ?? 0;
}

/**
 * A saved citation by Statement, revision number and evidence id. SQL checks membership and scopes every table to the
 * Location, so a guessed, cross-Location or unquoted tuple returns null and reveals no title, quote or link.
 */
export async function getSavedEvidence(locationId: string, statementId: string, revision: number, evidenceId: string): Promise<SavedEvidence | null> {
  if (!evidenceUuid.test(statementId) || !evidenceUuid.test(evidenceId) || !Number.isSafeInteger(revision) || revision < 1) return null;
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  const result = await studioDb.call<SavedEvidence & { status: string }>("studio_knowledge_resolve_evidence", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId, p_statement: statementId, p_revision: revision, p_evidence: evidenceId,
  }).catch(() => null);
  if (!result || result.status !== "ok") return null;
  return { ...result, byteRange: result.byteRange ?? null, position: result.position ?? {} };
}
