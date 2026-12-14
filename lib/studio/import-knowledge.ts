import "server-only";
import { Prisma } from "@prisma/client";
import { getStudioAccess } from "./access";
import { requireOwnStudioCommandLocation } from "./paid-workspace";
import { studioDb } from "./studio-db";
import { isKnowledgeId } from "./knowledge-policy";
import type { VideoQueueResult } from "./video-transcription";
import { importRecordVisible } from "./import-results";
import type { ImportKnowledge } from "./import-knowledge-policy";

export type ImportKnowledgeRequest = { state: "started" | "waiting" | "blocked" | "no_subject"; subjectId?: string };

/** An import asks the Knowledge agent to learn from the saved item. The subject defaults to the one the last import used. */
export async function requestImportedKnowledge(locationId: string, recordId: string, transcriptionId?: string, subjectId?: string): Promise<ImportKnowledgeRequest> {
  const access = await requireOwnStudioCommandLocation(locationId);
  if (subjectId !== undefined && !isKnowledgeId(subjectId)) throw new Error("Invalid subject.");
  return studioDb.call<ImportKnowledgeRequest>("studio_request_import_knowledge", {
    p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_source: recordId, p_transcription: transcriptionId ?? null, p_subject: subjectId ?? null,
  });
}

export async function startLibraryImportKnowledge(
  locationId: string, recordId: string, transcription?: VideoQueueResult, subjectId?: string,
): Promise<ImportKnowledgeRequest["state"]> {
  if (transcription?.status === "not_queued") {
    const access = await requireOwnStudioCommandLocation(locationId);
    await studioDb.call("studio_wait_import_transcription", {
      p_location: access.locationId, p_app: access.app, p_actor: access.userId, p_source: recordId, p_reason: transcription.reason, p_subject: subjectId ?? null,
    });
    return "blocked";
  }
  return (await requestImportedKnowledge(locationId, recordId, transcription?.transcriptionId, subjectId)).state;
}

export async function resumeLibraryImportKnowledge(locationId: string, recordId: string, transcriptionId: string) {
  const access = await requireOwnStudioCommandLocation(locationId);
  const previous = await studioDb.one<{ subjectId: string | null }>(Prisma.sql`
    SELECT (SELECT i.subject_id FROM studio.studio_knowledge_imports i
      WHERE i.location_id=r.location_id AND i.record_id=r.id AND i.actor=${access.userId} AND i.app=${access.app}) AS "subjectId"
    FROM studio.studio_records r WHERE r.location_id=${access.locationId} AND r.id=${recordId}::uuid
    AND (EXISTS (SELECT 1 FROM studio.studio_knowledge_imports i
      WHERE i.location_id=r.location_id AND i.record_id=r.id AND i.actor=${access.userId} AND i.app=${access.app})
      OR EXISTS (SELECT 1 FROM studio.studio_knowledge_import_notices n
        WHERE n.location_id=r.location_id AND n.record_id=r.id AND n.actor=${access.userId} AND n.app=${access.app}
        AND n.kind='blocked' AND n.payload->>'step'='transcription'))`);
  if (previous) await requestImportedKnowledge(locationId, recordId, transcriptionId, previous.subjectId ?? undefined);
}

type Row = ImportKnowledge;

const runSql = (id: Prisma.Sql, location: string) => Prisma.sql`(
  SELECT to_jsonb(x) FROM (SELECT j.status, j.created_at AS "createdAt", j.finished_at AS "finishedAt", j.last_error_code AS "errorCode", j.last_error_message AS "errorMessage",
    j.run_after AS "runAfter", j.lease_expires_at AS "leaseExpiresAt",
    (SELECT max(e.at) FROM studio.studio_job_events e WHERE e.job_id=j.id AND e.event='started') AS "startedAt"
    FROM studio.studio_jobs j WHERE j.location_id=${location} AND j.id=${id}) x)`;

/** What the direct import asked of Knowledge and how far it got. Null when the item was not imported for Knowledge. */
export async function getImportKnowledge(locationId: string, recordId: string): Promise<ImportKnowledge | null> {
  const access = await getStudioAccess(locationId);
  if (!access || !isKnowledgeId(recordId)) return null;
  const row = await studioDb.one<Row>(Prisma.sql`
    SELECT i.subject_id AS "subjectId", t.payload->>'name' AS subject, i.requested_at AS "requestedAt",
      (SELECT v.status FROM studio.studio_video_transcriptions v WHERE v.location_id=i.location_id AND v.id=i.transcription_id) AS "transcriptionStatus",
      EXISTS (SELECT 1 FROM studio.studio_knowledge_import_notices n WHERE n.location_id=i.location_id AND n.record_id=i.record_id AND n.kind IN ('done','review')
        AND n.ref=coalesce(i.body_job_id::text,'')||':'||coalesce(i.slides_job_id::text,'')) AS finished,
      i.transcription_wait AS "transcriptionWait",
      CASE WHEN isfinite(i.retry_after) THEN i.retry_after END AS "retryAfter",
      CASE WHEN NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE id=i.body_job_id AND status='succeeded')
          OR NOT EXISTS (SELECT 1 FROM studio.studio_jobs WHERE id=i.slides_job_id AND status='succeeded')
        THEN studio.studio_import_knowledge_wait_reason(i) END AS "waitingReason",
      (CASE WHEN i.body_job_id IS NULL THEN (SELECT n.ref FROM studio.studio_knowledge_import_notices n WHERE n.location_id=i.location_id AND n.record_id=i.record_id AND n.kind='blocked' AND n.ref IN ('mac','too_long','evidence')
        ORDER BY n.created_at DESC LIMIT 1) END) AS blocked,
      ${runSql(Prisma.sql`i.body_job_id`, access.locationId)} AS transcript, ${runSql(Prisma.sql`i.slides_job_id`, access.locationId)} AS slides
    FROM studio.studio_knowledge_imports i
    LEFT JOIN studio.studio_knowledge_topics t ON t.location_id=i.location_id AND t.id=i.subject_id
    WHERE i.location_id=${access.locationId} AND i.record_id=${recordId}::uuid AND i.app=${access.app}
      AND (${access.role === "ADMIN"} OR NOT EXISTS (
        SELECT FROM studio.studio_knowledge_subject_sources s
        WHERE (s.location_id,s.subject_id,s.library_record_id)=(i.location_id,i.subject_id,i.record_id)
          AND s.visibility='restricted'
      ))
      AND (${importRecordVisible(access, recordId)})`);
  return row ?? null;
}
