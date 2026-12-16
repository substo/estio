import "server-only";
import { auth } from "@clerk/nextjs/server";
import { Prisma } from "@prisma/client";
import { getKnowledgeErasureOwner } from "./knowledge-erasure";
import type { KnowledgeErasureOriginal } from "./knowledge-erasure-db";
import { getStudioAccess } from "./access";
import { currentKnowledgeFact, knowledgeReader, liveLibrarySource, resolvedCurrentEvidence } from "./knowledge-reader-sql";
import { redactEvidenceSecrets } from "./companion/knowledge-conversation-redaction";
import { studioDb } from "./studio-db";
import type { SubjectSource, SubjectSourceKind } from "./knowledge-subject-sources-policy";
import { evidenceUuid, type SavedEvidence } from "./knowledge-evidence-policy";

import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { StudioDbError } from "./db";
import { StudioCommandError } from "./command-error";
import { purgeClaimedBinItem, requireBinPurgeStore } from "./bin";
import type { PurgePlanItem } from "./bin-policy";
import type { KnowledgePasteOriginal, KnowledgeSourceAction, KnowledgeSourceImpact, KnowledgeSourceTarget, SourceRetentionChoices } from "./knowledge-source-lifecycle-policy";

const iso = (value: unknown) => value instanceof Date ? value.toISOString() : typeof value === "string" ? value : null;

/** The subject's typed, named sources with their excerpt counts. Watch-backed sources keep their controls on the watch rows. */
export async function listSubjectSources(locationId: string, subjectId: string): Promise<SubjectSource[]> {
  const access = await getStudioAccess(locationId);
  if (!access || !evidenceUuid.test(subjectId)) return [];
  const rows = await studioDb.rows<{ id: string; kind: SubjectSourceKind; name: string; enabled: boolean; detached: boolean; watch_id: string | null;
    library_record_id: string | null; excerpts: number; last_excerpt: Date | string | null; cursor: Record<string, unknown> | null }>(Prisma.sql`
    SELECT s.id,s.kind,s.name,s.enabled,s.detached_at IS NOT NULL AS detached,s.watch_id,s.library_record_id,s.cursor,
      (SELECT count(*)::int FROM studio.studio_knowledge_excerpts x WHERE x.location_id=s.location_id AND x.source_id=s.id) AS excerpts,
      (SELECT max(x.created_at) FROM studio.studio_knowledge_excerpts x WHERE x.location_id=s.location_id AND x.source_id=s.id) AS last_excerpt
    FROM studio.studio_knowledge_subject_sources s
    CROSS JOIN (${knowledgeReader(access)}) reader
    LEFT JOIN studio.studio_records r ON (r.location_id,r.id)=(s.location_id,s.library_record_id)
    WHERE s.location_id=${access.locationId} AND s.subject_id=${subjectId}::uuid AND s.retired_at IS NULL AND s.binned_at IS NULL
      AND (reader."canReadPrivate" OR s.visibility<>'restricted' AND coalesce(r.payload->>'visibility','') NOT IN ('private','restricted'))
      AND (s.detached_at IS NULL OR s.kind<>'library_item' AND reader."canReadPrivate")
      AND ${liveLibrarySource}
    ORDER BY s.enabled DESC,lower(s.name),s.id`);
  return rows.map(row => {
    const read = row.cursor?.checkedAt;
    return { id: row.id, kind: row.kind, name: row.name, enabled: row.enabled, detached: row.detached, watchId: row.watch_id, libraryRecordId: row.library_record_id,
      excerptCount: row.excerpts, lastExcerptAt: iso(row.last_excerpt), lastReadAt: typeof read === "string" ? read : null };
  });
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
export async function getSavedEvidence(locationId: string, statementId: string, revision: number, evidenceId: string, requireCurrent = false): Promise<(SavedEvidence & { retained?: KnowledgeErasureOriginal[] }) | "erased" | null> {
  if (!evidenceUuid.test(statementId) || !evidenceUuid.test(evidenceId) || !Number.isSafeInteger(revision) || revision < 1) return null;
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  type Resolution = (SavedEvidence & { status: "ok" }) | { status: "erased" | "unavailable" };
  const result = requireCurrent ? (await studioDb.one<{ citation: Resolution }>(Prisma.sql`
    SELECT saved.citation||jsonb_build_object('historical',false,'headRevision',h.version) AS citation
    FROM (${currentKnowledgeFact(access, statementId, revision)}) h
    CROSS JOIN LATERAL (
      SELECT saved.citation ${resolvedCurrentEvidence(access)}
        AND e.evidence_id=${evidenceId}::uuid
    ) saved`))?.citation : await studioDb.call<Resolution>("studio_knowledge_resolve_evidence", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId, p_statement: statementId, p_revision: revision, p_evidence: evidenceId,
  }).catch(() => null);
  if (result?.status === "erased") return "erased";
  if (!result || result.status !== "ok") return null;
  const owner = await getKnowledgeErasureOwner(locationId);
  const retained = owner ? await studioDb.call<KnowledgeErasureOriginal[]>("studio_knowledge_retained_citation_origins", {
    p_location: owner.locationId, p_app: owner.app, p_user: owner.userId,
    p_statement: statementId, p_revision: revision, p_evidence: evidenceId,
  }).catch(() => undefined) : undefined;
  return { ...result, retained, byteRange: result.byteRange ?? null, position: result.position ?? {} };
}

export async function listSubjectPastes(locationId: string, subjectId: string): Promise<KnowledgePasteOriginal[]> {
  const access = await getStudioAccess(locationId);
  if (!access || !evidenceUuid.test(subjectId)) return [];
  return studioDb.call("studio_list_knowledge_pastes", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId, p_subject: subjectId,
  });
}

export async function readKnowledgePaste(locationId: string, subjectId: string, pasteId: string, ordinal: number) {
  if (!evidenceUuid.test(subjectId) || !evidenceUuid.test(pasteId) || !Number.isInteger(ordinal) || ordinal < 0 || ordinal > 999) return null;
  const access = await getStudioAccess(locationId);
  if (!access) return null;
  const paste = await studioDb.call<{ name: string; text: string; sectionCount: number; maskOnRead: boolean } | null>("studio_read_knowledge_paste", {
    p_location: access.locationId, p_app: access.app, p_user: access.userId, p_subject: subjectId, p_paste: pasteId, p_ordinal: ordinal,
  });
  if (!paste) return null;
  const { name, text, sectionCount, maskOnRead } = paste;
  return { name, text: maskOnRead ? redactEvidenceSecrets(text, true) : text, sectionCount };
}

async function sourceIdentity(locationId: string, subjectId: string, sourceId: string) {
  if (!evidenceUuid.test(subjectId) || !evidenceUuid.test(sourceId)) throw new StudioCommandError("Invalid source.");
  const access = await requireOwnStudioCommandLocation(locationId);
  if ((await auth()).actor) throw new StudioCommandError("Use your own account to change sources.", 403);
  return { p_location: access.locationId, p_app: access.app, p_user: access.userId, p_subject: subjectId };
}

export async function previewKnowledgeSource(locationId: string, subjectId: string, sourceId: string, target: KnowledgeSourceTarget = "watch") {
  const identity = await sourceIdentity(locationId, subjectId, sourceId);
  return target === "paste"
    ? studioDb.call<KnowledgeSourceImpact | null>("studio_knowledge_paste_preview", { ...identity, p_paste: sourceId })
    : studioDb.call<KnowledgeSourceImpact | null>("studio_knowledge_watch_impact", { ...identity, p_watch: sourceId });
}

export async function changeKnowledgeSource(locationId: string, subjectId: string, sourceId: string,
  action: KnowledgeSourceAction, stamp: string, requestId: string, choices: SourceRetentionChoices, target: KnowledgeSourceTarget = "watch") {
  if (!/^[a-f0-9]{64}$/.test(stamp) || !evidenceUuid.test(requestId)) throw new StudioCommandError("Reload the source preview.");
  const identity = await sourceIdentity(locationId, subjectId, sourceId);
  if (target === "paste") {
    return studioDb.call<{ outcome: string; impact?: KnowledgeSourceImpact }>("studio_change_knowledge_paste", {
      ...identity, p_paste: sourceId, p_stamp: stamp, p_request: requestId, p_action: action,
      p_keep_knowledge: choices?.keepKnowledge !== false,
    });
  }
  const watch = { ...identity, p_watch: sourceId };
  const deletingImports = action === "forever" && choices?.keepLibrary === false;
  const store = deletingImports ? requireBinPurgeStore() : null;
  const result = action === "forever"
    ? await studioDb.call<{ outcome: string; impact?: KnowledgeSourceImpact; plans?: PurgePlanItem[] }>("studio_delete_knowledge_source_checked", {
      ...watch, p_stamp: stamp, p_keep_library: !deletingImports, p_keep_knowledge: choices?.keepKnowledge !== false,
    })
    : await studioDb.call<{ outcome: string; impact?: KnowledgeSourceImpact }>("studio_change_knowledge_watch_registration", {
      ...watch, p_stamp: stamp, p_request: requestId, p_action: action,
    }).catch(error => {
      if (error instanceof StudioDbError && error.code === "KW009") {
        throw new StudioCommandError("Edit and save this source to authorize automatic checks again.", 409);
      }
      throw error;
    });
  if (store && "plans" in result && Array.isArray(result.plans)) {
    for (const plan of result.plans) await purgeClaimedBinItem(plan, store);
  }
  return { outcome: result.outcome, impact: result.impact };
}
